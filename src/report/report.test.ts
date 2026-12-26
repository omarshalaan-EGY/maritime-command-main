import { describe, expect, it } from "vitest";
import { PRESETS } from "@/engine/scenarios";
import { Simulation } from "@/engine/simulation";
import { buildAnalytics } from "./data";
import { exportReport } from "./pdf";

describe("report", () => {
  it("builds analytics and a multi-page PDF from engine history", async () => {
    const sim = new Simulation(PRESETS.multi());
    sim.ensure(sim.duration);
    const a = buildAnalytics(sim, sim.duration);
    expect(a.metrics.verdict).toBe("SAFE PASSING ACHIEVED");
    expect(a.outcomes.map((o) => o.encounter)).toContain("crossing-give-way");
    const doc = await exportReport(sim, a, false);
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(3);
    expect(doc.output("arraybuffer").byteLength).toBeGreaterThan(10000);
  });
});
