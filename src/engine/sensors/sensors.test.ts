import { describe, expect, it } from "vitest";
import { KN, NM, norm180 } from "../math";
import { PRESETS, SENSOR_EXERCISES } from "../scenarios";
import { Simulation } from "../simulation";
import type { Scenario, SensorConfig } from "../types";
import { CHANNELS, MAX_POSITION_ERROR_M, POSITION_PROFILES, SENSOR_PRESETS, normalizeConfig, positionLimitM } from "./config";

const runWith = (sc: Scenario, f: (c: SensorConfig) => void = () => {}, control: "autonomous" | "manual" = "manual", seed?: number) => {
  const s = structuredClone(sc);
  f(s.sensors);
  s.params.control = control;
  if (seed !== undefined) s.params.seed = seed;
  const sim = new Simulation(s);
  sim.ensure(s.duration);
  return sim;
};
const preset = (id: keyof typeof SENSOR_PRESETS) => (c: SensorConfig) => Object.assign(c, SENSOR_PRESETS[id].config());
const rms = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / Math.max(1, a.length));

describe("units & limits", () => {
  it("converts units correctly", () => {
    expect(NM).toBe(1852);
    expect(KN).toBeCloseTo(0.514444, 5);
    expect(MAX_POSITION_ERROR_M).toBe(5556);
    expect(POSITION_PROFILES).toEqual({ normal: 0.05, moderate: 0.25, high: 0.5, severe: 1, extreme: 3 });
    const c = SENSOR_PRESETS.normal.config();
    expect(positionLimitM({ ...c, positionProfile: "extreme" })).toBe(5556);
    expect(positionLimitM({ ...c, positionProfile: "custom", positionMaxNm: 9 })).toBe(5556);
    expect(normalizeConfig({ ...c, positionMaxNm: 7 }).positionMaxNm).toBe(3);
  });

  it("position error never exceeds the profile limit nor 3 NM", () => {
    for (const seed of [1, 2, 3]) {
      for (const profile of ["moderate", "extreme", "custom"] as const) {
        const sim = runWith(
          PRESETS.multi(),
          (c) => {
            Object.assign(c, SENSOR_PRESETS.severe.config());
            c.positionProfile = profile;
            c.positionMaxNm = 4; // clamped to 3
            c.intensity = 2;
            c.channels.spoofing = { on: true, level: 1 };
          },
          "manual",
          seed,
        );
        const lim = positionLimitM(sim.sensors);
        for (const s of sim.history) {
          expect(Math.hypot(s.obs.gnssErr.x, s.obs.gnssErr.y)).toBeLessThanOrEqual(lim + 1e-6);
          for (const a of s.obs.ais) {
            const v = s.vessels.find((x) => x.id === a.id)!;
            expect(Math.hypot(a.x - v.x, a.y - v.y)).toBeLessThanOrEqual(lim + 1e-6);
          }
        }
        expect(lim).toBeLessThanOrEqual(3 * NM);
      }
    }
  }, 60_000);
});

describe("presets", () => {
  it("every preset is a valid, bounded configuration", () => {
    for (const [id, p] of Object.entries(SENSOR_PRESETS)) {
      const c = p.config();
      expect(c.preset).toBe(id);
      expect(normalizeConfig(c)).toEqual(c);
      for (const { key } of CHANNELS) {
        expect(c.channels[key].level).toBeGreaterThanOrEqual(0);
        expect(c.channels[key].level).toBeLessThanOrEqual(1);
      }
    }
    expect(Object.values(SENSOR_PRESETS.clear.config().channels).every((ch) => !ch.on)).toBe(true);
    expect(SENSOR_PRESETS["heavy-weather"].env?.seaState).toBe(6);
  });

  it("clear conditions give estimates equal to ground truth", () => {
    const sim = runWith(PRESETS.crossing(), preset("clear"));
    for (const s of sim.history.slice(0, 600)) {
      expect(Math.hypot(s.obs.gnssErr.x, s.obs.gnssErr.y)).toBe(0);
      expect(s.obs.headingErr).toBe(0);
      expect(Math.hypot(s.own.x - s.vessels[0].x, s.own.y - s.vessels[0].y)).toBeLessThan(0.5);
    }
  });
});

describe("noise processes", () => {
  it("is deterministic for a seed and differs across seeds", () => {
    const a = runWith(PRESETS.multi(), preset("severe"), "manual", 11);
    const b = runWith(PRESETS.multi(), preset("severe"), "manual", 11);
    const c = runWith(PRESETS.multi(), preset("severe"), "manual", 12);
    expect(b.history[900].obs).toEqual(a.history[900].obs);
    expect(b.history[900].sensors).toEqual(a.history[900].sensors);
    expect(c.history[900].obs.gnssErr).not.toEqual(a.history[900].obs.gnssErr);
  });

  it("timeline scrubbing reproduces degraded sensor states exactly", () => {
    const sim = runWith(PRESETS.baseline(), preset("multi-failure"), "autonomous");
    const before = structuredClone(sim.history[1200]);
    sim.updateParams(500, {}, {});
    sim.ensure(1200);
    expect(sim.history[1200]).toEqual(before);
  });

  it("GNSS outage: fix lost, dead-reckoning error grows, then recovery and reacquisition", () => {
    const sc = PRESETS.baseline();
    Object.assign(sc.sensors, SENSOR_PRESETS["gnss-outage"].config());
    sc.params.control = "manual";
    const sim = new Simulation(sc);
    sim.ensure(600);
    const during = sim.history.slice(10, 600);
    expect(during.every((s) => s.obs.gnss === null)).toBe(true);
    expect(during.every((s) => s.diag.find((d) => d.key === "gnss")!.status === "LOST")).toBe(true);
    expect(sim.history[590].own.posSigma).toBeGreaterThan(sim.history[20].own.posSigma);
    const cfg = structuredClone(sim.sensors);
    cfg.channels.jamming.on = false;
    sim.updateSensors(600, cfg);
    sim.ensure(1200);
    const after = sim.history.slice(900, 1200);
    expect(after.some((s) => s.obs.gnss !== null)).toBe(true);
    expect(sim.events.some((e) => e.title === "GNSS fix restored")).toBe(true);
    // once fixes return, the estimate follows GNSS again (which itself carries the profile's error)
    const last = sim.history[1200];
    expect(last.obs.gnss).not.toBeNull();
    expect(Math.hypot(last.own.x - last.obs.gnss!.x, last.own.y - last.obs.gnss!.y)).toBeLessThan(150);
  });
});

describe("sensor models", () => {
  it("gyro drift accumulates and steers the real ship off the ordered course", () => {
    const drift = runWith(PRESETS.crossing(), (c) => {
      Object.assign(c, SENSOR_PRESETS.clear.config());
      c.channels.gyroDrift = { on: true, level: 1 };
    });
    const clean = runWith(PRESETS.crossing(), preset("clear"));
    const e = drift.history[1800].obs.headingErr;
    expect(Math.abs(e)).toBeGreaterThan(2.5); // ≈ 8°/h × 0.5 h ± bias
    expect(Math.abs(clean.history[1800].obs.headingErr)).toBe(0);
    // autopilot holds measured heading = ordered, so true heading = ordered − error
    expect(norm180(drift.history[1800].vessels[0].heading - 0)).toBeCloseTo(-e, 0);
  });

  it("radar misses detections and loses tracks in heavy clutter", () => {
    const sim = runWith(SENSOR_EXERCISES["radar-clutter"].build());
    const missed = sim.history.filter((s) => !s.obs.plots.some((p) => p.src === "T1")).length;
    expect(missed).toBeGreaterThan(50);
    expect(sim.history.some((s) => s.tracks.T1?.status === "coasting" || s.tracks.T1?.status === "lost")).toBe(true);
    expect(Math.min(...sim.history.map((s) => s.obs.pd.T1 ?? 1))).toBeLessThan(0.9);
  });

  it("generates false targets only when enabled", () => {
    const on = runWith(SENSOR_EXERCISES["false-target"].build());
    const off = runWith(SENSOR_EXERCISES["false-target"].build(), (c) => (c.channels.falseTargets.on = false));
    const falseTracks = (sim: Simulation) => new Set(sim.history.flatMap((s) => Object.values(s.tracks).filter((t) => t.vesselId === null && t.status !== "tentative").map((t) => t)).map((t) => t.firstSeen));
    expect(falseTracks(on).size).toBeGreaterThan(0);
    expect(falseTracks(off).size).toBe(0);
    expect(on.history.some((s) => s.assessments.some((a) => a.vesselId === null))).toBe(true);
  });
});

describe("fusion & ground-truth separation", () => {
  it("fused own position beats raw GNSS; dead reckoning drifts without GNSS", () => {
    const sim = runWith(PRESETS.baseline(), preset("moderate"));
    const raw = sim.history.filter((s) => s.obs.gnss).map((s) => Math.hypot(s.obs.gnssErr.x, s.obs.gnssErr.y));
    const fused = sim.history.map((s) => Math.hypot(s.own.x - s.vessels[0].x, s.own.y - s.vessels[0].y));
    expect(rms(fused)).toBeLessThan(rms(raw));
    const dr = runWith(PRESETS.baseline(), (c) => (Object.assign(c, SENSOR_PRESETS.moderate.config()), (c.ownPositioning = "dr")));
    const drErr = (t: number) => Math.hypot(dr.history[t].own.x - dr.history[t].vessels[0].x, dr.history[t].own.y - dr.history[t].vessels[0].y);
    expect(drErr(1500)).toBeGreaterThan(drErr(60));
  });

  it("sensor configuration never changes ground truth (manual control)", () => {
    const a = runWith(PRESETS.multi(), preset("clear"));
    // targets' truth must be identical; own-ship truth may differ only because the autopilot steers by the measured heading
    const b = runWith(PRESETS.multi(), preset("radar-degradation"));
    for (const t of [300, 900, 1500]) {
      expect(b.history[t].vessels.slice(1)).toEqual(a.history[t].vessels.slice(1));
      const est = b.history[t].assessments.find((x) => x.id === "T1");
      if (est) expect(Math.abs(est.range - b.history[t].trueRange.T1)).toBeGreaterThan(0);
    }
  });

  it("collision prediction: radar tracking resists own-GNSS error, AIS-only inherits it", () => {
    const at = 400;
    const err = (sim: Simulation) => {
      const s = sim.history[at];
      const a = s.assessments.find((x) => x.id === "T1")!;
      return Math.abs(a.dcpa - s.truth.T1.dcpa);
    };
    const clear = runWith(PRESETS.crossing(), preset("clear"));
    const radar = runWith(PRESETS.crossing(), (c) => (Object.assign(c, SENSOR_PRESETS.clear.config()), (c.positionProfile = "extreme"), (c.channels.gnss = { on: true, level: 1 }), (c.targetTracking = "radar")));
    const ais = runWith(PRESETS.crossing(), (c) => (Object.assign(c, SENSOR_PRESETS.clear.config()), (c.positionProfile = "extreme"), (c.channels.gnss = { on: true, level: 1 }), (c.targetTracking = "ais")));
    console.log(`DCPA error at ${at}s — clear ${err(clear).toFixed(0)} m, radar ${err(radar).toFixed(0)} m, AIS-only ${err(ais).toFixed(0)} m`);
    expect(err(clear)).toBeLessThan(60);
    expect(err(radar)).toBeLessThan(300);
    expect(err(ais)).toBeGreaterThan(err(radar));
  });
});

describe("training exercises (autonomous)", () => {
  for (const [id, ex] of Object.entries(SENSOR_EXERCISES)) {
    it(`${id} runs and reports outcome against ground truth`, () => {
      const sim = runWith(ex.build(), () => {}, "autonomous");
      const last = sim.history[sim.history.length - 1];
      const minNm = Math.min(...Object.values(last.minRange).map((m) => m.range)) / NM;
      let falseAlerts = 0;
      let missed = 0;
      for (const s of sim.history) {
        falseAlerts += s.assessments.filter((a) => a.riskOfCollision && (!a.vesselId || !s.truth[a.vesselId]?.risk)).length;
        missed += Object.entries(s.truth).filter(([vid, tr]) => tr.risk && !s.assessments.some((a) => a.vesselId === vid && a.riskOfCollision)).length;
      }
      const kinds = sim.events.filter((e) => ["sensor", "warning", "acquire", "decision", "maneuver"].includes(e.kind)).map((e) => `${e.t}s ${e.title}`);
      console.log(`[${id}] min actual ${minNm.toFixed(2)} NM · false-alert steps ${falseAlerts} · missed-alert steps ${missed} · collisions ${last.collided.length}\n  ${kinds.slice(0, 14).join("\n  ")}`);
      expect(sim.history.length).toBe(sim.duration + 1);
    });
  }
});
