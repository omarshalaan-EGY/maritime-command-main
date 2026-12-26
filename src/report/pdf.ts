// Vector PDF report (jsPDF): scenario, outcomes, decision log, charts drawn from engine history, methodology.
import { jsPDF } from "jspdf";
import { RULES } from "@/engine/colreg";
import { VESSEL_SPECS } from "@/engine/math";
import type { Simulation } from "@/engine/simulation";
import { clock } from "@/ui/format";
import { positionLimitM } from "@/engine/sensors/config";
import { alertStats, logKinds, SERIES, type Analytics } from "./data";

const NAVY: [number, number, number] = [6, 17, 32];
const CYAN: [number, number, number] = [20, 160, 200];
const INK: [number, number, number] = [25, 35, 48];
const GREY: [number, number, number] = [110, 125, 140];
const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
// darker variants for print legibility on white
const PRINT = SERIES.map((c) => hex(c).map((v) => Math.round(v * 0.78)) as [number, number, number]);

type Series = { name: string; color: [number, number, number]; pts: [number, number][]; dash?: boolean };

function chart(doc: jsPDF, x: number, y: number, w: number, h: number, title: string, unit: string, series: Series[], ref?: number) {
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text(title, x, y - 2);
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...GREY).text(unit, x + w, y - 2, { align: "right" });
  const all = series.flatMap((s) => s.pts).filter((p) => Number.isFinite(p[1]));
  if (!all.length) return;
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]).concat(ref !== undefined ? [ref] : []);
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1);
  const y0 = Math.min(0, ...ys);
  let y1 = Math.max(...ys);
  if (y1 - y0 < 1e-6) y1 = y0 + 1;
  y1 += (y1 - y0) * 0.08;
  const X = (v: number) => x + ((v - x0) / (x1 - x0)) * w;
  const Y = (v: number) => y + h - ((v - y0) / (y1 - y0)) * h;
  doc.setDrawColor(225, 230, 236).setLineWidth(0.15);
  for (let i = 0; i <= 4; i++) {
    const gy = y + (h * i) / 4;
    doc.line(x, gy, x + w, gy);
    doc.setFontSize(6).setTextColor(...GREY).text((y1 - ((y1 - y0) * i) / 4).toFixed(1), x - 1.5, gy + 1, { align: "right" });
  }
  for (let i = 0; i <= 5; i++) {
    const gx = x + (w * i) / 5;
    doc.text(`${Math.round(x0 + ((x1 - x0) * i) / 5)}m`, gx, y + h + 3.5, { align: "center" });
  }
  doc.setDrawColor(150, 160, 170).setLineWidth(0.25).rect(x, y, w, h);
  if (ref !== undefined) {
    doc.setDrawColor(220, 50, 70).setLineDashPattern([1.2, 1], 0).line(x, Y(ref), x + w, Y(ref)).setLineDashPattern([], 0);
  }
  for (const s of series) {
    doc.setDrawColor(...s.color).setLineWidth(0.45);
    if (s.dash) doc.setLineDashPattern([1.5, 1], 0);
    let prev: [number, number] | null = null;
    for (const p of s.pts) {
      if (Number.isFinite(p[1])) {
        if (prev) doc.line(X(prev[0]), Y(prev[1]), X(p[0]), Y(p[1]));
        prev = p;
      } else prev = null;
    }
    doc.setLineDashPattern([], 0);
  }
  let lx = x;
  doc.setFontSize(6.5);
  for (const s of series) {
    doc.setDrawColor(...s.color).setLineWidth(0.6).line(lx, y + h + 7, lx + 4, y + h + 7);
    doc.setTextColor(...INK).text(s.name, lx + 5, y + h + 8);
    lx += 7 + doc.getTextWidth(s.name) + 3;
  }
}

function section(doc: jsPDF, title: string, y: number) {
  doc.setFillColor(...CYAN).rect(14, y - 3.2, 1.2, 4.2, "F");
  doc.setFont("helvetica", "bold").setFontSize(10.5).setTextColor(...NAVY).text(title.toUpperCase(), 17.5, y);
  return y + 6;
}

function table(doc: jsPDF, y: number, cols: { h: string; w: number }[], rows: string[][], colorFor?: (r: number, c: number) => [number, number, number] | null) {
  let x = 14;
  doc.setFillColor(236, 242, 248).rect(14, y - 3.5, 182, 5.5, "F");
  doc.setFont("helvetica", "bold").setFontSize(7.5).setTextColor(...INK);
  for (const c of cols) {
    doc.text(c.h, x + 1.5, y);
    x += c.w;
  }
  y += 5.5;
  doc.setFont("helvetica", "normal");
  rows.forEach((r, ri) => {
    x = 14;
    r.forEach((cell, ci) => {
      const col = colorFor?.(ri, ci);
      doc.setTextColor(...(col ?? INK));
      doc.text(doc.splitTextToSize(cell, cols[ci].w - 2)[0] ?? "", x + 1.5, y);
      x += cols[ci].w;
    });
    doc.setDrawColor(230, 234, 238).setLineWidth(0.15).line(14, y + 1.8, 196, y + 1.8);
    y += 5.2;
  });
  return y + 2;
}

function header(doc: jsPDF, sim: Simulation, page: number) {
  doc.setFillColor(...NAVY).rect(0, 0, 210, 22, "F");
  doc.setFillColor(...CYAN).rect(0, 22, 210, 0.8, "F");
  doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(255, 255, 255).text("MARITIME COMMAND", 14, 10);
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(170, 205, 230).text("Navigation & Collision Avoidance Simulation Report", 14, 15.5);
  doc.setFontSize(7.5).text(sim.scenario.name, 196, 10, { align: "right" });
  doc.text(`Page ${page}`, 196, 15.5, { align: "right" });
}

export async function exportReport(sim: Simulation, a: Analytics, save = true) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const m = a.metrics;
  header(doc, sim, 1);
  let y = 32;
  doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GREY);
  doc.text(`Generated ${new Date().toISOString().replace("T", " ").slice(0, 16)} UTC · Simulated interval T+00:00:00 to ${clock(a.end)} of ${clock(sim.duration)} · fixed step 1 s · seed ${sim.params.seed}`, 14, y);
  y += 8;
  y = section(doc, "Scenario", y);
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...INK);
  const desc = doc.splitTextToSize(sim.scenario.description, 182);
  doc.text(desc, 14, y);
  y += desc.length * 4 + 2;
  const env = sim.env;
  const p = sim.params;
  doc.setFontSize(8).setTextColor(...GREY);
  doc.text(
    `Environment: ${env.timeOfDay}, sea state ${env.seaState}, visibility ${env.visibilityNm.toFixed(1)} NM   ·   Safe CPA ${p.safeDcpaNm} NM, TCPA horizon ${p.tcpaLimitMin} min, sensors ${sim.sensors.preset} (×${sim.sensors.intensity.toFixed(2)}, ${sim.sensors.targetTracking} tracking, ${sim.sensors.ownPositioning} positioning), ARPA acquisition ${p.acquisitionS} s, OS ROT ${p.rotDegPerS}°/s, control ${p.control}`,
    14,
    y,
    { maxWidth: 182 },
  );
  y += 10;
  y = table(
    doc,
    y,
    [
      { h: "Vessel", w: 46 },
      { h: "Type", w: 34 },
      { h: "Start E/N (NM)", w: 34 },
      { h: "Course", w: 22 },
      { h: "Speed", w: 22 },
      { h: "LOA", w: 24 },
    ],
    sim.scenario.vessels.map((v, i) => [i === 0 ? `${v.name} (own)` : v.name, VESSEL_SPECS[v.type].label, `${(v.x / 1852).toFixed(2)} / ${(v.y / 1852).toFixed(2)}`, `${Math.round(v.course)}°`, `${v.speed.toFixed(1)} kn`, `${VESSEL_SPECS[v.type].length} m`]),
  );

  y = section(doc, "Outcome", y + 2);
  const vc: [number, number, number] = m.collisions ? [220, 50, 70] : m.verdict.startsWith("SAFE") ? [30, 150, 90] : [220, 120, 40];
  doc.setFillColor(...vc).roundedRect(14, y - 4, 70, 9, 1.5, 1.5, "F");
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(255, 255, 255).text(m.verdict, 49, y + 1.8, { align: "center" });
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...INK);
  doc.text(`Min actual CPA ${m.minOverall.toFixed(2)} NM   ·   Manoeuvres ${a.maneuvers.length}   ·   Max cross-track ${m.maxXteNm.toFixed(2)} NM   ·   Delay ${m.delayMin.toFixed(1)} min`, 88, y + 1.8);
  y += 12;
  y = table(
    doc,
    y,
    [
      { h: "Target", w: 38 },
      { h: "Classification", w: 46 },
      { h: "Rule", w: 22 },
      { h: "Own role", w: 20 },
      { h: "Min pred. DCPA", w: 22 },
      { h: "Actual CPA", w: 18 },
      { h: "At", w: 16 },
    ],
    a.outcomes.map((o) => [o.name, RULES[o.encounter].title, o.rule, o.role, o.minPredictedDcpaNm === null ? "—" : `${o.minPredictedDcpaNm.toFixed(2)} NM`, `${o.minRangeNm.toFixed(2)} NM${o.collided ? " (COLLISION)" : ""}`, clock(o.minRangeT)]),
    (r, c) => (c === 5 ? (a.outcomes[r].collided ? [220, 50, 70] : a.outcomes[r].minRangeNm >= m.safe * 0.95 ? [30, 150, 90] : [220, 120, 40]) : null),
  );

  y = section(doc, "Sensor performance vs ground truth", y + 2);
  {
    const st = alertStats(sim, a.end);
    const cfg = sim.sensors;
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...INK);
    doc.text(`Preset ${cfg.preset} · intensity ${(cfg.intensity * 100).toFixed(0)}% · position profile ${cfg.positionProfile} (max ${(positionLimitM(cfg) / 1852).toFixed(2)} NM) · target tracking ${cfg.targetTracking} · own positioning ${cfg.ownPositioning}`, 14, y, { maxWidth: 182 });
    y += 6;
    y = table(
      doc,
      y,
      [
        { h: "False-alert time", w: 30 },
        { h: "Missed-alert time", w: 30 },
        { h: "Clutter tracks", w: 26 },
        { h: "Tracks lost", w: 24 },
        { h: "Own pos err max / RMS", w: 40 },
        { h: "Heading err max", w: 32 },
      ],
      [[`${st.falseAlertS} s`, `${st.missedAlertS} s`, `${st.falseTracks}`, `${st.lostEvents}`, `${st.maxOwnErr.toFixed(0)} / ${st.rmsOwnErr.toFixed(0)} m`, `${st.maxHdg.toFixed(1)}°`]],
    );
  }

  y = section(doc, "Decision & manoeuvre log", y + 2);
  doc.setFontSize(7.5);
  for (const e of a.events.filter(logKinds)) {
    if (y > 282) {
      doc.addPage();
      header(doc, sim, doc.getNumberOfPages());
      y = 32;
    }
    doc.setFont("courier", "normal").setTextColor(...GREY).text(clock(e.t), 14, y);
    doc.setFont("helvetica", "bold").setTextColor(...INK).text(doc.splitTextToSize(e.title, 120)[0], 32, y);
    if (e.rule) doc.setFont("helvetica", "normal").setTextColor(...CYAN).text(e.rule, 196, y, { align: "right" });
    y += 3.6;
    if (e.detail && ["decision", "maneuver", "command", "classify"].includes(e.kind)) {
      const lines = doc.splitTextToSize(e.detail, 162).slice(0, 3);
      doc.setFont("helvetica", "normal").setTextColor(...GREY).text(lines, 32, y);
      y += lines.length * 3.2;
    }
    y += 1.2;
  }

  // Charts
  doc.addPage();
  header(doc, sim, doc.getNumberOfPages());
  y = section(doc, "Encounter analytics", 32) + 4;
  const ts = a.targets.map((t, i) => ({ ...t, color: PRINT[i % PRINT.length] }));
  const pick = (key: string): [number, number][] => a.samples.map((s) => [s.min, (s[key] as number | null) ?? NaN]);
  chart(doc, 24, y, 76, 46, "DCPA progression", "NM", ts.map((t) => ({ name: t.name, color: t.color, pts: pick(`${t.id}_dcpa`) })), m.safe);
  chart(doc, 120, y, 76, 46, "TCPA progression", "min", ts.map((t) => ({ name: t.name, color: t.color, pts: pick(`${t.id}_tcpa`) })));
  y += 64;
  chart(doc, 24, y, 76, 46, "Actual range to targets", "NM", ts.map((t) => ({ name: t.name, color: t.color, pts: pick(`${t.id}_range`) })), m.safe);
  chart(doc, 120, y, 76, 46, "Own ship heading", "deg", [{ name: "Heading", color: [20, 140, 180], pts: pick("osHdg") }]);
  y += 64;
  chart(doc, 24, y, 76, 40, "Own ship speed", "kn", [{ name: "Speed", color: [20, 140, 180], pts: pick("osSpd") }]);
  // trajectory (equal aspect)
  const all = a.traj.flatMap((t) => t.pts);
  const minX = Math.min(...all.map((p) => p[0])) - 0.3, maxX = Math.max(...all.map((p) => p[0])) + 0.3;
  const minY = Math.min(...all.map((p) => p[1])) - 0.3, maxY = Math.max(...all.map((p) => p[1])) + 0.3;
  const span = Math.max(maxX - minX, maxY - minY);
  const S = 64, ox = 126, oy = y - 2;
  const k = S / span;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text("Trajectories (north up, 1 NM grid)", ox, oy - 2);
  doc.setDrawColor(230, 234, 238).setLineWidth(0.15);
  for (let g = Math.ceil(cx - span / 2); g <= cx + span / 2; g++) doc.line(ox + S / 2 + (g - cx) * k, oy, ox + S / 2 + (g - cx) * k, oy + S);
  for (let g = Math.ceil(cy - span / 2); g <= cy + span / 2; g++) doc.line(ox, oy + S / 2 - (g - cy) * k, ox + S, oy + S / 2 - (g - cy) * k);
  doc.setDrawColor(150, 160, 170).setLineWidth(0.25).rect(ox, oy, S, S);
  let ti = 0;
  for (const t of a.traj) {
    const col: [number, number, number] = t.own ? [20, 140, 180] : PRINT[ti++ % PRINT.length];
    doc.setDrawColor(...col).setLineWidth(t.own ? 0.7 : 0.45);
    for (let i = 1; i < t.pts.length; i++) doc.line(ox + S / 2 + (t.pts[i - 1][0] - cx) * k, oy + S / 2 - (t.pts[i - 1][1] - cy) * k, ox + S / 2 + (t.pts[i][0] - cx) * k, oy + S / 2 - (t.pts[i][1] - cy) * k);
    const l = t.pts[t.pts.length - 1];
    doc.setFontSize(6).setTextColor(...col).text(t.name, ox + S / 2 + (l[0] - cx) * k + 1, oy + S / 2 - (l[1] - cy) * k - 1);
  }

  // Methodology
  doc.addPage();
  header(doc, sim, doc.getNumberOfPages());
  y = section(doc, "Methodology & limitations", 32);
  const notes = [
    "Simulation: deterministic fixed 1 s time step; every state is stored, so replay, scrubbing and this report are reproducible from the same seed and inputs.",
    "Collision risk (Rule 7): DCPA below the safe passing distance with TCPA inside the horizon; graded medium/high/critical by TCPA and range.",
    "Classification: overtaking when own ship is more than 22.5° abaft the target's beam and faster (Rule 13); head-on when each is within ±10° of the other's bow (Rule 14, doubt margin); crossing otherwise by the side the target is on (Rule 15); Rule 19 when the target is beyond visual range. Classification is held until past and clear.",
    "Decision: give-way vessel acts once tracks are established; stand-on vessel keeps course and speed until TCPA falls below the Rule 17(a)(ii) threshold. Manoeuvres are selected by a trial-manoeuvre forward simulation including own-ship rate of turn: the smallest alteration of ≥30° (Rule 8(b)) to the permitted side that keeps every tracked target beyond 1.15 × the safe CPA over 30 minutes, then speed reduction. Course is resumed only when threats are past and clear and the planned course is predicted safe.",
    "Sensors: ground truth, raw observations and filtered estimates are kept separate. GNSS errors combine white noise, Gauss–Markov bias, random walk, correlated multipath, decaying jumps, intermittent degradation and outages (hard-limited to the profile maximum, at most 3 NM). Radar detection uses an SNR model with range, radar horizon, sea/rain clutter and correlated target fading; persistent clutter echoes can form false tracks. Own ship is estimated with a constant-velocity Kalman filter fusing GNSS with gyro/log dead reckoning; targets are tracked ARPA-style in relative position, fusing radar plots and AIS reports. The collision-avoidance engine uses only the estimates; truth is used for this evaluation.",
    "Limitations: targets hold course and speed (they never take avoiding action); no traffic separation schemes, narrow channels, vessel categories of Rule 18, sound/light signals, shallow water, wind, current or hydrodynamic manoeuvring models; ship display magnification in the 3D view is visual only. The model is for training demonstration and must not be used for real navigation.",
  ];
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...INK);
  for (const n of notes) {
    const lines = doc.splitTextToSize(n, 178);
    doc.text("•", 15, y);
    doc.text(lines, 19, y);
    y += lines.length * 4 + 2.5;
  }
  if (save) doc.save(`maritime-command-report-${sim.scenario.id}-${clock(a.end).replace(/:/g, "")}.pdf`);
  return doc;
}
