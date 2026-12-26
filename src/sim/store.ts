"use client";
// UI state (Zustand) + the single simulation engine instance and its real-time clock.
// The engine and the continuous clock live outside React; the store only publishes the integer step,
// so panels re-render at most once per simulated second while the 3D scene interpolates every frame.
import { create } from "zustand";
import { PRESETS, onCollision } from "@/engine/scenarios";
import { Simulation } from "@/engine/simulation";
import { SENSOR_PRESETS } from "@/engine/sensors/config";
import type { Command, ControlMode, Environment, Scenario, SensorConfig, SensorPresetId, SimParams } from "@/engine/types";

export type CameraMode = "tactical" | "follow" | "bridge" | "free" | "cinematic";

/** Cinematic shot: orbit a vessel at distance/height, rotating at `orbit` rad/s (sim-time independent). */
export interface Shot {
  focus: string;
  dist: number;
  height: number;
  orbit: number;
  angle: number;
  lookY: number;
}
export type View = "command" | "sensors" | "training" | "editor" | "analytics";
export const SPEEDS = [0.25, 0.5, 1, 2, 5, 10, 30];

export const engine = {
  sim: new Simulation(PRESETS.baseline()),
  time: 0, // continuous simulation time (s), read by the renderer every frame
};

type CommandInput = Command extends infer C ? (C extends Command ? Omit<C, "t"> : never) : never;

interface Layers {
  labels: boolean;
  trails: boolean;
  vectors: boolean;
  domain: boolean;
  sensor: boolean; // estimated tracks, uncertainty, radar returns
  instructor: boolean; // ground truth vs estimate (debug/instructor view)
}

interface State {
  step: number;
  playing: boolean;
  speed: number;
  revision: number;
  scenario: Scenario;
  env: Environment;
  params: SimParams;
  sensors: SensorConfig;
  selectedId: string;
  cameraMode: CameraMode;
  cameraReset: number;
  view: View;
  layers: Layers;
  challengeAt: number | null;
  briefing: boolean;
  fps: number;
  presentation: boolean;
  consoleOpen: boolean;
  shot: Shot;
  demoBeat: number | null;
  baseline: { sensors: SensorConfig; env: Environment };
  togglePresentation(on?: boolean): void;
  toggleConsole(on?: boolean): void;
  setShot(s: Partial<Shot>): void;
  setDemoBeat(b: number | null): void;
  restoreBaseline(): void;
  spawnDarkContact(): void;
  play(): void;
  pause(): void;
  toggle(): void;
  setSpeed(s: number): void;
  seek(t: number): void;
  stepBy(d: number): void;
  reset(): void;
  loadScenario(sc: Scenario, opts?: { briefing?: boolean }): void;
  editScenario(fn: (sc: Scenario) => Scenario): void;
  setEnv(e: Partial<Environment>): void;
  setParams(p: Partial<SimParams>): void;
  setSensors(fn: (c: SensorConfig) => void): void;
  applySensorPreset(id: Exclude<SensorPresetId, "custom">): void;
  command(c: CommandInput): void;
  setControl(c: ControlMode): void;
  select(id: string): void;
  setCamera(m: CameraMode): void;
  resetCamera(): void;
  setView(v: View): void;
  toggleLayer(k: keyof Layers): void;
  closeChallenge(): void;
  setBriefing(b: boolean): void;
}

const initial = engine.sim.scenario;

export const useSim = create<State>((set, get) => {
  const sync = (extra: Partial<State> = {}) => set((s) => ({ step: Math.floor(engine.time), revision: s.revision + 1, ...extra }));
  return {
    step: 0,
    playing: false,
    speed: 5,
    revision: 0,
    scenario: initial,
    env: { ...initial.env },
    params: { ...initial.params },
    sensors: structuredClone(initial.sensors),
    selectedId: initial.vessels[1]?.id ?? "OS",
    cameraMode: "tactical",
    cameraReset: 0,
    view: "command",
    layers: { labels: true, trails: true, vectors: true, domain: true, sensor: true, instructor: false },
    challengeAt: null,
    briefing: false,
    fps: 0,
    presentation: false,
    consoleOpen: false,
    shot: { focus: "OS", dist: 3000, height: 1200, orbit: 0.04, angle: 0.6, lookY: 20 },
    demoBeat: null,
    baseline: { sensors: structuredClone(initial.sensors), env: { ...initial.env } },
    play: () => {
      if (engine.time >= engine.sim.duration) engine.time = 0;
      set({ playing: true, briefing: false, step: Math.floor(engine.time) });
    },
    pause: () => set({ playing: false }),
    toggle: () => (get().playing ? get().pause() : get().play()),
    setSpeed: (speed) => set({ speed }),
    seek: (t) => {
      const from = Math.floor(engine.time);
      let to = Math.max(0, Math.min(engine.sim.duration, t));
      engine.sim.ensure(Math.ceil(to));
      // moving forward never skips an unanswered training decision
      const ch = pendingChallenge(from, Math.floor(to));
      if (ch !== null) to = ch;
      engine.time = to;
      set({ step: Math.floor(to), ...(ch !== null ? { playing: false, challengeAt: ch } : {}) });
    },
    stepBy: (d) => {
      set({ playing: false });
      get().seek(Math.floor(engine.time) + d);
    },
    reset: () => {
      engine.sim.load(get().scenario);
      engine.time = 0;
      sync({ playing: false, challengeAt: null, params: { ...get().scenario.params }, env: { ...get().scenario.env }, sensors: structuredClone(get().scenario.sensors) });
    },
    loadScenario: (sc, opts) => {
      engine.sim.load(sc);
      engine.time = 0;
      sync({
        scenario: sc,
        env: { ...sc.env },
        params: { ...sc.params },
        sensors: structuredClone(sc.sensors),
        playing: false,
        challengeAt: null,
        briefing: !!opts?.briefing,
        cameraReset: get().cameraReset + 1,
        baseline: { sensors: structuredClone(sc.sensors), env: { ...sc.env } },
        selectedId: sc.vessels[1]?.id ?? sc.vessels[0].id,
      });
    },
    editScenario: (fn) => {
      const sc = fn(structuredClone(get().scenario));
      const sel = sc.vessels.some((v) => v.id === get().selectedId) ? get().selectedId : sc.vessels[0].id;
      engine.sim.load(sc);
      engine.time = 0;
      sync({ scenario: sc, env: { ...sc.env }, params: { ...sc.params }, sensors: structuredClone(sc.sensors), playing: false, challengeAt: null, selectedId: sel });
    },
    setEnv: (e) => {
      engine.sim.updateParams(Math.floor(engine.time), {}, e);
      sync({ env: { ...engine.sim.env }, scenario: { ...get().scenario, env: { ...get().scenario.env, ...e } } });
    },
    setParams: (p) => {
      engine.sim.updateParams(Math.floor(engine.time), p, {});
      sync({ params: { ...engine.sim.params }, scenario: { ...get().scenario, params: { ...get().scenario.params, ...p } } });
    },
    // sensor changes apply from the current simulation time; the history before it is kept
    setSensors: (fn) => {
      const cfg = structuredClone(get().sensors);
      fn(cfg);
      if (cfg.preset !== "custom" && JSON.stringify(cfg) !== JSON.stringify(SENSOR_PRESETS[cfg.preset as Exclude<SensorPresetId, "custom">]?.config())) cfg.preset = "custom";
      engine.sim.updateSensors(Math.floor(engine.time), cfg);
      sync({ sensors: structuredClone(engine.sim.sensors), scenario: { ...get().scenario, sensors: structuredClone(engine.sim.sensors) } });
    },
    applySensorPreset: (id) => {
      const p = SENSOR_PRESETS[id];
      const cfg = p.config();
      engine.sim.updateSensors(Math.floor(engine.time), cfg);
      if (p.env) engine.sim.updateParams(Math.floor(engine.time), {}, p.env);
      sync({ sensors: structuredClone(engine.sim.sensors), env: { ...engine.sim.env }, scenario: { ...get().scenario, sensors: cfg, env: { ...get().scenario.env, ...p.env } } });
    },
    command: (c) => {
      engine.sim.command({ ...c, t: Math.floor(engine.time) } as Command);
      sync();
    },
    setControl: (control) => get().command({ kind: "control", control }),
    select: (selectedId) => set({ selectedId }),
    setCamera: (cameraMode) => set({ cameraMode }),
    resetCamera: () => set((s) => ({ cameraReset: s.cameraReset + 1 })),
    setView: (view) => set({ view }),
    toggleLayer: (k) => set((s) => ({ layers: { ...s.layers, [k]: !s.layers[k] } })),
    closeChallenge: () => set({ challengeAt: null }),
    setBriefing: (briefing) => set({ briefing }),
    togglePresentation: (on) => set((s) => ({ presentation: on ?? !s.presentation })),
    toggleConsole: (on) => set((s) => ({ consoleOpen: on ?? !s.consoleOpen })),
    setShot: (p) => set((s) => ({ shot: { ...s.shot, ...p }, cameraMode: "cinematic", cameraReset: s.cameraReset + 1 })),
    setDemoBeat: (demoBeat) => set({ demoBeat }),
    restoreBaseline: () => {
      const { sensors, env } = get().baseline;
      const t = Math.floor(engine.time);
      engine.sim.updateSensors(t, sensors);
      engine.sim.updateParams(t, {}, env);
      sync({ sensors: structuredClone(sensors), env: { ...env } });
    },
    // A fast craft with AIS switched off, placed on a collision course from the starboard bow (~7 min).
    spawnDarkContact: () => {
      const snap = engine.sim.at(Math.floor(engine.time));
      const os = snap.vessels[0];
      const n = snap.vessels.filter((v) => v.id.startsWith("X")).length + 1;
      const own = { id: os.id, name: os.name, type: os.type, x: os.x, y: os.y, course: os.heading, speed: os.speed };
      const v = onCollision(own, `X${n}`, `UNIDENTIFIED FAST CRAFT ${n}`, "patrol", (os.heading + 255) % 360, 26, 420, 60);
      get().command({ kind: "spawn", vessel: { ...v, aisOff: true } });
      set({ selectedId: v.id });
    },
  };
});

/** First step in (from, to] where the engine raised a training challenge that is still unanswered. */
function pendingChallenge(from: number, to: number): number | null {
  for (let s = from + 1; s <= to; s++) {
    const ch = engine.sim.history[s]?.nav.challenge;
    if (ch && ch.t === s) return s;
  }
  return null;
}

/** Real-time clock: advances engine.time while playing, publishes step changes, pauses on challenges. */
export function startClock() {
  let last = performance.now();
  let frames = 0;
  let fpsT = last;
  let raf = 0;
  const loop = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    frames++;
    if (now - fpsT > 1000) {
      useSim.setState({ fps: Math.round((frames * 1000) / (now - fpsT)) });
      frames = 0;
      fpsT = now;
    }
    const st = useSim.getState();
    if (st.playing) {
      const prevStep = Math.floor(engine.time);
      let t = Math.min(engine.time + dt * st.speed, engine.sim.duration);
      engine.sim.ensure(Math.ceil(t));
      const ch = pendingChallenge(prevStep, Math.floor(t));
      if (ch !== null) {
        t = ch;
        useSim.setState({ playing: false, challengeAt: ch });
      }
      engine.time = t;
      if (t >= engine.sim.duration) useSim.setState({ playing: false });
      if (Math.floor(t) !== st.step) useSim.setState({ step: Math.floor(t) });
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(raf);
}
