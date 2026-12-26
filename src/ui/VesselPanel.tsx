"use client";
import { RULES } from "@/engine/colreg";
import { VESSEL_SPECS, norm360 } from "@/engine/math";
import type { ControlMode, NavMode, TrackStatus } from "@/engine/types";
import { engine, useSim } from "@/sim/store";
import { EVENT_COLOR } from "./ControlBar";
import { RISK_COLOR, RISK_LABEL, clock, deg3, latlon, mmss, nm } from "./format";
import { Chip, Panel, Seg, Stat } from "./kit";

const MODE_COLOR: Record<NavMode, string> = { transit: "#3fd18b", "stand-on": "#f5c542", avoiding: "#38e1ff", resuming: "#9fe8ff", manual: "#c792ff" };

export function OwnShipCard() {
  const step = useSim((s) => s.step);
  const command = useSim((s) => s.command);
  const setControl = useSim((s) => s.setControl);
  const select = useSim((s) => s.select);
  const selected = useSim((s) => s.selectedId);
  const snap = engine.sim.at(step);
  const os = snap.vessels[0];
  const nav = snap.nav;
  const est = snap.own;
  const pos = latlon(est.x, est.y); // bridge shows the estimated position, never ground truth
  const instructor = useSim((s) => s.layers.instructor);
  const helm = (dc: number, ds: number) => command({ kind: "helm", course: norm360(os.orderedHeading + dc), speed: Math.max(0, os.orderedSpeed + ds) });

  return (
    <Panel
      title="Own Ship"
      right={
        <Chip color={MODE_COLOR[nav.mode]}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: MODE_COLOR[nav.mode] }} />
          {nav.mode}
        </Chip>
      }
    >
      <div className="space-y-2.5 p-3">
        <button onClick={() => select(os.id)} className={`flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-left ${selected === os.id ? "border-sonar/60 bg-sonar/10" : "border-white/5 bg-black/20 hover:border-sonar/30"}`}>
          <div>
            <div className="text-[13px] font-semibold tracking-wide">{os.name}</div>
            <div className="text-[10.5px] text-mist">
              {VESSEL_SPECS[os.type].label} · {os.length} m × {os.beam} m
            </div>
          </div>
          <div className="mono text-right text-[10px] leading-4 text-mist">
            {pos.lat}
            <br />
            {pos.lon}
          </div>
        </button>
        <div className="grid grid-cols-4 gap-1.5">
          <Stat label={`HDG ${snap.obs.headingSource === "gyro" ? "GYRO" : "MAG"}`} value={deg3(est.heading)} color={snap.obs.headingSource === "gyro" ? "#38e1ff" : "#f5c542"} />
          <Stat label="SOG est" value={est.speed.toFixed(1)} unit="kn" />
          <Stat label="Ord HDG" value={deg3(os.orderedHeading)} />
          <Stat label="Ord SPD" value={os.orderedSpeed.toFixed(1)} />
        </div>
        <div className="mono flex justify-between rounded-md border border-white/5 bg-black/20 px-2.5 py-1 text-[10px] text-mist">
          <span>
            pos ±{est.posSigma.toFixed(0)} m · {est.mode.toUpperCase()}
          </span>
          <span>LOG {snap.obs.log === null ? "FAIL" : `${snap.obs.log.toFixed(1)} kn`}</span>
          <span>ROT {snap.obs.rot === null ? "FAIL" : `${(snap.obs.rot * 60).toFixed(0)}°/min`}</span>
        </div>
        {instructor && (
          <div className="mono rounded-md border border-[#c792ff]/40 bg-[#c792ff]/10 px-2.5 py-1 text-[10px] text-[#d9b8ff]">
            TRUTH {deg3(os.heading)} · {os.speed.toFixed(1)} kn · Δpos {Math.hypot(est.x - os.x, est.y - os.y).toFixed(0)} m · Δhdg {snap.obs.headingErr.toFixed(2)}°
          </div>
        )}
        <div className="flex items-center justify-between">
          <div className="lbl">Control</div>
          <Seg<ControlMode>
            size="sm"
            value={nav.control}
            onChange={setControl}
            options={[
              { value: "autonomous", label: "AUTO", title: "Autonomous COLREG avoidance (engine executes recommended manoeuvres)" },
              { value: "manual", label: "MANUAL", title: "You steer; the engine advises" },
              { value: "challenge", label: "CHALLENGE", title: "Pause at each decision point for trainee action" },
            ]}
          />
        </div>
        <div className="rounded-md border border-white/5 bg-black/20 p-2">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="lbl">Helm (switches to manual)</span>
            <span className="mono text-[10px] text-mist">planned {deg3(nav.baseCourse)}</span>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {[-10, -1, 1, 10].map((d) => (
              <button key={d} className="btn h-6 !px-0 text-[10px]" onClick={() => helm(d, 0)} title={`${d > 0 ? "Starboard" : "Port"} ${Math.abs(d)}°`}>
                {d > 0 ? `S${d}°` : `P${-d}°`}
              </button>
            ))}
            <button className="btn h-6 !px-0 text-[10px]" onClick={() => helm(0, -1)} title="Reduce 1 kn">
              −1kn
            </button>
            <button className="btn h-6 !px-0 text-[10px]" onClick={() => helm(0, 1)} title="Increase 1 kn">
              +1kn
            </button>
          </div>
          {nav.control === "manual" && nav.recommendation && (
            <button className="btn btn-primary mt-1.5 h-7 w-full" onClick={() => command({ kind: "helm", course: nav.recommendation!.course, speed: nav.recommendation!.speed })}>
              Execute advice: {nav.recommendation.summary}
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}

export const TRACK_COLOR: Record<TrackStatus, string> = { tentative: "#8299b2", acquiring: "#9fe8ff", tracking: "#3fd18b", coasting: "#f5c542", lost: "#ff3b5c" };

export function TargetList() {
  const step = useSim((s) => s.step);
  const selected = useSim((s) => s.selectedId);
  const select = useSim((s) => s.select);
  const instructor = useSim((s) => s.layers.instructor);
  const snap = engine.sim.at(step);
  const types = Object.fromEntries(snap.vessels.map((v) => [v.id, v.type]));
  const lost = Object.entries(snap.tracks).filter(([, tr]) => tr.status === "lost");
  return (
    <Panel title={`Tracks · ${snap.assessments.length}${lost.length ? ` · ${lost.length} lost` : ""}`} right={<span className="lbl">ARPA · {engine.sim.sensors.targetTracking}</span>} className="max-h-[38%] min-h-0 shrink" bodyClass="overflow-y-auto scroll-thin">
      <div className="space-y-1.5 p-2">
        {snap.assessments.map((a) => {
          const c = RISK_COLOR[a.risk];
          const type = a.vesselId ? VESSEL_SPECS[types[a.vesselId]].label : "Unidentified radar target";
          return (
            <button
              key={a.id}
              onClick={() => select(a.id)}
              className={`relative w-full overflow-hidden rounded-md border py-2 pr-2.5 pl-3.5 text-left transition-colors ${selected === a.id ? "border-sonar/60 bg-sonar/10" : "border-white/5 bg-black/20 hover:border-sonar/30"}`}
            >
              <span className="absolute inset-y-0 left-0 w-1" style={{ background: c, boxShadow: a.risk !== "none" ? `0 0 10px ${c}` : undefined }} />
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-semibold tracking-wide">
                    {engine.sim.name(a.id)}
                    {instructor && !a.vesselId && <span className="ml-1.5 text-[9px] text-[#d9b8ff]">FALSE ECHO</span>}
                  </div>
                  <div className="truncate text-[10px] text-mist">
                    {a.id} · {type} · {deg3(a.course)} / {a.speed.toFixed(1)} kn
                  </div>
                </div>
                <div className="flex flex-col items-end gap-0.5">
                  <Chip color={c}>{a.acquired ? RISK_LABEL[a.risk] : "ACQ"}</Chip>
                  <span className="text-[8.5px] tracking-wider uppercase" style={{ color: TRACK_COLOR[a.trackStatus] }}>
                    {a.trackStatus} · {Math.round(a.confidence * 100)}%
                  </span>
                </div>
              </div>
              <div className="mono mt-1.5 grid grid-cols-4 gap-1 text-[10.5px]">
                <span>
                  <span className="text-mist">RNG </span>
                  {nm(a.range, 1)}
                </span>
                <span>
                  <span className="text-mist">BRG </span>
                  {deg3(a.trueBearing)}
                </span>
                <span>
                  <span className="text-mist">CPA </span>
                  {a.acquired ? nm(a.dcpa) : "—"}
                </span>
                <span>
                  <span className="text-mist">T </span>
                  {a.acquired ? (a.tcpa > 0 ? mmss(a.tcpa) : "past") : "—"}
                </span>
              </div>
              {a.encounter !== "none" && a.risk !== "none" && (
                <div className="mt-1 truncate text-[10px] text-sonar/90">
                  {RULES[a.encounter].title} · {a.rule} · {a.role.toUpperCase()}
                </div>
              )}
            </button>
          );
        })}
        {lost.map(([id, tr]) => (
          <div key={id} className="rounded-md border border-danger/40 bg-danger/10 px-3 py-1.5 text-[10.5px]">
            <b className="text-danger">LOST</b> {engine.sim.name(id)} <span className="mono text-mist">· last seen {clock(tr.lastSeen)}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export function NavLog({ className = "" }: { className?: string }) {
  const step = useSim((s) => s.step);
  const seek = useSim((s) => s.seek);
  useSim((s) => s.revision);
  const events = engine.sim.events.filter((e) => e.t <= step && e.kind !== "cpa").slice(-60).reverse();
  return (
    <Panel title="Navigation Log" className={`min-h-[140px] flex-1 ${className}`} bodyClass="overflow-y-auto scroll-thin flex-1">
      <ol className="space-y-1 p-2">
        {events.map((e, i) => (
          <li key={`${e.t}-${i}`}>
            <button onClick={() => seek(e.t)} className="w-full rounded px-1.5 py-1 text-left hover:bg-white/5">
              <div className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: EVENT_COLOR[e.kind] }} />
                <span className="mono shrink-0 text-[10px] text-mist">{clock(e.t)}</span>
                <span className="text-[11px] leading-4 text-foam">{e.title}</span>
              </div>
              {e.detail && <div className="mt-0.5 line-clamp-2 pl-[70px] text-[10px] leading-[14px] text-mist">{e.detail}</div>}
            </button>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

export function VesselPanel() {
  return (
    <>
      <OwnShipCard />
      <TargetList />
      <NavLog />
    </>
  );
}
