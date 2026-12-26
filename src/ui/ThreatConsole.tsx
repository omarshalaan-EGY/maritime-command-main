"use client";
// Presenter's threat-injection console. Every button changes the running engine (sensor config,
// environment or a spawned contact) from the current simulation time — nothing here is cosmetic.
import { useEffect, useReducer, useRef, useState } from "react";
import type { SimEvent } from "@/engine/types";
import { engine, useSim } from "@/sim/store";
import { audio } from "./audio";

function ThreatButton({ label, sub, on, onClick, danger }: { label: string; sub: string; on: boolean; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`group rounded-md border px-2.5 py-2 text-left transition-all ${
        on ? (danger ? "border-danger bg-danger/20 shadow-[0_0_16px_rgba(255,59,92,0.35)]" : "border-warn bg-warn/15") : "border-white/10 bg-black/30 hover:border-sonar/50"
      }`}
    >
      <div className={`text-[11px] font-bold tracking-[0.12em] ${on ? (danger ? "text-danger" : "text-warn") : "text-foam"}`}>{label}</div>
      <div className="text-[9.5px] leading-3 text-mist">{sub}</div>
    </button>
  );
}

export function ThreatConsole() {
  const open = useSim((s) => s.consoleOpen);
  const toggle = useSim((s) => s.toggleConsole);
  const cfg = useSim((s) => s.sensors);
  const env = useSim((s) => s.env);
  const setSensors = useSim((s) => s.setSensors);
  const setEnv = useSim((s) => s.setEnv);
  const restore = useSim((s) => s.restoreBaseline);
  const spawn = useSim((s) => s.spawnDarkContact);
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  useEffect(() => audio.subscribe(rerender), []);
  if (!open)
    return (
      <button onClick={() => toggle(true)} className="pointer-events-auto absolute top-44 right-3 rounded-md border border-danger/50 bg-danger/15 px-3 py-1.5 text-[10.5px] font-bold tracking-[0.16em] text-danger backdrop-blur hover:bg-danger/25" title="Threat console (T)">
        ⚠ THREATS
      </button>
    );
  const spoof = cfg.channels.spoofing.on;
  const jam = cfg.channels.jamming.on;
  const storm = env.rain >= 0.6 && env.windKn >= 30;
  const night = env.timeOfDay === "night";
  return (
    <div className="glass pointer-events-auto absolute top-44 right-3 w-[330px] rounded-lg p-2.5">
      <div className="mb-2 flex items-center justify-between">
        <div className="section-title text-danger">Threat injection — live</div>
        <div className="flex gap-1">
          <button className="btn h-6 !px-2 text-[10px]" onClick={() => audio.setMuted(!audio.muted)} title="Mute alarms (M)">
            {audio.muted ? "🔇" : "🔊"}
          </button>
          <button className="btn h-6 !px-2 text-[10px]" onClick={() => toggle(false)}>
            ✕
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <ThreatButton
          danger
          label="GNSS SPOOFING"
          sub="False positions, healthy-looking receiver"
          on={spoof}
          onClick={() =>
            setSensors((c) => {
              c.channels.spoofing = { on: !spoof, level: 1 };
              // spoofing needs headroom: the offset is bounded by the position-error profile
              if (!spoof && (c.positionProfile === "normal" || c.positionProfile === "moderate")) c.positionProfile = "severe";
            })
          }
        />
        <ThreatButton danger label="GNSS JAMMING" sub="Loss of fix · AIS positions lost" on={jam} onClick={() => setSensors((c) => void (c.channels.jamming = { on: !jam, level: 1 }))} />
        <ThreatButton danger label="RADAR FAILURE" sub="No video — tracks coast, then are lost" on={cfg.failures.radar} onClick={() => setSensors((c) => void (c.failures.radar = !c.failures.radar))} />
        <ThreatButton danger label="GYRO FAILURE" sub="Fall back to magnetic compass" on={cfg.failures.gyro} onClick={() => setSensors((c) => void (c.failures.gyro = !c.failures.gyro))} />
        <ThreatButton danger label="DARK CONTACT" sub="Fast craft, AIS off, collision course" on={false} onClick={spawn} />
        <ThreatButton
          label="STORM"
          sub="Sea state 6 · 45 kn · heavy rain"
          on={storm}
          onClick={() => {
            setEnv(storm ? { seaState: 3, windKn: 14, rain: 0, visibilityNm: 10 } : { seaState: 6, windKn: 45, rain: 0.9, visibilityNm: 2.5 });
            setSensors((c) => {
              c.channels.seaClutter = { on: !storm, level: storm ? c.channels.seaClutter.level : 0.9 };
              c.channels.rainClutter = { on: !storm, level: storm ? c.channels.rainClutter.level : 0.8 };
              c.channels.vesselMotion = { on: true, level: storm ? 0.5 : 0.85 };
            });
          }}
        />
        <ThreatButton label="NIGHT" sub="COLREG lights, bloom, town lights" on={night} onClick={() => setEnv({ timeOfDay: night ? "day" : "night" })} />
        <button onClick={restore} className="rounded-md border border-ok/40 bg-ok/10 px-2.5 py-2 text-left hover:bg-ok/20">
          <div className="text-[11px] font-bold tracking-[0.12em] text-ok">RESTORE ALL</div>
          <div className="text-[9.5px] leading-3 text-mist">Scenario sensors & weather</div>
        </button>
      </div>
      <p className="mt-2 text-[9.5px] leading-[13px] text-mist">Injected from the current simulation time into the real engine. Spoofing and jamming are synthetic training models of erroneous data.</p>
    </div>
  );
}

const ALARM_KINDS: Partial<Record<SimEvent["kind"], "collision" | "warning" | "sensor">> = { collision: "collision", warning: "warning", risk: "warning", sensor: "sensor", challenge: "warning" };
const TOAST_COLOR = { collision: "#ff3b5c", warning: "#ff8a3d", sensor: "#ff6b8b" };

/** Watches engine events as time moves forward and raises toasts + audible alarms. */
export function AlarmCenter() {
  const step = useSim((s) => s.step);
  const playing = useSim((s) => s.playing);
  const last = useRef(step);
  const lastSound = useRef(0);
  const [toasts, setToasts] = useState<{ id: number; kind: "collision" | "warning" | "sensor"; title: string; detail?: string; at: number }[]>([]);
  useEffect(() => {
    const from = last.current;
    last.current = step;
    if (step <= from || step - from > 120) return; // only live forward progress, not scrubbing
    const fresh = engine.sim.events.filter((e) => e.t > from && e.t <= step && ALARM_KINDS[e.kind] && !e.title.startsWith("Track established"));
    if (!fresh.length) return;
    const now = performance.now();
    const top = fresh.find((e) => e.kind === "collision") ?? fresh.find((e) => e.kind === "warning" || e.kind === "risk") ?? fresh[0];
    if (playing && now - lastSound.current > 1500) {
      lastSound.current = now;
      audio[ALARM_KINDS[top.kind]!]();
    }
    setToasts((t) => [...t, ...fresh.slice(-3).map((e, i) => ({ id: now + i, kind: ALARM_KINDS[e.kind]!, title: e.title, detail: e.detail, at: now }))].slice(-4));
  }, [step, playing]);
  useEffect(() => {
    if (!toasts.length) return;
    const h = setTimeout(() => setToasts((t) => t.filter((x) => performance.now() - x.at < 6000)), 1000);
    return () => clearTimeout(h);
  }, [toasts]);
  return (
    <div className="pointer-events-none absolute top-28 left-3 flex w-[300px] flex-col gap-1.5">
      {toasts.map((t) => (
        <div key={t.id} className={`rounded-md border-l-4 bg-[#050d18]/90 px-3 py-2 shadow-lg backdrop-blur ${t.kind === "collision" ? "alert-pulse" : ""}`} style={{ borderColor: TOAST_COLOR[t.kind] }}>
          <div className="text-[10.5px] font-bold tracking-[0.1em]" style={{ color: TOAST_COLOR[t.kind] }}>
            {t.kind === "sensor" ? "SENSOR ALERT" : t.kind === "collision" ? "COLLISION ALARM" : "NAVIGATION WARNING"}
          </div>
          <div className="text-[11.5px] leading-4 text-foam">{t.title}</div>
          {t.detail && <div className="mt-0.5 line-clamp-2 text-[10px] leading-[13px] text-mist">{t.detail}</div>}
        </div>
      ))}
    </div>
  );
}
