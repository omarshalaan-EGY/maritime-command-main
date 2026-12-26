"use client";
import { engine, useSim, type View } from "@/sim/store";
import { startDemo } from "./Demo";
import { clock } from "./format";

const TABS: { id: View; label: string }[] = [
  { id: "command", label: "Command" },
  { id: "sensors", label: "Sensors" },
  { id: "training", label: "Training" },
  { id: "editor", label: "Scenario Editor" },
  { id: "analytics", label: "Analytics" },
];

export function Logo() {
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden>
      <circle cx="16" cy="16" r="14" stroke="#38e1ff" strokeOpacity=".5" />
      <circle cx="16" cy="16" r="9" stroke="#38e1ff" strokeOpacity=".25" />
      <path d="M16 3v4M16 25v4M3 16h4M25 16h4" stroke="#38e1ff" strokeOpacity=".7" />
      <path d="M16 8l3.2 8L16 24l-3.2-8z" fill="#38e1ff" />
      <path d="M16 8l3.2 8H12.8z" fill="#e4fbff" />
    </svg>
  );
}

export function TopBar() {
  const view = useSim((s) => s.view);
  const setView = useSim((s) => s.setView);
  const step = useSim((s) => s.step);
  const playing = useSim((s) => s.playing);
  const speed = useSim((s) => s.speed);
  const fps = useSim((s) => s.fps);
  const scenario = useSim((s) => s.scenario);
  const control = engine.sim.at(step).nav.control;
  const done = step >= engine.sim.duration;
  const status = done ? { t: "COMPLETE", c: "#8fa6bf" } : playing ? { t: "RUNNING", c: "#3fd18b" } : { t: step === 0 ? "STANDBY" : "PAUSED", c: "#f5c542" };

  return (
    <header className="flex items-center gap-4 border-b border-white/5 bg-gradient-to-b from-[#071426] to-[#040b16] px-3">
      <div className="flex items-center gap-2.5">
        <Logo />
        <div className="leading-tight">
          <div className="text-[13px] font-semibold tracking-[0.28em] text-foam">MARITIME COMMAND</div>
          <div className="text-[9.5px] tracking-[0.2em] text-mist">NAVIGATION · COLLISION AVOIDANCE · TRAINING</div>
        </div>
      </div>
      <nav className="ml-4 flex h-full items-end gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setView(t.id)}
            className={`relative h-[38px] rounded-t-md px-4 text-[11px] tracking-[0.16em] uppercase transition-colors ${
              view === t.id ? "bg-hull/80 text-sonar" : "text-mist hover:text-foam"
            }`}
          >
            {t.label}
            {view === t.id && <span className="absolute inset-x-3 top-0 h-[2px] rounded bg-sonar shadow-[0_0_10px_#38e1ff]" />}
          </button>
        ))}
      </nav>
      <div className="ml-4 flex items-center gap-1.5">
        <button className="btn btn-primary h-7 px-3 text-[10.5px] tracking-[0.14em]" onClick={startDemo} title="Cinematic guided demo (D)">
          ▶ DEMO
        </button>
        <button className="btn h-7 text-[10.5px] tracking-[0.12em]" onClick={() => useSim.getState().togglePresentation(true)} title="Presentation mode — full-screen 3D (P)">
          PRESENT
        </button>
        <button className="btn h-7 border-danger/50 text-[10.5px] tracking-[0.12em] text-danger" onClick={() => useSim.getState().toggleConsole()} title="Threat injection console (T)">
          ⚠ THREATS
        </button>
      </div>
      <div className="ml-auto flex items-center gap-5">
        <div className="text-right leading-tight">
          <div className="lbl">Scenario</div>
          <div className="max-w-[260px] truncate text-[12px] text-foam">{scenario.name}</div>
        </div>
        <div className="h-7 w-px bg-white/10" />
        <div className="leading-tight">
          <div className="lbl">Status</div>
          <div className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wider" style={{ color: status.c }}>
            <span className={`h-1.5 w-1.5 rounded-full ${playing ? "animate-pulse" : ""}`} style={{ background: status.c }} />
            {status.t}
            <span className="ml-1 text-[10px] font-normal text-mist">{control.toUpperCase()}</span>
          </div>
        </div>
        <div className="leading-tight">
          <div className="lbl">Sim clock</div>
          <div className="mono text-[15px] text-foam">
            {clock(step)} <span className="text-[10px] text-mist">/ {clock(engine.sim.duration)} · {speed}×</span>
          </div>
        </div>
        <div className="h-7 w-px bg-white/10" />
        <div className="leading-tight">
          <div className="lbl">Engine</div>
          <div className="flex items-center gap-1.5 text-[11px] text-ok">
            <span className="h-1.5 w-1.5 rounded-full bg-ok shadow-[0_0_6px_#3fd18b]" />
            ONLINE <span className="mono text-mist">· 1 Hz fixed · {fps} FPS</span>
          </div>
        </div>
      </div>
    </header>
  );
}
