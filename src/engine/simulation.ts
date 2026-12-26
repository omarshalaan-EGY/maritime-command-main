// Deterministic fixed-step simulation (dt = 1 s). Every step is stored as a snapshot, so seeking,
// scrubbing and replay are exact; commands truncate history and are replayed deterministically.
import { assess, gradeDecision, riskLevel, RULES, type OwnKin } from "./colreg";
import { KN, NM, VESSEL_SPECS, clamp, cpa, norm180, norm360, rad, velocity } from "./math";
import { describeAction, minSeparationFor, planManeuver, safeToResume, type Kin } from "./planner";
import { defaultSensors, normalizeConfig } from "./sensors/config";
import { sense } from "./sensors/sense";
import type { ActionCategory, Command, Environment, NavState, Scenario, SensorConfig, SimEvent, SimParams, Snapshot, TargetAssessment, TrackState, VesselState } from "./types";

export const DT = 1;
const REPLAN_S = 30;
const RESUME_CHECK_S = 10;

const fmtT = (t: number) => {
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};
export { fmtT as formatClock };

export interface Pose {
  id: string;
  x: number;
  y: number;
  heading: number;
  speed: number;
}

export class Simulation {
  scenario!: Scenario;
  params!: SimParams;
  env!: Environment;
  sensors!: SensorConfig;
  history: Snapshot[] = [];
  events: SimEvent[] = [];
  commands: Command[] = [];
  private names: Record<string, string> = {};

  constructor(scenario: Scenario) {
    this.load(scenario);
  }

  load(scenario: Scenario) {
    this.scenario = structuredClone(scenario);
    this.params = { ...scenario.params };
    this.env = { ...scenario.env };
    this.sensors = normalizeConfig(structuredClone(scenario.sensors ?? defaultSensors()));
    this.commands = [];
    this.rebuild();
  }

  get duration() {
    return this.scenario.duration;
  }

  /** Re-run from t=0 (keeps commands). */
  private rebuild() {
    this.history = [];
    this.events = [];
    this.names = Object.fromEntries(this.scenario.vessels.map((v) => [v.id, v.name]));
    this.history.push(this.initial());
  }

  private initial(): Snapshot {
    const vessels: VesselState[] = this.scenario.vessels.map((v, i) => this.vesselState(v, i === 0));
    const os = vessels[0];
    const nav: NavState = {
      control: this.params.control,
      mode: this.params.control === "manual" ? "manual" : "transit",
      baseCourse: os.heading,
      baseSpeed: os.speed,
      maneuver: null,
      recommendation: null,
      locks: {},
      lastPlanT: -Infinity,
      challenge: null,
      challenged: [],
      notified: [],
    };
    const snap = { t: 0, vessels, assessments: [], nav, trueRange: {}, minRange: {}, closing: {}, collided: [], truth: {} } as unknown as Snapshot;
    this.emit({ t: 0, kind: "info", title: "Scenario loaded", detail: `${this.scenario.name} — ${vessels.length - 1} target(s). Planned course ${Math.round(os.heading)}° at ${os.speed} kn.` });
    this.senseInto(snap, null);
    this.finish(snap, null);
    return snap;
  }

  private emit(e: SimEvent) {
    this.events.push(e);
  }

  private vesselState(v: Scenario["vessels"][number], own: boolean): VesselState {
    return {
      id: v.id,
      name: v.name,
      type: v.type,
      own,
      x: v.x,
      y: v.y,
      heading: norm360(v.course),
      speed: v.speed,
      orderedHeading: norm360(v.course),
      orderedSpeed: v.speed,
      length: VESSEL_SPECS[v.type].length,
      beam: VESSEL_SPECS[v.type].beam,
      aisOff: v.aisOff,
    };
  }

  /** Make sure snapshots exist up to `step` (clamped to duration). */
  ensure(step: number) {
    const target = Math.min(Math.floor(step), this.duration);
    while (this.history.length - 1 < target) this.history.push(this.advance(this.history[this.history.length - 1]));
  }

  at(step: number): Snapshot {
    const s = clamp(Math.floor(step), 0, this.duration);
    this.ensure(s);
    return this.history[s];
  }

  /** Interpolated poses for rendering between fixed steps. */
  poses(time: number): Pose[] {
    const t = clamp(time, 0, this.duration);
    const a = this.at(Math.floor(t));
    const b = this.at(Math.min(Math.ceil(t), this.duration));
    const f = t - Math.floor(t);
    return a.vessels.map((v, i) => {
      const w = b.vessels[i] ?? v;
      return { id: v.id, x: v.x + (w.x - v.x) * f, y: v.y + (w.y - v.y) * f, heading: norm360(v.heading + norm180(w.heading - v.heading) * f), speed: v.speed + (w.speed - v.speed) * f };
    });
  }

  /** Insert a command at step t: history after t is discarded and recomputed deterministically. */
  command(cmd: Command) {
    const t = clamp(Math.floor(cmd.t), 0, this.duration);
    this.commands = this.commands.filter((c) => c.t <= t);
    this.commands.push({ ...cmd, t });
    this.truncate(t);
  }

  /** Change the sensor/interference configuration from step t onward. */
  updateSensors(t: number, cfg: SensorConfig) {
    this.sensors = normalizeConfig(structuredClone(cfg));
    this.truncate(Math.max(0, Math.floor(t)));
  }

  name(id: string) {
    return this.names[id] ?? `Radar target ${id}`;
  }

  /** Change engine parameters/environment from step t onward. */
  updateParams(t: number, params: Partial<SimParams>, env: Partial<Environment>) {
    Object.assign(this.params, params);
    Object.assign(this.env, env);
    this.truncate(Math.max(0, Math.floor(t)));
  }

  private truncate(t: number) {
    if (t === 0) {
      this.rebuild();
      return;
    }
    this.history.length = Math.min(this.history.length, t);
    this.events = this.events.filter((e) => e.t < t);
    this.ensure(t);
  }

  private advance(prev: Snapshot): Snapshot {
    const t = prev.t + DT;
    const p = this.params;
    const vessels = prev.vessels.map((v) => {
      const rot = v.own ? p.rotDegPerS : 0.3;
      // the autopilot steers on the heading reference in use, so heading-sensor error steers the true ship
      const steer = v.own ? norm360(v.orderedHeading - prev.obs.headingErr) : v.orderedHeading;
      const heading = norm360(v.heading + clamp(norm180(steer - v.heading), -rot * DT, rot * DT));
      const speed = v.speed + clamp(v.orderedSpeed - v.speed, -p.accelKnPerS * DT, p.accelKnPerS * DT);
      const hm = norm360(v.heading + norm180(heading - v.heading) / 2);
      const sm = (v.speed + speed) / 2;
      return { ...v, heading, speed, x: v.x + sm * KN * Math.sin(rad(hm)) * DT, y: v.y + sm * KN * Math.cos(rad(hm)) * DT };
    });
    // contacts injected during the run (threat console) appear at their command time and replay deterministically
    for (const c of this.commands)
      if (c.t === t && c.kind === "spawn" && !vessels.some((v) => v.id === c.vessel.id)) {
        vessels.push(this.vesselState(c.vessel, false));
        this.names[c.vessel.id] = c.vessel.name;
        this.emit({ t, kind: "warning", targetId: c.vessel.id, title: `New contact appears — ${c.vessel.name}`, detail: c.vessel.aisOff ? "No AIS transmission (dark vessel): radar detection only." : "Contact entering radar range." });
      }
    const snap = {
      t,
      vessels,
      assessments: [],
      nav: structuredClone(prev.nav),
      trueRange: {},
      minRange: { ...prev.minRange },
      closing: { ...prev.closing },
      collided: [...prev.collided],
      truth: {},
    } as unknown as Snapshot;
    this.senseInto(snap, prev);
    this.finish(snap, prev);
    return snap;
  }

  /** Sensor layer: truth -> observations -> estimates. Never writes to ground truth. */
  private senseInto(s: Snapshot, prev: Snapshot | null) {
    const r = sense({
      t: s.t,
      dt: DT,
      seed: (this.params.seed ^ [...this.scenario.id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261)) >>> 0,
      vessels: s.vessels,
      prevVessels: prev?.vessels ?? null,
      cfg: this.sensors,
      env: this.env,
      params: this.params,
      prev: prev ? { sensors: prev.sensors, own: prev.own, tracks: prev.tracks, obs: prev.obs } : null,
    });
    s.sensors = r.sensors;
    s.obs = r.obs;
    s.own = r.own;
    s.tracks = r.tracks;
    s.diag = r.diag;
    s.motion = r.motion;
    for (const e of r.events) {
      const title = e.targetId ? e.title.replace(e.targetId, this.name(e.targetId)) : e.title;
      this.emit({ t: s.t, kind: e.kind, title, detail: e.detail, targetId: e.targetId });
    }
  }

  /** Own-ship kinematics available to the bridge (estimate + measured heading). */
  private kin(s: Snapshot): OwnKin & Kin {
    return { x: s.own.x, y: s.own.y, vx: s.own.vx, vy: s.own.vy, heading: s.own.heading, speed: s.own.speed };
  }

  private activeTracks(s: Snapshot): Record<string, TrackState> {
    return Object.fromEntries(Object.entries(s.tracks).filter(([, tr]) => tr.status !== "tentative" && tr.status !== "lost"));
  }

  /** Commands → sensing → assessment → decision → bookkeeping for snapshot `s`. */
  private finish(s: Snapshot, prev: Snapshot | null) {
    const p = this.params;
    const os = s.vessels[0];
    const cmds = this.commands.filter((c) => c.t === s.t);
    for (const c of cmds) if (c.kind === "helm" || c.kind === "control") this.applyCommand(s, c);

    const own = this.kin(s);
    const vis = this.env.visibilityNm * NM;
    const byId = Object.fromEntries(s.vessels.map((v) => [v.id, v]));
    s.assessments = Object.entries(this.activeTracks(s)).map(([id, tr]) => {
      const v = tr.vesselId ? byId[tr.vesselId] : null;
      // visual sighting is physical: only a real vessel within the meteorological visibility can be seen
      const inSight = !!v && Math.hypot(v.x - os.x, v.y - os.y) <= vis;
      return assess(own, id, tr, p, inSight);
    });
    // ground-truth CPA for evaluation only (false/missed alert analysis); never read by decide()
    const ov = velocity(os.heading, os.speed);
    for (const v of s.vessels.slice(1)) {
      const tv = velocity(v.heading, v.speed);
      const c = cpa(v.x - os.x, v.y - os.y, tv.vx - ov.vx, tv.vy - ov.vy);
      const lv = riskLevel(c.tcpa, c.dcpa, Math.hypot(v.x - os.x, v.y - os.y), p);
      s.truth[v.id] = { dcpa: c.dcpa, tcpa: c.tcpa, risk: c.tcpa > 0 && (lv === "medium" || lv === "high" || lv === "critical") };
    }
    this.applyLocks(s);
    this.decide(s);
    // Trainee decisions answer the challenge raised by decide() at this same step.
    for (const c of cmds) if (c.kind === "maneuver") this.applyCommand(s, c);

    for (const v of s.vessels.slice(1)) {
      const r = Math.hypot(v.x - os.x, v.y - os.y);
      s.trueRange[v.id] = r;
      if (!s.minRange[v.id] || r < s.minRange[v.id].range) s.minRange[v.id] = { range: r, t: s.t };
      const closing = prev ? r < prev.trueRange[v.id] : true;
      if (prev && s.closing[v.id] && !closing) {
        this.emit({ t: s.t, kind: "cpa", targetId: v.id, title: `CPA passed — ${this.name(v.id)}`, detail: `Actual closest approach ${(prev.trueRange[v.id] / NM).toFixed(2)} NM.` });
      }
      s.closing[v.id] = closing;
      if (r < ((os.length + v.length) / 2) * 0.8 && !s.collided.includes(v.id)) {
        s.collided.push(v.id);
        this.emit({ t: s.t, kind: "collision", targetId: v.id, title: `COLLISION — ${this.name(v.id)}`, detail: `Hull separation lost at ${Math.round(r)} m.` });
      }
    }
  }

  private applyCommand(s: Snapshot, c: Command) {
    const os = s.vessels[0];
    const nav = s.nav;
    if (c.kind === "control") {
      nav.control = c.control;
      if (c.control === "manual") nav.mode = "manual";
      else {
        nav.mode = "transit";
        nav.maneuver = null;
        nav.baseCourse = os.orderedHeading;
        nav.baseSpeed = os.orderedSpeed;
      }
      this.emit({ t: s.t, kind: "command", title: `Control mode: ${c.control.toUpperCase()}` });
    } else if (c.kind === "helm") {
      nav.control = "manual";
      nav.mode = "manual";
      nav.maneuver = null;
      if (c.course !== undefined) os.orderedHeading = norm360(c.course);
      if (c.speed !== undefined) os.orderedSpeed = clamp(c.speed, 0, 30);
      this.emit({ t: s.t, kind: "command", title: "Helm order", detail: `Course ${Math.round(os.orderedHeading)}°, speed ${os.orderedSpeed.toFixed(1)} kn (manual control).` });
    } else if (c.kind === "maneuver") {
      const ch = nav.challenge;
      const lockedTargets = s.assessments.filter((a) => ch?.targetIds.includes(a.id));
      const sep = minSeparationFor(this.kin(s), c.course, c.speed, this.activeTracks(s), this.params);
      const grade = gradeDecision(c.category, norm180(c.course - nav.baseCourse), sep, lockedTargets, ch?.stage ?? "initial", this.params);
      os.orderedHeading = norm360(c.course);
      os.orderedSpeed = c.speed;
      nav.maneuver = { course: c.course, speed: c.speed, startedAt: s.t, targetIds: ch?.targetIds ?? [], source: "trainee", summary: c.label };
      nav.mode = c.category === "maintain" ? (lockedTargets.every((a) => a.role === "stand-on") ? "stand-on" : "avoiding") : "avoiding";
      this.emit({
        t: s.t,
        kind: "command",
        title: `Trainee decision: ${c.label} — ${grade.verdict.toUpperCase()}`,
        detail: [`Recommended: ${ch?.recommendation.summary ?? "—"} (${ch?.recommendation.rule ?? ""}).`, ...grade.notes].join(" "),
        rule: ch?.recommendation.rule,
      });
      nav.challenge = null;
    }
  }

  /** Rule 13(d)-style persistence: once risk is established the encounter classification is held until past and clear. */
  private applyLocks(s: Snapshot) {
    const nav = s.nav;
    const safe = this.params.safeDcpaNm * NM;
    for (const id of Object.keys(nav.locks))
      if (!s.assessments.some((a) => a.id === id)) {
        delete nav.locks[id];
        this.emit({ t: s.t, kind: "warning", targetId: id, title: `Classification released — ${this.name(id)}`, detail: "Track no longer held; encounter must be re-assessed when reacquired." });
      }
    for (const a of s.assessments) {
      const lock = nav.locks[a.id];
      if (!lock && a.riskOfCollision && a.encounter !== "none") {
        nav.locks[a.id] = { encounter: a.encounter, reason: a.reason, t: s.t };
        this.emit({ t: s.t, kind: "risk", targetId: a.id, title: `Risk of collision — ${this.name(a.id)}`, detail: `DCPA ${(a.dcpa / NM).toFixed(2)} NM in ${(a.tcpa / 60).toFixed(1)} min (Rule 7).`, rule: "Rule 7" });
        this.emit({ t: s.t, kind: "classify", targetId: a.id, title: `${RULES[a.encounter].title} — ${this.name(a.id)}`, detail: a.reason, rule: RULES[a.encounter].rule });
      } else if (lock) {
        if (a.tcpa <= 0 && a.range > safe) {
          delete nav.locks[a.id];
          this.emit({ t: s.t, kind: "clear", targetId: a.id, title: `Past and clear — ${this.name(a.id)}`, detail: `Range ${(a.range / NM).toFixed(2)} NM and opening.` });
        } else {
          a.encounter = lock.encounter;
          a.role = RULES[lock.encounter].role;
          a.rule = RULES[lock.encounter].rule;
          a.reason = `${lock.reason} (Classification held since ${fmtT(lock.t)} until past and clear.)`;
        }
      }
    }
  }

  private decide(s: Snapshot) {
    const nav = s.nav;
    const p = this.params;
    const os = s.vessels[0]; // used only for orders (ordered heading/speed are commands, not measurements)
    const own = this.kin(s);
    const tracks = this.activeTracks(s);
    const A = s.assessments;
    const risky = A.filter((a) => a.riskOfCollision && a.encounter !== "none");
    const plan = (targets: TargetAssessment[], stage: "initial" | "stand-on-action") => {
      nav.lastPlanT = s.t;
      return planManeuver(own, nav.baseCourse, nav.baseSpeed, targets, A, tracks, p, stage);
    };

    for (const a of A.filter((x) => x.risk === "critical")) {
      const key = `crit:${a.id}`;
      if (!nav.notified.includes(key)) {
        nav.notified.push(key);
        this.emit({ t: s.t, kind: "warning", targetId: a.id, title: `CLOSE QUARTERS — ${this.name(a.id)}`, detail: `DCPA ${(a.dcpa / NM).toFixed(2)} NM, TCPA ${(a.tcpa / 60).toFixed(1)} min. Rule 17(b): take the action that best aids to avoid collision.`, rule: "Rule 17(b)" });
      }
    }

    if (nav.control === "manual") {
      nav.mode = "manual";
      if (!risky.length) nav.recommendation = null;
      else if (s.t - nav.lastPlanT >= REPLAN_S || !nav.recommendation) {
        nav.baseCourse = os.orderedHeading;
        nav.baseSpeed = os.orderedSpeed;
        nav.recommendation = plan(risky, risky.some((a) => a.role === "give-way") ? "initial" : "stand-on-action");
      }
      return;
    }

    if (nav.mode === "resuming" && risky.some((a) => !nav.maneuver?.targetIds.includes(a.id))) nav.mode = "transit";

    if (nav.mode === "transit" || nav.mode === "stand-on") {
      const giveWay = risky.filter((a) => a.role === "give-way");
      const standOn = risky.filter((a) => a.role === "stand-on");
      let stage: "initial" | "stand-on-action" | null = null;
      if (giveWay.length) stage = "initial";
      else if (standOn.some((a) => a.tcpa < p.standOnActionMin * 60)) stage = "stand-on-action";

      if (!stage && standOn.length) {
        nav.mode = "stand-on";
        nav.recommendation = {
          category: "maintain",
          course: own.heading,
          speed: own.speed,
          delta: 0,
          summary: "Maintain course and speed",
          rule: "Rule 17(a)(i)",
          rationale: [
            ...standOn.map((a) => `${this.name(a.id)}: ${RULES[a.encounter].title} — she is the give-way vessel.`),
            `Keep course and speed; monitor bearing/range. Independent action permitted when TCPA < ${p.standOnActionMin} min and she is not acting (17(a)(ii)).`,
          ],
          predictedMinSep: Math.min(...standOn.map((a) => a.dcpa)),
          feasible: true,
          targetIds: standOn.map((a) => a.id),
        };
        for (const a of standOn) {
          const key = `${a.id}:initial`;
          if (nav.control === "challenge" && !nav.challenged.includes(key)) {
            nav.challenged.push(key);
            nav.challenge = { key, t: s.t, targetIds: [a.id], stage: "initial", situation: `${RULES[a.encounter].title} with ${this.name(a.id)}`, recommendation: nav.recommendation };
            this.emit({ t: s.t, kind: "challenge", targetId: a.id, title: "Decision required", detail: `${RULES[a.encounter].title} with ${this.name(a.id)}. Choose your action.` });
          } else if (!nav.notified.includes(`so:${a.id}`)) {
            nav.notified.push(`so:${a.id}`);
            this.emit({ t: s.t, kind: "decision", targetId: a.id, title: `Stand-on: maintain course and speed — ${this.name(a.id)}`, detail: RULES[a.encounter].principle, rule: "Rule 17(a)(i)" });
          }
        }
        return;
      }
      if (!stage) {
        if (nav.mode === "stand-on") nav.mode = "transit";
        nav.recommendation = null;
        return;
      }
      const rec = plan(risky, stage);
      nav.recommendation = rec;
      if (nav.control === "challenge") {
        const key = `${risky.map((a) => a.id).join("+")}:${stage}`;
        const fresh = risky.some((a) => !nav.challenged.includes(`${a.id}:${stage}`));
        if (fresh) {
          for (const a of risky) nav.challenged.push(`${a.id}:${stage}`);
          nav.challenge = { key, t: s.t, targetIds: risky.map((a) => a.id), stage, situation: risky.map((a) => `${RULES[a.encounter].title} with ${this.name(a.id)}`).join("; "), recommendation: rec };
          this.emit({ t: s.t, kind: "challenge", title: "Decision required", detail: `${nav.challenge.situation}. Choose your action before the recommended response is revealed.` });
        }
        return;
      }
      this.execute(s, rec, "autonomous");
      return;
    }

    if (nav.mode === "avoiding" && nav.maneuver) {
      const m = nav.maneuver;
      const newThreat = risky.filter((a) => !m.targetIds.includes(a.id) && (a.role === "give-way" || a.tcpa < p.standOnActionMin * 60));
      if (m.source === "autonomous" && (newThreat.length || s.t - nav.lastPlanT >= REPLAN_S)) {
        const involved = A.filter((a) => m.targetIds.includes(a.id) || newThreat.includes(a));
        const stillRisky = involved.filter((a) => a.tcpa > 0);
        nav.lastPlanT = s.t;
        const currentOk = minSeparationFor(own, m.course, m.speed, tracks, p) >= p.safeDcpaNm * NM;
        if ((newThreat.length || !currentOk) && stillRisky.length) {
          const rec = plan(stillRisky, newThreat.length || stillRisky.some((a) => a.role === "give-way") ? "initial" : "stand-on-action");
          if (Math.abs(rec.course - m.course) > 1 || Math.abs(rec.speed - m.speed) > 0.1) {
            nav.recommendation = rec;
            this.execute(s, rec, "autonomous", true);
            return;
          }
        }
        // current manoeuvre already covers the new threat
        for (const a of newThreat) m.targetIds.push(a.id);
      }
      const threats = A.filter((a) => m.targetIds.includes(a.id));
      const passed = threats.every((a) => a.tcpa <= 0) && !risky.some((a) => !m.targetIds.includes(a.id));
      if (passed && s.t % RESUME_CHECK_S === 0 && safeToResume(own, nav.baseCourse, nav.baseSpeed, A, tracks, p)) {
        nav.mode = "resuming";
        os.orderedHeading = nav.baseCourse;
        os.orderedSpeed = nav.baseSpeed;
        nav.recommendation = null;
        this.emit({ t: s.t, kind: "resume", title: `Resuming planned course ${Math.round(nav.baseCourse).toString().padStart(3, "0")}°`, detail: "All targets past and clear; trial check confirms the planned course keeps every target outside the safe passing distance (Rule 8(d))." });
      }
      return;
    }

    if (nav.mode === "resuming") {
      if (Math.abs(norm180(own.heading - nav.baseCourse)) < 0.5 && Math.abs(os.speed - nav.baseSpeed) < 0.1) {
        nav.mode = "transit";
        nav.maneuver = null;
        this.emit({ t: s.t, kind: "clear", title: "Back on planned course", detail: `Steady on ${Math.round(nav.baseCourse)}° at ${nav.baseSpeed.toFixed(1)} kn.` });
      }
    }
  }

  private execute(s: Snapshot, rec: NonNullable<NavState["recommendation"]>, source: "autonomous", amended = false) {
    const os = s.vessels[0];
    const nav = s.nav;
    nav.mode = "avoiding";
    nav.maneuver = { course: rec.course, speed: rec.speed, startedAt: s.t, targetIds: rec.targetIds, source, summary: rec.summary };
    os.orderedHeading = rec.course;
    os.orderedSpeed = rec.speed;
    this.emit({
      t: s.t,
      kind: amended ? "maneuver" : "decision",
      title: `${amended ? "Manoeuvre amended" : "Avoiding action"}: ${rec.summary}`,
      detail: `${rec.rule}. ${rec.rationale.join(" ")} Predicted min separation ${(rec.predictedMinSep / NM).toFixed(2)} NM.`,
      rule: rec.rule,
    });
  }

  /** Options shown to a trainee for a pending challenge. */
  static buildChoice(nav: NavState, os: VesselState, category: ActionCategory, magnitude: number, speedPct: number) {
    const delta = category.startsWith("starboard") ? magnitude : category.startsWith("port") ? -magnitude : 0;
    const course = norm360(nav.baseCourse + delta);
    const speed = category.endsWith("speed") ? (nav.baseSpeed * speedPct) / 100 : category === "maintain" ? os.orderedSpeed : nav.baseSpeed;
    return { course, speed, label: describeAction(delta, course, speed, nav.baseSpeed) };
  }
}
