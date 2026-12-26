import { describe, expect, it } from "vitest";
import { classify } from "./colreg";
import { NM, cpa, norm180 } from "./math";
import { PRESETS, generateTargets } from "./scenarios";
import { Simulation } from "./simulation";

const run = (name: keyof typeof PRESETS, control: "autonomous" | "manual" | "challenge" = "autonomous") => {
  const sc = PRESETS[name]();
  sc.params.control = control;
  const sim = new Simulation(sc);
  sim.ensure(sc.duration);
  return sim;
};

const minActual = (sim: Simulation) => {
  const last = sim.history[sim.history.length - 1];
  return Math.min(...Object.values(last.minRange).map((m) => m.range)) / NM;
};

describe("kinematics", () => {
  it("CPA of a head-on pair is at the midpoint time", () => {
    const r = cpa(0, 2000, 0, -20);
    expect(r.tcpa).toBeCloseTo(100);
    expect(r.dcpa).toBeCloseTo(0);
  });
  it("classifies the four canonical geometries", () => {
    expect(classify(45, 300, 16, 12, true).encounter).toBe("crossing-give-way");
    expect(classify(315, 60, 16, 12, true).encounter).toBe("crossing-stand-on");
    expect(classify(2, 358, 16, 18, true).encounter).toBe("head-on");
    expect(classify(0, 180, 16, 7, true).encounter).toBe("overtaking");
    expect(classify(180, 0, 10, 18, true).encounter).toBe("being-overtaken");
    // Python bug: target fine on the bow but crossing (not from astern) must NOT be overtaking
    expect(classify(10, 280, 16, 7, true).encounter).toBe("crossing-give-way");
    expect(classify(45, 300, 16, 12, false).encounter).toBe("restricted-visibility");
  });
});

describe("scenarios (autonomous)", () => {
  for (const name of Object.keys(PRESETS) as (keyof typeof PRESETS)[]) {
    it(`${name}: passes clear, no collision, resumes planned course`, () => {
      const sim = run(name);
      const last = sim.history[sim.history.length - 1];
      const summary = sim.events.filter((e) => e.kind !== "cpa").map((e) => `${e.t}s ${e.title}`);
      console.log(`\n[${name}] min actual ${minActual(sim).toFixed(2)} NM\n  ${summary.join("\n  ")}`);
      expect(last.collided).toEqual([]);
      expect(minActual(sim)).toBeGreaterThan(0.75);
      expect(sim.events.some((e) => e.kind === "decision")).toBe(true);
      expect(last.nav.mode).toBe("transit");
      // autopilot holds the measured heading; true heading differs only by the (small) normal-ops gyro error
      expect(Math.abs(norm180(last.own.heading - last.nav.baseCourse))).toBeLessThan(1);
      expect(Math.abs(norm180(last.vessels[0].heading - last.nav.baseCourse))).toBeLessThan(2);
    });
  }

  it("classifies each preset correctly", () => {
    const cls = (n: keyof typeof PRESETS) => run(n).events.filter((e) => e.kind === "classify").map((e) => e.title);
    expect(cls("crossing")[0]).toMatch(/Crossing — give-way/);
    expect(cls("head-on")[0]).toMatch(/Head-on/);
    expect(cls("overtaking")[0]).toMatch(/Overtaking/);
    expect(cls("crossing-stand-on")[0]).toMatch(/stand-on/);
    expect(cls("restricted")[0]).toMatch(/Restricted visibility/);
    const so = run("crossing-stand-on");
    expect(so.events.some((e) => e.rule === "Rule 17(a)(i)")).toBe(true);
    expect(so.events.some((e) => e.rule === "Rule 17(a)(ii)")).toBe(true);
  });

  it("give-way alterations go to starboard", () => {
    for (const n of ["crossing", "head-on", "baseline"] as const) {
      const d = run(n).events.find((e) => e.kind === "decision");
      expect(d?.title).toMatch(/starboard/);
    }
  });

  it("manual mode with no helm input collides in a crossing (baseline risk is real)", () => {
    const sim = run("crossing", "manual");
    expect(minActual(sim)).toBeLessThan(0.2);
  });
});

describe("determinism & time control", () => {
  it("identical runs produce identical history", () => {
    const a = run("multi");
    const b = run("multi");
    expect(a.history[1500]).toEqual(b.history[1500]);
  });
  it("truncating and recomputing reproduces the same states", () => {
    const sim = run("baseline");
    const before = structuredClone(sim.history[1200]);
    sim.updateParams(400, {}, {});
    sim.ensure(1200);
    expect(sim.history[1200]).toEqual(before);
  });
  it("challenge mode pauses for a decision and grades it", () => {
    const sc = PRESETS.crossing();
    sc.params.control = "challenge";
    const sim = new Simulation(sc);
    sim.ensure(sc.duration);
    const step = sim.history.find((s) => s.nav.challenge)!;
    expect(step).toBeTruthy();
    expect(step.nav.challenge!.recommendation.category).toBe("starboard");
    const ch = Simulation.buildChoice(step.nav, step.vessels[0], "port", 30, 100);
    sim.command({ t: step.t, kind: "maneuver", course: ch.course, speed: ch.speed, category: "port", label: ch.label });
    const graded = sim.events.find((e) => e.kind === "command");
    expect(graded?.title).toMatch(/INCORRECT/);
  });
  it("generator produces collision-course targets", () => {
    const own = PRESETS.baseline().vessels[0];
    const ts = generateTargets(own, "mixed", 4, 7);
    expect(ts).toHaveLength(4);
  });
});
