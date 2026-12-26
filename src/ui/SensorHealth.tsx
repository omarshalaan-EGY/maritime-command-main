"use client";
import { useMemo } from "react";
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { SensorStatus } from "@/engine/types";
import { sensorSeries, type SensorRow } from "@/report/data";
import { engine, useSim } from "@/sim/store";
import { clock, nm } from "./format";
import { Chip, Panel } from "./kit";

export const STATUS_COLOR: Record<SensorStatus, string> = { NOMINAL: "#3fd18b", DEGRADED: "#f5c542", UNRELIABLE: "#ff8a3d", LOST: "#ff3b5c" };

function Bar({ v, color }: { v: number; color: string }) {
  return (
    <div className="h-1 w-full rounded bg-white/10">
      <div className="h-1 rounded" style={{ width: `${Math.round(v * 100)}%`, background: color }} />
    </div>
  );
}

function Spark({ title, unit, data, lines }: { title: string; unit: string; data: SensorRow[]; lines: { key: keyof SensorRow; color: string; name: string }[] }) {
  return (
    <div className="rounded-md border border-white/5 bg-black/20 p-2">
      <div className="mb-1 flex justify-between">
        <span className="lbl">{title}</span>
        <span className="flex gap-2 text-[9px] text-mist">
          {lines.map((l) => (
            <span key={String(l.key)} style={{ color: l.color }}>
              {l.name}
            </span>
          ))}
          <span>{unit}</span>
        </span>
      </div>
      <div className="h-[74px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 2, right: 2, bottom: 0, left: -22 }}>
            <XAxis dataKey="min" type="number" domain={["dataMin", "dataMax"]} hide />
            <YAxis stroke="#5f7d99" fontSize={9} tickLine={false} width={44} />
            <Tooltip contentStyle={{ background: "#061120", border: "1px solid #17324f", fontSize: 10 }} labelFormatter={(v) => `T+ ${clock(Number(v) * 60)}`} formatter={(v) => (typeof v === "number" ? v.toFixed(2) : String(v))} />
            {lines.map((l) => (
              <Line key={String(l.key)} dataKey={l.key as string} name={l.name} stroke={l.color} dot={false} strokeWidth={1.5} isAnimationActive={false} connectNulls={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function SensorHealth() {
  const step = useSim((s) => s.step);
  const revision = useSim((s) => s.revision);
  const instructor = useSim((s) => s.layers.instructor);
  const toggle = useSim((s) => s.toggleLayer);
  const snap = engine.sim.at(step);
  const bucket = Math.floor(step / 5);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => sensorSeries(engine.sim, step - 600, step, 5), [bucket, revision]);
  const os = snap.vessels[0];
  const err = Math.hypot(snap.own.x - os.x, snap.own.y - os.y);

  return (
    <Panel title="Sensor Diagnostics" right={<button className={`btn h-6 text-[10px] ${instructor ? "btn-on" : ""}`} onClick={() => toggle("instructor")}>Instructor view</button>} className="min-h-0 flex-1" bodyClass="overflow-y-auto scroll-thin flex-1">
      <div className="space-y-2 p-2.5">
        <div className="grid grid-cols-3 gap-1.5 text-[10px]">
          <div className="rounded-md border border-white/5 bg-black/20 px-2 py-1.5">
            <div className="lbl">Own pos σ</div>
            <div className="mono text-[13px]">{snap.own.posSigma.toFixed(0)} m</div>
          </div>
          <div className="rounded-md border border-white/5 bg-black/20 px-2 py-1.5">
            <div className="lbl">Heading ref</div>
            <div className="mono text-[13px] uppercase">{snap.obs.headingSource}</div>
          </div>
          <div className="rounded-md border border-white/5 bg-black/20 px-2 py-1.5">
            <div className="lbl">Positioning</div>
            <div className="mono text-[13px] uppercase">{snap.own.mode}</div>
          </div>
        </div>
        {instructor && (
          <div className="rounded-md border border-[#c792ff]/40 bg-[#c792ff]/10 px-2.5 py-1.5 text-[10.5px] leading-4">
            <b className="text-[#d9b8ff]">Ground truth:</b> own-position estimate off by <b className="mono">{err.toFixed(0)} m ({nm(err, 3)} NM)</b>, heading in use off by <b className="mono">{snap.obs.headingErr.toFixed(2)}°</b>.
          </div>
        )}
        <div className="space-y-1.5">
          {snap.diag.map((d) => (
            <div key={d.key} className="rounded-md border border-white/5 bg-black/20 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold">{d.name}</span>
                <Chip color={STATUS_COLOR[d.status]}>{d.status}</Chip>
              </div>
              <div className="mono mt-1 grid grid-cols-3 gap-x-2 gap-y-0.5 text-[10px] text-mist">
                <span>
                  acc <span className="text-foam">{d.accuracy}</span>
                </span>
                <span>
                  noise <span className="text-foam">{d.noise}</span>
                </span>
                <span>
                  bias <span className="text-foam">{instructor ? d.bias : "—"}</span>
                </span>
                {instructor && (
                  <span className="col-span-3">
                    actual error <span className="text-[#d9b8ff]">{d.actualError}</span>
                  </span>
                )}
                <span className="col-span-3">last good obs {d.lastObs < 0 ? "never" : d.lastObs >= snap.t ? "now" : `${clock(snap.t - d.lastObs).slice(3)} ago`}</span>
              </div>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <div>
                  <div className="lbl !text-[8.5px]">signal quality</div>
                  <Bar v={d.quality} color={STATUS_COLOR[d.status]} />
                </div>
                <div>
                  <div className="lbl !text-[8.5px]">confidence</div>
                  <Bar v={d.confidence} color="#38e1ff" />
                </div>
              </div>
              {d.source !== "—" && <div className="mt-1 text-[9.5px] text-[#f5c542]/90">⚠ {d.source}</div>}
            </div>
          ))}
        </div>
        <div className="section-title pt-1">Live (last 10 min)</div>
        <Spark title="Position error" unit="m" data={rows} lines={[{ key: "ownErr", color: "#38e1ff", name: "estimate" }, { key: "gnssErr", color: "#ffb347", name: "raw GNSS" }]} />
        <Spark title="Heading error" unit="deg" data={rows} lines={[{ key: "gyroErr", color: "#38e1ff", name: "gyro" }, { key: "magErr", color: "#c792ff", name: "magnetic" }]} />
        <Spark title="Radar measurement error" unit="m / deg" data={rows} lines={[{ key: "rangeErr", color: "#ffb347", name: "range m" }, { key: "brgErr", color: "#5ee38f", name: "bearing °" }]} />
        <Spark title="GNSS drift (bias + random walk)" unit="m" data={rows} lines={[{ key: "gnssBias", color: "#ff6b8b", name: "drift" }]} />
        <Spark title="Sensor confidence" unit="0–1" data={rows} lines={[{ key: "conf", color: "#38e1ff", name: "mean track" }]} />
        <Spark title="Target tracking continuity" unit="tracks" data={rows} lines={[{ key: "live", color: "#3fd18b", name: "live" }, { key: "lost", color: "#ff3b5c", name: "lost" }, { key: "falseTracks", color: "#f5c542", name: "clutter" }]} />
        {!instructor && <p className="text-[9.5px] leading-[13px] text-mist">Error charts compare against ground truth for training analysis; the navigation engine never sees them. Enable Instructor view to also show truth on the bridge displays.</p>}
      </div>
    </Panel>
  );
}
