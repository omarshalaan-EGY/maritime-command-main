"use client";
import { RULES } from "@/engine/colreg";
import { engine, useSim, type CameraMode } from "@/sim/store";
import { RANK } from "@/three/Vessels";
import { RISK_COLOR, deg3, mmss, nm } from "./format";
import { STATUS_COLOR } from "./SensorHealth";

const MODES: { id: CameraMode; label: string; key: string }[] = [
  { id: "tactical", label: "Tactical", key: "1" },
  { id: "follow", label: "Follow", key: "2" },
  { id: "bridge", label: "Bridge", key: "3" },
  { id: "free", label: "Free", key: "4" },
];

export function ViewportOverlay() {
  const step = useSim((s) => s.step);
  const mode = useSim((s) => s.cameraMode);
  const setCamera = useSim((s) => s.setCamera);
  const resetCamera = useSim((s) => s.resetCamera);
  const layers = useSim((s) => s.layers);
  const toggle = useSim((s) => s.toggleLayer);
  const env = useSim((s) => s.env);
  const select = useSim((s) => s.select);
  const presentation = useSim((s) => s.presentation);
  const snap = engine.sim.at(step);
  const alerts = snap.assessments.filter((a) => a.risk === "high" || a.risk === "critical").sort((a, b) => RANK[b.risk] - RANK[a.risk]);
  const collided = snap.collided;

  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3">
      <div className="flex items-start justify-between gap-3">
        <div className={`pointer-events-auto flex flex-col gap-2 ${presentation ? "invisible" : ""}`}>
          <div className="glass-light flex items-center gap-1 rounded-lg p-1">
            {MODES.map((m) => (
              <button key={m.id} className={`btn h-7 ${mode === m.id ? "btn-on" : ""}`} onClick={() => setCamera(m.id)} title={`${m.label} view (${m.key})`}>
                {m.label}
              </button>
            ))}
            <button className="btn h-7 !px-2" onClick={resetCamera} title="Reset camera">
              <svg width="14" height="14" viewBox="0 0 20 20">
                <path d="M10 4a6 6 0 1 1-5.6 3.9l1.5.6A4.4 4.4 0 1 0 10 5.6V8L6 4.8 10 1.6z" fill="currentColor" />
              </svg>
            </button>
          </div>
          <div className="glass-light flex items-center gap-1 rounded-lg p-1">
            {(
              [
                ["labels", "Labels"],
                ["trails", "Trails"],
                ["vectors", "Vectors · CPA"],
                ["domain", "Safety ring"],
                ["sensor", "Sensor picture"],
                ["instructor", "Instructor"],
              ] as const
            ).map(([k, l]) => (
              <button key={k} className={`btn h-6 text-[10px] ${layers[k] ? "btn-on" : ""}`} onClick={() => toggle(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col items-center gap-2">
          {collided.length > 0 && (
            <div className="alert-pulse rounded-md border border-danger bg-danger/20 px-4 py-2 text-[12px] font-bold tracking-[0.2em] text-danger">
              COLLISION — {collided.map((id) => engine.sim.name(id)).join(", ")}
            </div>
          )}
          {alerts.slice(0, 2).map((a) => (
            <button
              key={a.id}
              onClick={() => select(a.id)}
              className={`pointer-events-auto flex items-center gap-3 rounded-md border px-3 py-1.5 text-left backdrop-blur ${a.risk === "critical" ? "alert-pulse" : ""}`}
              style={{ borderColor: RISK_COLOR[a.risk], background: `${RISK_COLOR[a.risk]}22` }}
            >
              <svg width="18" height="18" viewBox="0 0 20 20" style={{ color: RISK_COLOR[a.risk] }}>
                <path d="M10 2l9 16H1z" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path d="M10 8v4.5M10 14.5v1" stroke="currentColor" strokeWidth="1.8" />
              </svg>
              <div className="leading-tight">
                <div className="text-[11px] font-bold tracking-[0.16em]" style={{ color: RISK_COLOR[a.risk] }}>
                  {a.risk === "critical" ? "CLOSE-QUARTERS SITUATION" : "COLLISION RISK"} — {engine.sim.name(a.id)}
                </div>
                <div className="mono text-[10.5px] text-foam/90">
                  CPA {nm(a.dcpa)} NM in {mmss(a.tcpa)} · {RULES[a.encounter].title} ({a.rule})
                </div>
              </div>
            </button>
          ))}
        </div>

        <div className="glass-light pointer-events-auto rounded-lg px-3 py-2 text-right">
          <div className="lbl">Own ship</div>
          <div className="mono text-[20px] leading-6 text-sonar">{deg3(snap.own.heading)}</div>
          <div className="mono text-[11px] text-foam">{snap.own.speed.toFixed(1)} kn · {snap.obs.headingSource === "gyro" ? "GYRO" : "MAG"}</div>
          <div className="mt-1 flex flex-wrap justify-end gap-1">
            {snap.diag
              .filter((d) => d.key === "gnss" || d.key === "radar" || d.key === "gyro" || d.key === "ais")
              .map((d) => (
                <span key={d.key} title={`${d.name}: ${d.status}${d.source !== "—" ? ` — ${d.source}` : ""}`} className="chip !h-4 !px-1 !text-[8.5px]" style={{ color: STATUS_COLOR[d.status] }}>
                  {d.key} {d.status === "NOMINAL" ? "OK" : d.status.slice(0, 4)}
                </span>
              ))}
          </div>
          <div className="mt-1 text-[10px] text-mist">
            {env.timeOfDay.toUpperCase()} · SS{env.seaState} · VIS {env.visibilityNm.toFixed(1)} NM
          </div>
        </div>
      </div>

      <div className={`flex items-end justify-between ${presentation ? "invisible" : ""}`}>
        <div className="glass-light rounded-md px-2.5 py-1.5 text-[10px] leading-4 text-mist">
          {mode === "bridge" ? (
            <span>Bridge view · drag to look around</span>
          ) : (
            <span>
              Drag to orbit · right-drag to pan · wheel to zoom
              <br />
              Display only: vessels magnified up to 4× at long range for legibility
            </span>
          )}
        </div>
        {mode === "bridge" && <HeadingTape heading={snap.own.heading} />}
        <div className="glass-light rounded-md px-2.5 py-1.5 text-[10px] text-mist">
          <span className="mr-3 inline-flex items-center gap-1">
            <i className="inline-block h-0.5 w-4 bg-sonar" /> own ship
          </span>
          <span className="mr-3 inline-flex items-center gap-1">
            <i className="inline-block h-0.5 w-4 bg-[#ffb347]" /> target track
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="inline-block h-0.5 w-4 bg-[#9fe8ff]" /> 6-min vector
          </span>
        </div>
      </div>
    </div>
  );
}

function HeadingTape({ heading }: { heading: number }) {
  const ticks = [];
  for (let d = Math.floor(heading / 5) * 5 - 40; d <= heading + 40; d += 5) {
    const x = (d - heading) * 4;
    const n = ((d % 360) + 360) % 360;
    ticks.push(
      <g key={d} transform={`translate(${160 + x},0)`}>
        <line y1={n % 10 === 0 ? 14 : 18} y2={24} stroke="#8fb0cc" />
        {n % 10 === 0 && (
          <text y={11} textAnchor="middle" fontSize="9" fill="#cfe3f5" fontFamily="var(--font-mono)">
            {String(n).padStart(3, "0")}
          </text>
        )}
      </g>,
    );
  }
  return (
    <svg width="320" height="28" className="glass-light rounded-md">
      {ticks}
      <path d="M160 24l-5-6h10z" fill="#38e1ff" />
    </svg>
  );
}
