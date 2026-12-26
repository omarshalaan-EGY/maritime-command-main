"use client";
import { useMemo } from "react";
import type { EventKind } from "@/engine/types";
import { SPEEDS, engine, useSim } from "@/sim/store";
import { clock } from "./format";
import { Seg } from "./kit";

export const EVENT_COLOR: Partial<Record<EventKind, string>> = {
  risk: "#f5c542",
  classify: "#f5c542",
  decision: "#38e1ff",
  maneuver: "#38e1ff",
  resume: "#3fd18b",
  clear: "#3fd18b",
  warning: "#ff8a3d",
  collision: "#ff3b5c",
  challenge: "#c792ff",
  command: "#c792ff",
  cpa: "#8fb0cc",
  acquire: "#8fb0cc",
  info: "#8fb0cc",
  sensor: "#ff6b8b",
};

const I = {
  play: <path d="M7 4.5v11l9-5.5z" fill="currentColor" />,
  pause: <path d="M6 4h3v12H6zM11 4h3v12h-3z" fill="currentColor" />,
  back: <path d="M14 5v10l-7-5zM6 5h1.6v10H6z" fill="currentColor" />,
  fwd: <path d="M6 5v10l7-5zM12.4 5H14v10h-1.6z" fill="currentColor" />,
  back2: <path d="M10 5v10L4 10zM16 5v10l-6-5z" fill="currentColor" />,
  fwd2: <path d="M4 5v10l6-5zM10 5v10l6-5z" fill="currentColor" />,
  reset: <path d="M10 4a6 6 0 1 1-5.6 3.9l1.5.6A4.4 4.4 0 1 0 10 5.6V8L6 4.8 10 1.6z" fill="currentColor" />,
};
const Icon = ({ d }: { d: React.ReactNode }) => (
  <svg width="16" height="16" viewBox="0 0 20 20">
    {d}
  </svg>
);

export function ControlBar() {
  const s = useSim();
  const duration = engine.sim.duration;
  const pct = `${(s.step / duration) * 100}%`;
  const tick = Math.floor(s.step / 10);
  const markers = useMemo(
    () => engine.sim.events.filter((e) => ["risk", "decision", "maneuver", "resume", "warning", "collision", "challenge", "command", "sensor"].includes(e.kind)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [s.revision, tick],
  );

  return (
    <footer className="glass mx-2 my-2 flex h-[62px] items-center gap-4 rounded-lg px-3">
      <div className="flex items-center gap-1">
        <button className="btn !px-2" title="Reset to initial state" onClick={s.reset}>
          <Icon d={I.reset} />
        </button>
        <button className="btn !px-2" title="Back 30 s (Shift+←)" onClick={() => s.stepBy(-30)}>
          <Icon d={I.back2} />
        </button>
        <button className="btn !px-2" title="Step back 1 s (←)" onClick={() => s.stepBy(-1)}>
          <Icon d={I.back} />
        </button>
        <button className={`btn h-9 w-12 ${s.playing ? "btn-on" : "btn-primary"}`} title="Play / pause (Space)" onClick={s.toggle}>
          <Icon d={s.playing ? I.pause : I.play} />
        </button>
        <button className="btn !px-2" title="Step forward 1 s (→)" onClick={() => s.stepBy(1)}>
          <Icon d={I.fwd} />
        </button>
        <button className="btn !px-2" title="Forward 30 s (Shift+→)" onClick={() => s.stepBy(30)}>
          <Icon d={I.fwd2} />
        </button>
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div className="relative h-3">
          {markers.map((e, i) => (
            <button
              key={i}
              title={`${clock(e.t)} — ${e.title}`}
              onClick={() => s.seek(e.t)}
              className="absolute top-0 h-3 w-[3px] -translate-x-1/2 rounded-sm opacity-90 hover:scale-y-150"
              style={{ left: `${(e.t / duration) * 100}%`, background: EVENT_COLOR[e.kind] }}
            />
          ))}
        </div>
        <input
          type="range"
          className="timeline"
          min={0}
          max={duration}
          step={1}
          value={s.step}
          style={{ ["--p" as string]: pct }}
          onChange={(e) => s.seek(Number(e.target.value))}
          aria-label="Simulation timeline"
        />
        <div className="mono flex justify-between text-[10px] text-mist">
          <span>00:00:00</span>
          <span className="text-foam">T+ {clock(s.step)}</span>
          <span>{clock(duration)}</span>
        </div>
      </div>

      <div className="flex flex-col items-end gap-1">
        <div className="lbl">Simulation speed</div>
        <Seg value={s.speed} onChange={s.setSpeed} options={SPEEDS.map((v) => ({ value: v, label: `${v}×` }))} />
      </div>
    </footer>
  );
}
