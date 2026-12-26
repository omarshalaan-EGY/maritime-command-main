import { describe, expect, it } from "vitest";
import { NM } from "@/engine/math";
import { PRESETS } from "@/engine/scenarios";
import { Simulation } from "@/engine/simulation";
import { engine, useSim } from "@/sim/store";
import { BEATS, DEMO_END, gotoBeat, startDemo } from "./Demo";

describe("presenter features (engine)", () => {
  it("Dover Strait transit is collision-free with autonomous control", () => {
    const sim = new Simulation(PRESETS.strait());
    sim.ensure(sim.duration);
    const last = sim.history[sim.duration];
    expect(last.collided).toEqual([]);
    expect(Math.min(...Object.values(last.minRange).map((m) => m.range)) / NM).toBeGreaterThan(0.9);
  });

  it("spawned dark contact: deterministic, no AIS, radar-tracked", () => {
    const run = () => {
      const sc = PRESETS.crossing();
      const sim = new Simulation(sc);
      sim.ensure(200);
      sim.command({ t: 200, kind: "spawn", vessel: { id: "X1", name: "DARK", type: "patrol", x: 3000, y: 6000, course: 250, speed: 26, aisOff: true } });
      sim.ensure(600);
      return sim;
    };
    const a = run();
    const b = run();
    expect(a.history[600]).toEqual(b.history[600]);
    expect(a.history[199].vessels.some((v) => v.id === "X1")).toBe(false);
    expect(a.history[200].vessels.some((v) => v.id === "X1")).toBe(true);
    expect(a.history.some((s) => s.obs.ais.some((r) => r.id === "X1"))).toBe(false);
    expect(a.history[400].tracks.X1?.status).toBe("tracking");
  });

  it("forced radar and gyro failures", () => {
    const sim = new Simulation(PRESETS.crossing());
    sim.ensure(300);
    const cfg = structuredClone(sim.sensors);
    cfg.failures.radar = true;
    cfg.failures.gyro = true;
    sim.updateSensors(300, cfg);
    sim.ensure(420);
    expect(sim.history[360].obs.radarUp).toBe(false);
    expect(sim.history[360].obs.plots).toHaveLength(0);
    expect(sim.history[360].obs.headingSource).toBe("magnetic");
    expect(sim.history[310].tracks.T1.status).toBe("tracking"); // AIS keeps the fused track alive
    expect(sim.events.some((e) => e.title === "Radar failure")).toBe(true);
  });
});

describe("cinematic demo (headless, presenter path)", () => {
  it("runs every beat and ends collision-free with the dark contact avoided", () => {
    startDemo();
    for (let i = 0; i < BEATS.length; i++) gotoBeat(i);
    useSim.getState().seek(DEMO_END);
    const s = engine.sim.at(DEMO_END);
    expect(useSim.getState().demoBeat).toBe(BEATS.length - 1);
    expect(s.collided).toEqual([]);
    expect(s.vessels.some((v) => v.id === "X1")).toBe(true);
    expect(s.minRange.X1.range / NM).toBeGreaterThan(0.5);
    expect(engine.sim.events.some((e) => e.title.startsWith("New contact appears"))).toBe(true);
    console.log(`demo: min pass ${(Math.min(...Object.values(s.minRange).map((m) => m.range)) / NM).toFixed(2)} NM, dark contact ${(s.minRange.X1.range / NM).toFixed(2)} NM`);
  }, 60_000);
});
