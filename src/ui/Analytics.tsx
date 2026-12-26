"use client";
import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RULES } from "@/engine/colreg";
import { VESSEL_SPECS } from "@/engine/math";
import { alertStats, buildAnalytics, logKinds, sensorSeries, SERIES, type Analytics as A } from "@/report/data";
import { engine, useSim } from "@/sim/store";
import { EVENT_COLOR } from "./ControlBar";
import { RISK_COLOR, clock } from "./format";
import { Chip, Panel, Stat } from "./kit";

const axis = { stroke: "#5f7d99", fontSize: 10, tickLine: false };
const tip = { contentStyle: { background: "#061120", border: "1px solid #17324f", borderRadius: 6, fontSize: 11 }, labelStyle: { color: "#8299b2" } };

function Chart({ title, data, lines, unit, refY, height = 190 }: { title: string; data: object[]; lines: { key: string; name: string; color: string; dash?: string; yAxisId?: string }[]; unit: string; refY?: number; height?: number }) {
  return (
    <Panel title={title} right={<span className="lbl">{unit}</span>}>
      <div className="p-2" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 6, right: 10, bottom: 0, left: -14 }}>
            <CartesianGrid stroke="#12304a" strokeDasharray="2 4" />
            <XAxis dataKey="min" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v) => `${Math.round(v)}m`} {...axis} />
            <YAxis {...axis} yAxisId="a" />
            {lines.some((l) => l.yAxisId === "b") && <YAxis yAxisId="b" orientation="right" {...axis} />}
            <Tooltip {...tip} labelFormatter={(v) => `T+ ${clock(Number(v) * 60)}`} formatter={(v) => (typeof v === "number" ? v.toFixed(2) : String(v))} />
            <Legend wrapperStyle={{ fontSize: 10 }} iconType="plainline" />
            {refY !== undefined && <ReferenceLine yAxisId="a" y={refY} stroke="#ff3b5c" strokeDasharray="4 4" label={{ value: "safe CPA", fill: "#ff3b5c", fontSize: 9, position: "insideTopRight" }} />}
            {lines.map((l) => (
              <Line key={l.key} yAxisId={l.yAxisId ?? "a"} dataKey={l.key} name={l.name} stroke={l.color} strokeDasharray={l.dash} dot={false} strokeWidth={1.8} isAnimationActive={false} connectNulls={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Panel>
  );
}

function Trajectory({ a }: { a: A }) {
  const all = a.traj.flatMap((t) => t.pts);
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const pad = 0.4;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad, minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  const span = Math.max(maxX - minX, maxY - minY);
  const W = 400;
  const k = W / span;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const P = (x: number, y: number) => `${(W / 2 + (x - cx) * k).toFixed(1)},${(W / 2 - (y - cy) * k).toFixed(1)}`;
  const grid = [];
  for (let g = Math.ceil(cx - span / 2); g <= cx + span / 2; g++) grid.push(<line key={`x${g}`} x1={W / 2 + (g - cx) * k} x2={W / 2 + (g - cx) * k} y2={W} stroke="#12304a" />);
  for (let g = Math.ceil(cy - span / 2); g <= cy + span / 2; g++) grid.push(<line key={`y${g}`} y1={W / 2 - (g - cy) * k} y2={W / 2 - (g - cy) * k} x2={W} stroke="#12304a" />);
  let ti = 0;
  return (
    <Panel title="Vessel trajectory history" right={<span className="lbl">NM · grid 1 NM · north up</span>}>
      <svg viewBox={`0 0 ${W} ${W}`} className="block h-[360px] w-full p-2">
        <rect width={W} height={W} fill="#030a14" />
        {grid}
        {a.traj.map((t) => {
          const c = t.own ? "#38e1ff" : SERIES[ti++ % SERIES.length];
          const last = t.pts[t.pts.length - 1];
          return (
            <g key={t.id}>
              <polyline points={t.pts.map((p) => P(...p)).join(" ")} fill="none" stroke={c} strokeWidth={t.own ? 2.2 : 1.6} />
              <circle cx={P(...t.pts[0]).split(",")[0]} cy={P(...t.pts[0]).split(",")[1]} r="2.5" fill="none" stroke={c} />
              <circle cx={P(...last).split(",")[0]} cy={P(...last).split(",")[1]} r="3.5" fill={c} />
              <text x={Number(P(...last).split(",")[0]) + 6} y={Number(P(...last).split(",")[1]) - 4} fontSize="9" fill={c}>
                {t.name}
              </text>
            </g>
          );
        })}
      </svg>
    </Panel>
  );
}

function RiskTimeline({ a }: { a: A }) {
  const end = Math.max(a.end, 1);
  return (
    <Panel title="Collision risk timeline" right={<span className="lbl">per target</span>}>
      <div className="space-y-1.5 p-3">
        {a.targets.map((t) => (
          <div key={t.id} className="flex items-center gap-2">
            <div className="w-28 truncate text-[10.5px] text-mist">{t.name}</div>
            <div className="relative h-4 flex-1 overflow-hidden rounded-sm bg-black/30">
              {a.risk[t.id].map((r, i) => (
                <div key={i} className="absolute top-0 h-full" style={{ left: `${(r.t / end) * 100}%`, width: `${(5 / end) * 100 + 0.05}%`, background: r.risk === "none" ? "transparent" : RISK_COLOR[r.risk] }} />
              ))}
            </div>
          </div>
        ))}
        <div className="flex gap-3 pt-1 pl-30 text-[9.5px] text-mist">
          {(["low", "medium", "high", "critical"] as const).map((r) => (
            <span key={r} className="flex items-center gap-1">
              <i className="inline-block h-2 w-3 rounded-sm" style={{ background: RISK_COLOR[r] }} />
              {r}
            </span>
          ))}
        </div>
      </div>
    </Panel>
  );
}

export function Analytics() {
  const step = useSim((s) => s.step);
  const revision = useSim((s) => s.revision);
  const seek = useSim((s) => s.seek);
  const [busy, setBusy] = useState(false);
  const bucket = Math.floor(step / 10);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const a = useMemo(() => buildAnalytics(engine.sim, step), [bucket, revision]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sens = useMemo(() => ({ rows: sensorSeries(engine.sim, 0, step, 10), stats: alertStats(engine.sim, step) }), [bucket, revision]);
  const m = a.metrics;
  const verdictColor = m.collisions ? "#ff3b5c" : m.verdict.startsWith("SAFE") ? "#3fd18b" : "#ff8a3d";
  const tLines = a.targets.map((t, i) => ({ name: t.name, color: SERIES[i % SERIES.length], id: t.id }));

  const exportPdf = async () => {
    setBusy(true);
    try {
      const { exportReport } = await import("@/report/pdf");
      await exportReport(engine.sim, a);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass h-full overflow-y-auto rounded-lg scroll-thin">
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/5 bg-[#061120]/95 px-4 py-2.5 backdrop-blur">
        <div>
          <div className="section-title">Analytics &amp; Reporting</div>
          <div className="text-[11px] text-mist">
            {engine.sim.scenario.name} · data T+00:00:00 → {clock(a.end)} ({Math.round((a.end / engine.sim.duration) * 100)}% of scenario)
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn h-8" onClick={() => seek(engine.sim.duration)} disabled={step >= engine.sim.duration}>
            Run to end
          </button>
          <button className="btn btn-primary h-8 px-4" onClick={exportPdf} disabled={busy}>
            {busy ? "Generating…" : "Export PDF report"}
          </button>
        </div>
      </div>
      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-6">
          <div className="col-span-2 rounded-md border px-3 py-2" style={{ borderColor: `${verdictColor}66`, background: `${verdictColor}12` }}>
            <div className="lbl">Scenario outcome</div>
            <div className="text-[15px] font-bold tracking-wider" style={{ color: verdictColor }}>
              {m.verdict}
            </div>
          </div>
          <Stat label="Min actual CPA" value={Number.isFinite(m.minOverall) ? m.minOverall.toFixed(2) : "—"} unit="NM" color={verdictColor} />
          <Stat label="Manoeuvres" value={a.maneuvers.length} />
          <Stat label="Max cross-track" value={m.maxXteNm.toFixed(2)} unit="NM" />
          <Stat label="Passage delay" value={m.delayMin.toFixed(1)} unit="min" />
        </div>

        <Panel title="Sensor performance vs ground truth" right={<span className="lbl">{engine.sim.sensors.preset} · {engine.sim.sensors.targetTracking} tracking</span>}>
          <div className="grid grid-cols-3 gap-2 p-3 lg:grid-cols-6">
            <Stat label="False-alert time" value={sens.stats.falseAlertS} unit="s" color={sens.stats.falseAlertS ? "#f5c542" : "#3fd18b"} />
            <Stat label="Missed-alert time" value={sens.stats.missedAlertS} unit="s" color={sens.stats.missedAlertS > engine.sim.params.acquisitionS + 5 ? "#ff8a3d" : "#3fd18b"} />
            <Stat label="Clutter tracks" value={sens.stats.falseTracks} />
            <Stat label="Tracks lost" value={sens.stats.lostEvents} />
            <Stat label="Own pos err max/RMS" value={`${sens.stats.maxOwnErr.toFixed(0)}/${sens.stats.rmsOwnErr.toFixed(0)}`} unit="m" />
            <Stat label="Heading err max" value={sens.stats.maxHdg.toFixed(1)} unit="°" />
          </div>
          <div className="grid gap-3 px-3 pb-3 xl:grid-cols-2">
            <Chart title="Own position error" unit="m" height={170} data={sens.rows} lines={[{ key: "ownErr", name: "Filtered estimate", color: "#38e1ff" }, { key: "gnssErr", name: "Raw GNSS", color: "#ffb347" }]} />
            <Chart title="Heading & radar error" unit="deg" height={170} data={sens.rows} lines={[{ key: "hdgErr", name: "Heading in use", color: "#c792ff" }, { key: "brgErr", name: "Radar bearing", color: "#5ee38f" }]} />
          </div>
          <p className="px-3 pb-3 text-[10px] text-mist">Missed-alert time includes the ARPA acquisition period at the start ({engine.sim.params.acquisitionS} s per target), during which no risk can be evaluated.</p>
        </Panel>

        <Panel title="Encounter outcomes">
          <table className="w-full text-[11.5px]">
            <thead className="text-left text-mist">
              <tr className="border-b border-white/5">
                {["Target", "Type", "Classification", "Rule", "Own role", "Min predicted DCPA", "Actual CPA", "At"].map((h) => (
                  <th key={h} className="px-3 py-1.5 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="mono">
              {a.outcomes.map((o) => (
                <tr key={o.id} className="border-b border-white/5">
                  <td className="px-3 py-1.5 font-sans text-foam">{o.name}</td>
                  <td className="px-3 font-sans text-mist">{VESSEL_SPECS[o.type as keyof typeof VESSEL_SPECS].label}</td>
                  <td className="px-3 font-sans">{RULES[o.encounter].title}</td>
                  <td className="px-3">{o.rule}</td>
                  <td className="px-3">{o.role}</td>
                  <td className="px-3">{o.minPredictedDcpaNm === null ? "—" : `${o.minPredictedDcpaNm.toFixed(2)} NM`}</td>
                  <td className="px-3" style={{ color: o.collided ? "#ff3b5c" : o.minRangeNm >= m.safe * 0.95 ? "#3fd18b" : "#ff8a3d" }}>
                    {o.minRangeNm.toFixed(2)} NM{o.collided ? " ✕" : ""}
                  </td>
                  <td className="px-3 text-mist">{clock(o.minRangeT)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <div className="grid gap-3 xl:grid-cols-2">
          <Chart title="DCPA progression" unit="NM" refY={m.safe} data={a.samples} lines={tLines.map((t) => ({ key: `${t.id}_dcpa`, name: t.name, color: t.color }))} />
          <Chart title="TCPA progression" unit="min" data={a.samples} lines={tLines.map((t) => ({ key: `${t.id}_tcpa`, name: t.name, color: t.color }))} />
          <Chart title="Own ship heading & speed" unit="deg / kn" data={a.samples} lines={[{ key: "osHdg", name: "Heading (°)", color: "#38e1ff" }, { key: "osSpd", name: "Speed (kn)", color: "#e4eef8", dash: "4 3", yAxisId: "b" }]} />
          <Chart title="Actual range to targets" unit="NM" refY={m.safe} data={a.samples} lines={tLines.map((t) => ({ key: `${t.id}_range`, name: t.name, color: t.color }))} />
        </div>
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Trajectory a={a} />
          <div className="space-y-3">
            <RiskTimeline a={a} />
            <Panel title="Manoeuvre & decision history" bodyClass="max-h-[230px] overflow-y-auto scroll-thin">
              <ol className="space-y-1 p-2.5">
                {a.events.filter(logKinds).map((e, i) => (
                  <li key={i} className="flex items-start gap-2 text-[11px]">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: EVENT_COLOR[e.kind] }} />
                    <span className="mono shrink-0 text-mist">{clock(e.t)}</span>
                    <span className="text-foam">{e.title}</span>
                    {e.rule && <Chip color="#38e1ff">{e.rule}</Chip>}
                  </li>
                ))}
              </ol>
            </Panel>
          </div>
        </div>
      </div>
    </div>
  );
}
