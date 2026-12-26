"use client";
// Cinematic guided demo. Each beat sets an absolute state (camera, environment, sensors, layers) and its
// caption is computed from the live engine at render time — nothing is pre-recorded.
import { useEffect } from "react";
import { RULES } from "@/engine/colreg";
import { NM } from "@/engine/math";
import { PRESETS } from "@/engine/scenarios";
import { SENSOR_PRESETS } from "@/engine/sensors/config";
import type { Environment, SensorConfig, Snapshot } from "@/engine/types";
import { alertStats } from "@/report/data";
import { engine, useSim, type CameraMode, type Shot } from "@/sim/store";
import { clock, mmss, nm } from "./format";

type Store = ReturnType<typeof useSim.getState>;
interface Caption {
  kicker: string;
  title: string;
  body: string;
  stats: [string, string, string?][];
}
interface Beat {
  at: number;
  speed: number;
  env?: Partial<Environment>;
  sensors?: (c: SensorConfig) => void;
  instructor?: boolean;
  camera: CameraMode | Partial<Shot>;
  select?: (s: Snapshot) => string | undefined;
  spawn?: boolean;
  caption: (s: Snapshot) => Caption;
}

const DAY: Partial<Environment> = { timeOfDay: "day", seaState: 3, windKn: 14, rain: 0, visibilityNm: 10 };
const mostCritical = (s: Snapshot) => [...s.assessments].filter((a) => a.acquired && a.tcpa > 0).sort((a, b) => a.dcpa - b.dcpa)[0];
const lastEvent = (s: Snapshot, kinds: string[]) => engine.sim.events.filter((e) => e.t <= s.t && kinds.includes(e.kind)).pop();
const st = (s: Snapshot, key: string) => s.diag.find((d) => d.key === key)?.status ?? "—";
const STATUS_TONE: Record<string, string> = { NOMINAL: "#3fd18b", DEGRADED: "#f5c542", UNRELIABLE: "#ff8a3d", LOST: "#ff3b5c" };

export const BEATS: Beat[] = [
  {
    at: 0,
    speed: 4,
    env: DAY,
    camera: { focus: "OS", dist: 2600, height: 900, orbit: 0.045, angle: 2.4, lookY: 40 },
    caption: (s) => ({
      kicker: "Live simulation",
      title: "Maritime Command",
      body: "An integrated navigation, collision-avoidance and sensor-warfare simulator. Every vessel, sensor and decision you are about to see is computed live by the engine.",
      stats: [
        ["Vessels", String(s.vessels.length)],
        ["Engine", "1 Hz deterministic"],
        ["Position", "51°N 001°30′E"],
      ],
    }),
  },
  {
    at: 30,
    speed: 5,
    camera: "tactical",
    caption: (s) => ({
      kicker: "Operational picture",
      title: "Dover Strait — Traffic Separation Scheme",
      body: "Own ship north-east bound in the inshore lane. Slower traffic ahead, a faster container ship astern, the opposing lane to port, and cross-channel ferries cutting across both lanes.",
      stats: [
        ["Tracks", String(s.assessments.length)],
        ["Radar", st(s, "radar"), STATUS_TONE[st(s, "radar")]],
        ["AIS", st(s, "ais"), STATUS_TONE[st(s, "ais")]],
      ],
    }),
  },
  {
    at: 62,
    speed: 4,
    camera: "follow",
    select: (s) => mostCritical(s)?.id,
    caption: (s) => {
      const a = mostCritical(s);
      return {
        kicker: "Threat assessment",
        title: a ? `Risk of collision — ${engine.sim.name(a.id)}` : "Assessing risk",
        body: a ? `${RULES[a.encounter].title}. ${RULES[a.encounter].principle}` : "Tracks established; computing closest point of approach for every contact.",
        stats: a
          ? [
              ["CPA", `${nm(a.dcpa)} NM`, a.riskOfCollision ? "#ff8a3d" : undefined],
              ["TCPA", mmss(a.tcpa)],
              ["Rule", a.rule],
            ]
          : [],
      };
    },
  },
  {
    at: 100,
    speed: 4,
    camera: "bridge",
    caption: (s) => {
      const d = lastEvent(s, ["decision", "maneuver"]);
      const rec = s.nav.maneuver;
      return {
        kicker: "Autonomous decision",
        title: d ? d.title : "Decision pending",
        body: "Trial-manoeuvre planning simulates own ship's turning circle against every tracked contact and selects the smallest rule-compliant alteration that passes clear (Rule 8).",
        stats: [
          ["Ordered", rec ? `${Math.round(rec.course).toString().padStart(3, "0")}° / ${rec.speed.toFixed(1)} kn` : "—"],
          ["Pred. min sep", s.nav.recommendation ? `${nm(s.nav.recommendation.predictedMinSep)} NM` : "—"],
          ["Mode", s.nav.mode.toUpperCase()],
        ],
      };
    },
  },
  {
    at: 240,
    speed: 5,
    env: { ...DAY, timeOfDay: "night" },
    camera: { focus: "OS", dist: 560, height: 70, orbit: 0.07, angle: 3.6, lookY: 25 },
    caption: () => ({
      kicker: "Night operations",
      title: "Lights tell the story",
      body: "Masthead, sidelights and sternlight per COLREG Annex I; lit bridges, coastal lights and the South Foreland light. The collision-avoidance engine keeps working on radar and AIS in the dark.",
      stats: [
        ["Visibility", "10 NM"],
        ["Heading ref", "GYRO"],
      ],
    }),
  },
  {
    at: 420,
    speed: 6,
    instructor: true,
    sensors: (c) => {
      c.channels.spoofing = { on: true, level: 1 };
      c.channels.gnss = { on: true, level: 0.08 }; // quiet receiver: the spoof is the only error source
      c.positionProfile = "severe";
    },
    camera: { focus: "OS", dist: 1900, height: 1500, orbit: 0.03, angle: 1.2, lookY: 0 },
    caption: (s) => {
      const err = Math.hypot(s.own.x - s.vessels[0].x, s.own.y - s.vessels[0].y);
      const a = mostCritical(s);
      const dErr = a?.vesselId ? Math.abs(a.dcpa - s.truth[a.vesselId].dcpa) : null;
      return {
        kicker: "Electronic attack",
        title: "GNSS spoofing — and the receiver doesn't know",
        body: "Synthetic false positions pull the ship's GNSS solution away (purple line: truth vs estimate) while the receiver still reports healthy quality. Radar measures relative range and bearing, so collision assessment stays correct.",
        stats: [
          ["Position error", `${err.toFixed(0)} m`, err > 150 ? "#ff3b5c" : "#f5c542"],
          ["GNSS status", st(s, "gnss"), STATUS_TONE[st(s, "gnss")]],
          ["CPA error", dErr === null ? "—" : `${dErr.toFixed(0)} m`, "#3fd18b"],
        ],
      };
    },
  },
  {
    at: 640,
    speed: 5,
    instructor: false,
    sensors: (c) => {
      c.channels.spoofing = { on: true, level: 1 };
      c.positionProfile = "severe";
      c.failures.radar = true;
    },
    camera: "tactical",
    caption: (s) => ({
      kicker: "Sensor failure",
      title: "Radar down — tracks coasting",
      body: "With no radar video the trackers extrapolate their last vectors. Uncertainty circles grow every second; after 45 s without an update a track is declared lost.",
      stats: [
        ["Radar", st(s, "radar"), STATUS_TONE[st(s, "radar")]],
        ["Coasting", String(Object.values(s.tracks).filter((t) => t.status === "coasting").length)],
        ["Lost", String(Object.values(s.tracks).filter((t) => t.status === "lost").length)],
      ],
    }),
  },
  {
    at: 720,
    speed: 5,
    env: { timeOfDay: "night", seaState: 6, windKn: 45, rain: 0.9, visibilityNm: 2.5 },
    sensors: (c) => {
      c.channels.seaClutter = { on: true, level: 0.9 };
      c.channels.rainClutter = { on: true, level: 0.8 };
      c.channels.vesselMotion = { on: true, level: 0.85 };
    },
    camera: { focus: "OS", dist: 700, height: 110, orbit: -0.05, angle: 0.4, lookY: 20 },
    caption: (s) => ({
      kicker: "Heavy weather",
      title: "Sea state 6 · 45 knots · heavy rain",
      body: "Spoofing cleared and radar restored — into a storm. Roll and pitch degrade every sensor, sea and rain clutter swamp small echoes, and lightning cuts through restricted visibility.",
      stats: [
        ["Roll", `±${s.motion.rollAmp.toFixed(1)}°`],
        ["Clutter returns", String(s.obs.clutter.length)],
        ["Radar", st(s, "radar"), STATUS_TONE[st(s, "radar")]],
      ],
    }),
  },
  {
    at: 900,
    speed: 4,
    spawn: true,
    camera: "tactical",
    select: (s) => s.vessels.filter((v) => v.id.startsWith("X")).pop()?.id,
    caption: (s) => {
      const x = s.vessels.filter((v) => v.id.startsWith("X")).pop();
      const a = x ? s.assessments.find((y) => y.vesselId === x.id) : undefined;
      return {
        kicker: "Dark contact",
        title: "Fast craft — no AIS, collision course",
        body: "An unidentified craft at 26 knots with its transponder off. Only radar sees it: the track is acquired, classified under the rules and avoided automatically.",
        stats: [
          ["Track", a ? a.trackStatus.toUpperCase() : "SEARCHING"],
          ["CPA", a?.acquired ? `${nm(a.dcpa)} NM` : "—", a?.riskOfCollision ? "#ff8a3d" : undefined],
          ["Action", s.nav.maneuver?.summary ?? "—"],
        ],
      };
    },
  },
  {
    at: 1300,
    speed: 3,
    env: { ...DAY, timeOfDay: "dusk", seaState: 4, windKn: 22 },
    camera: { focus: "OS", dist: 5200, height: 3200, orbit: 0.02, angle: 2.2, lookY: 0 },
    caption: (s) => {
      const a = alertStats(engine.sim, s.t);
      const min = Math.min(...Object.values(s.minRange).map((m) => m.range)) / NM;
      return {
        kicker: "Mission debrief",
        title: s.collided.length ? "Collision recorded" : "Safe passage — zero collisions",
        body: "Spoofing, jamming-grade failures, storm and a dark contact — every number on this screen was computed live by the simulation engine and is reproducible from the same seed.",
        stats: [
          ["Closest pass", `${min.toFixed(2)} NM`, min >= 0.9 ? "#3fd18b" : "#ff8a3d"],
          ["Manoeuvres", String(engine.sim.events.filter((e) => e.t <= s.t && (e.kind === "maneuver" || (e.kind === "decision" && !e.title.startsWith("Stand-on")))).length)],
          ["False alerts", `${a.falseAlertS} s`],
          ["Sim time", clock(s.t)],
        ],
      };
    },
  },
];
export const DEMO_END = 1380;

/** Apply beat i: absolute state so jumping back and forth is consistent. */
export function enterBeat(i: number, store: Store = useSim.getState()) {
  const b = BEATS[i];
  // sensors: start from the scenario baseline and re-apply every sensor change up to this beat
  const cfg = structuredClone(SENSOR_PRESETS.normal.config());
  for (const prev of BEATS.slice(0, i + 1)) prev.sensors?.(cfg);
  if (i >= 7) {
    cfg.channels.spoofing = { on: false, level: 1 };
    cfg.failures.radar = false;
  }
  if (JSON.stringify(cfg) !== JSON.stringify(store.sensors)) store.setSensors((c) => Object.assign(c, cfg));
  const env = BEATS.slice(0, i + 1).reduce<Partial<Environment>>((e, x) => ({ ...e, ...x.env }), {});
  store.setEnv(env);
  if (b.spawn && !engine.sim.at(store.step).vessels.some((v) => v.id.startsWith("X"))) store.spawnDarkContact();
  const snap = engine.sim.at(Math.floor(engine.time));
  const sel = b.select?.(snap);
  if (sel) store.select(sel);
  useSim.setState((s) => ({ speed: b.speed, layers: { ...s.layers, instructor: !!b.instructor, labels: true, sensor: true }, demoBeat: i }));
  if (typeof b.camera === "string") store.setCamera(b.camera);
  else store.setShot({ ...b.camera, focus: b.camera.focus ?? "OS" });
}

export function startDemo() {
  const store = useSim.getState();
  const sc = PRESETS.strait();
  sc.params.control = "autonomous";
  store.loadScenario(sc);
  useSim.setState({ presentation: true, consoleOpen: false, view: "command" });
  enterBeat(0);
  store.play();
}

export function stopDemo() {
  useSim.setState({ demoBeat: null, presentation: false });
  useSim.getState().setCamera("tactical");
}

export function gotoBeat(i: number) {
  const j = Math.max(0, Math.min(BEATS.length - 1, i));
  useSim.getState().seek(BEATS[j].at);
  enterBeat(j);
}

/** Advances beats as simulation time passes and stops at the end card. */
export function DemoDirector() {
  const step = useSim((s) => s.step);
  const beat = useSim((s) => s.demoBeat);
  useEffect(() => {
    if (beat === null) return;
    const next = BEATS[beat + 1];
    if (next && step >= next.at) enterBeat(beat + 1);
    if (step >= DEMO_END && useSim.getState().playing) useSim.getState().pause();
  }, [step, beat]);
  return null;
}

export function DemoCaption() {
  const beat = useSim((s) => s.demoBeat);
  const step = useSim((s) => s.step);
  if (beat === null) return null;
  const snap = engine.sim.at(step);
  const c = BEATS[beat].caption(snap);
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/70 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />
      <div className="pointer-events-none absolute top-4 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-danger/40 bg-black/50 px-3 py-1 text-[10px] font-bold tracking-[0.22em] text-danger backdrop-blur">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-danger" /> LIVE SIMULATION · T+ {clock(step)}
      </div>
      <div key={beat} className="caption-in pointer-events-none absolute bottom-16 left-8 max-w-[760px]">
        <div className="text-[11px] font-semibold tracking-[0.32em] text-sonar uppercase">
          {String(beat + 1).padStart(2, "0")} / {String(BEATS.length).padStart(2, "0")} · {c.kicker}
        </div>
        <div className="mt-1 text-[34px] leading-[40px] font-semibold tracking-tight text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.8)]">{c.title}</div>
        <p className="mt-2 max-w-[640px] text-[14px] leading-[21px] text-foam/90 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">{c.body}</p>
        {c.stats.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {c.stats.map(([k, v, color]) => (
              <div key={k} className="rounded-md border border-white/15 bg-black/45 px-3 py-1.5 backdrop-blur">
                <div className="text-[9.5px] tracking-[0.18em] text-mist uppercase">{k}</div>
                <div className="mono text-[17px] leading-6" style={{ color: color ?? "#e4eef8" }}>
                  {v}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="pointer-events-auto absolute right-6 bottom-5 flex items-center gap-1.5">
        {BEATS.map((b, i) => (
          <button key={i} onClick={() => gotoBeat(i)} title={`Beat ${i + 1}`} className={`h-1.5 rounded-full transition-all ${i === beat ? "w-8 bg-sonar" : i < beat ? "w-3 bg-sonar/50" : "w-3 bg-white/25"}`} />
        ))}
      </div>
    </>
  );
}
