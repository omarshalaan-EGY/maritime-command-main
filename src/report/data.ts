// Analytics extracted from the engine's snapshot history (shared by the Analytics view and the PDF report).
import { RULES } from "@/engine/colreg";
import { KN, NM, rad } from "@/engine/math";
import type { Encounter, RiskLevel, SimEvent } from "@/engine/types";
import type { Simulation } from "@/engine/simulation";

export const SERIES = ["#ffb347", "#ff6b8b", "#c792ff", "#5ee38f", "#f5c542", "#7fb8ff", "#ff8a3d", "#4dd0e1", "#e57373"];

export interface Sample {
  t: number;
  min: number;
  osHdg: number;
  osSpd: number;
  [k: string]: number | null;
}

export interface TargetOutcome {
  id: string;
  name: string;
  type: string;
  encounter: Encounter;
  rule: string;
  role: string;
  minRangeNm: number;
  minRangeT: number;
  minPredictedDcpaNm: number | null;
  collided: boolean;
}

export function buildAnalytics(sim: Simulation, upto: number, every = 5) {
  const end = Math.min(upto, sim.history.length - 1);
  const h = sim.history;
  const first = h[0];
  const targets = first.vessels.slice(1).map((v) => ({ id: v.id, name: v.name }));
  const samples: Sample[] = [];
  for (let t = 0; t <= end; t += every) {
    const s = h[t];
    const row: Sample = { t, min: t / 60, osHdg: s.vessels[0].heading, osSpd: s.vessels[0].speed };
    for (const a of s.assessments) {
      row[`${a.id}_dcpa`] = a.acquired ? a.dcpa / NM : null;
      row[`${a.id}_tcpa`] = a.acquired && a.tcpa > 0 && a.tcpa < 3600 ? a.tcpa / 60 : null;
      row[`${a.id}_range`] = s.trueRange[a.id] / NM;
    }
    samples.push(row);
  }
  const traj = h[end].vessels.map((v, i) => {
    const pts: [number, number][] = [];
    for (let t = 0; t <= end; t += 10) if (h[t].vessels[i]) pts.push([h[t].vessels[i].x / NM, h[t].vessels[i].y / NM]);
    return { id: v.id, name: v.name, own: i === 0, pts };
  });
  const risk: Record<string, { t: number; risk: RiskLevel }[]> = {};
  for (const tg of targets) risk[tg.id] = [];
  for (let t = 0; t <= end; t += every) for (const a of h[t].assessments) risk[a.id].push({ t, risk: a.risk });

  const events = sim.events.filter((e) => e.t <= end);
  const last = h[end];
  const outcomes: TargetOutcome[] = targets.map(({ id, name }) => {
    const cls = events.find((e) => e.kind === "classify" && e.targetId === id);
    const enc = (Object.keys(RULES) as Encounter[]).find((k) => cls?.title.startsWith(RULES[k].title)) ?? "none";
    let minPred: number | null = null;
    for (let t = 0; t <= end; t += every) {
      const a = h[t].assessments.find((x) => x.id === id);
      if (a?.acquired && a.tcpa > 0) minPred = Math.min(minPred ?? Infinity, a.dcpa / NM);
    }
    return {
      id,
      name,
      type: first.vessels.find((v) => v.id === id)!.type,
      encounter: enc,
      rule: RULES[enc].rule,
      role: RULES[enc].role,
      minRangeNm: (last.minRange[id]?.range ?? NaN) / NM,
      minRangeT: last.minRange[id]?.t ?? 0,
      minPredictedDcpaNm: minPred,
      collided: last.collided.includes(id),
    };
  });

  // Own-ship track keeping relative to the planned course line from the start position.
  const os0 = first.vessels[0];
  const c0 = rad(first.nav.baseCourse);
  let maxXte = 0;
  let offCourse = 0;
  for (let t = 0; t <= end; t++) {
    const v = h[t].vessels[0];
    const dx = v.x - os0.x;
    const dy = v.y - os0.y;
    maxXte = Math.max(maxXte, Math.abs(dx * Math.cos(c0) - dy * Math.sin(c0)));
    if (h[t].nav.mode === "avoiding" || h[t].nav.mode === "resuming") offCourse++;
  }
  const v = last.vessels[0];
  const along = (v.x - os0.x) * Math.sin(c0) + (v.y - os0.y) * Math.cos(c0);
  const delayS = end > 0 ? (os0.speed * KN * end - along) / (os0.speed * KN || 1) : 0;
  const maneuvers = events.filter((e) => (e.kind === "decision" && !e.title.startsWith("Stand-on")) || e.kind === "maneuver" || (e.kind === "command" && e.title.startsWith("Trainee")) || (e.kind === "command" && e.title === "Helm order"));
  const minOverall = outcomes.reduce((m, o) => Math.min(m, o.minRangeNm), Infinity);
  const safe = sim.params.safeDcpaNm;
  const collisions = outcomes.filter((o) => o.collided).length;
  const verdict = collisions ? "COLLISION" : minOverall >= safe * 0.95 ? "SAFE PASSING ACHIEVED" : minOverall >= safe * 0.5 ? "CLOSE-QUARTERS — BELOW SAFE CPA" : "NEAR MISS";

  return {
    end,
    targets,
    samples,
    traj,
    risk,
    events,
    outcomes,
    maneuvers,
    metrics: { minOverall, maxXteNm: maxXte / NM, offCourseMin: offCourse / 60, delayMin: delayS / 60, collisions, verdict, safe },
  };
}

export type Analytics = ReturnType<typeof buildAnalytics>;
export const logKinds = (e: SimEvent) => ["risk", "classify", "decision", "maneuver", "resume", "clear", "warning", "collision", "command", "challenge", "cpa"].includes(e.kind);

// ── Sensor performance (ground truth vs observations/estimates) ───────────────
export interface SensorRow {
  t: number;
  min: number;
  ownErr: number; // filtered own-position error, m
  gnssErr: number | null; // raw GNSS error, m
  gnssBias: number; // slowly varying bias + drift component, m
  hdgErr: number; // heading in use − true, deg
  gyroErr: number | null;
  magErr: number;
  rangeErr: number | null; // mean |radar range error| over real-target plots, m
  brgErr: number | null; // mean |radar true-bearing error|, deg
  conf: number | null; // mean confidence of live tracks
  live: number; // live tracks on real vessels
  lost: number;
  falseTracks: number;
}

export function sensorSeries(sim: Simulation, from: number, to: number, every = 5): SensorRow[] {
  const rows: SensorRow[] = [];
  const end = Math.min(to, sim.history.length - 1);
  for (let t = Math.max(0, from); t <= end; t += every) {
    const s = sim.history[t];
    const os = s.vessels[0];
    const byId = Object.fromEntries(s.vessels.map((v) => [v.id, v]));
    const real = s.obs.plots.filter((p) => byId[p.src]);
    const rErr = real.map((p) => Math.abs(p.range - Math.hypot(byId[p.src].x - os.x, byId[p.src].y - os.y)));
    const bErr = real.map((p) => Math.abs(((p.bearing - (Math.atan2(byId[p.src].x - os.x, byId[p.src].y - os.y) * 180) / Math.PI + 540) % 360) - 180));
    const tracks = Object.values(s.tracks);
    const live = tracks.filter((tr) => tr.status !== "tentative" && tr.status !== "lost");
    const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
    const g = s.sensors.ownGnss;
    rows.push({
      t,
      min: t / 60,
      ownErr: Math.hypot(s.own.x - os.x, s.own.y - os.y),
      gnssErr: s.obs.gnss ? Math.hypot(s.obs.gnssErr.x, s.obs.gnssErr.y) : null,
      gnssBias: Math.hypot(g.bx + g.wx, g.by + g.wy),
      hdgErr: s.obs.headingErr,
      gyroErr: s.obs.gyro === null ? null : ((s.obs.gyro - os.heading + 540) % 360) - 180,
      magErr: ((s.obs.magnetic - os.heading + 540) % 360) - 180,
      rangeErr: mean(rErr),
      brgErr: mean(bErr),
      conf: mean(live.map((tr) => tr.confidence)),
      live: live.filter((tr) => tr.vesselId).length,
      lost: tracks.filter((tr) => tr.status === "lost").length,
      falseTracks: live.filter((tr) => !tr.vesselId).length,
    });
  }
  return rows;
}

/** False/missed collision alerts: estimate-based risk compared with ground-truth risk, per step. */
export function alertStats(sim: Simulation, end: number) {
  let falseAlertS = 0;
  let missedAlertS = 0;
  let maxOwnErr = 0;
  let sumSq = 0;
  let maxHdg = 0;
  const falseIds = new Set<string>();
  const n = Math.min(end, sim.history.length - 1);
  for (let t = 0; t <= n; t++) {
    const s = sim.history[t];
    for (const a of s.assessments) {
      if (!a.vesselId) falseIds.add(a.id);
      if (a.riskOfCollision && (!a.vesselId || !s.truth[a.vesselId]?.risk)) falseAlertS++;
    }
    for (const [vid, tr] of Object.entries(s.truth)) if (tr.risk && !s.assessments.some((a) => a.vesselId === vid && a.riskOfCollision)) missedAlertS++;
    const e = Math.hypot(s.own.x - s.vessels[0].x, s.own.y - s.vessels[0].y);
    maxOwnErr = Math.max(maxOwnErr, e);
    sumSq += e * e;
    maxHdg = Math.max(maxHdg, Math.abs(s.obs.headingErr));
  }
  const lostEvents = sim.events.filter((e) => e.t <= n && e.title.startsWith("Target track LOST")).length;
  return { falseAlertS, missedAlertS, falseTracks: falseIds.size, lostEvents, maxOwnErr, rmsOwnErr: Math.sqrt(sumSq / (n + 1)), maxHdg };
}
