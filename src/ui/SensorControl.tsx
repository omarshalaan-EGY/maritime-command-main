"use client";
import { CHANNELS, MAX_RAIN_MMH, POSITION_PROFILES, SENSOR_PRESETS } from "@/engine/sensors/config";
import type { PositionProfile, SensorConfig, SensorPresetId } from "@/engine/types";
import { useSim } from "@/sim/store";
import { Panel, Seg } from "./kit";

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${on ? "bg-sonar/80" : "bg-white/15"}`}>
      <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${on ? "left-3.5" : "left-0.5"}`} />
    </button>
  );
}

function Slider({ label, value, min, max, step, fmt, onChange, disabled }: { label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className={`block ${disabled ? "opacity-40" : ""}`}>
      <div className="lbl mb-0.5 flex justify-between">
        <span>{label}</span>
        <span className="mono text-foam">{fmt(value)}</span>
      </div>
      <input type="range" className="slim" min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </label>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const PROFILES: PositionProfile[] = ["normal", "moderate", "high", "severe", "extreme", "custom"];

export function SensorControl() {
  const cfg = useSim((s) => s.sensors);
  const env = useSim((s) => s.env);
  const setSensors = useSim((s) => s.setSensors);
  const applyPreset = useSim((s) => s.applySensorPreset);
  const setEnv = useSim((s) => s.setEnv);
  const set = (fn: (c: SensorConfig) => void) => setSensors(fn);
  const groups = ["Radar", "GNSS", "Heading", "Motion & logs"] as const;

  return (
    <Panel title="Sensor & Environment Control" right={<span className="lbl">{cfg.preset === "custom" ? "custom" : SENSOR_PRESETS[cfg.preset as Exclude<SensorPresetId, "custom">].label}</span>} className="min-h-0 flex-1" bodyClass="overflow-y-auto scroll-thin flex-1">
      <div className="space-y-3 p-2.5">
        <div>
          <div className="section-title mb-1.5">Presets</div>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(SENSOR_PRESETS) as Exclude<SensorPresetId, "custom">[]).map((id) => (
              <button key={id} title={SENSOR_PRESETS[id].blurb} onClick={() => applyPreset(id)} className={`rounded-md border px-2 py-1.5 text-left text-[10.5px] leading-3 ${cfg.preset === id ? "border-sonar/70 bg-sonar/10 text-foam" : "border-white/8 bg-black/20 text-mist hover:text-foam"}`}>
                {SENSOR_PRESETS[id].label}
              </button>
            ))}
            <div className={`rounded-md border px-2 py-1.5 text-[10.5px] leading-3 ${cfg.preset === "custom" ? "border-[#c792ff]/70 bg-[#c792ff]/10 text-foam" : "border-white/5 text-mist/60"}`}>Custom Configuration</div>
          </div>
        </div>

        <Slider label="Overall interference intensity" value={cfg.intensity} min={0} max={2} step={0.05} fmt={pct} onChange={(v) => set((c) => void (c.intensity = v))} />

        <div className="space-y-1.5 rounded-md border border-white/8 bg-black/20 p-2.5">
          <div className="section-title">Position error limit</div>
          <div className="flex flex-wrap gap-1">
            {PROFILES.map((p) => (
              <button key={p} onClick={() => set((c) => void (c.positionProfile = p))} className={`btn h-6 px-2 text-[10px] ${cfg.positionProfile === p ? "btn-on" : ""}`}>
                {p === "custom" ? "Custom" : `${p[0].toUpperCase()}${p.slice(1)} ${POSITION_PROFILES[p]} NM`}
              </button>
            ))}
          </div>
          <Slider label="Custom maximum" value={cfg.positionMaxNm} min={0} max={3} step={0.05} fmt={(v) => `${v.toFixed(2)} NM`} disabled={cfg.positionProfile !== "custom"} onChange={(v) => set((c) => void (c.positionMaxNm = v))} />
        </div>

        <div className="space-y-1.5 rounded-md border border-white/8 bg-black/20 p-2.5">
          <div className="flex items-center justify-between">
            <span className="lbl">Target tracking</span>
            <Seg size="sm" value={cfg.targetTracking} onChange={(v) => set((c) => void (c.targetTracking = v))} options={[{ value: "fused", label: "FUSED" }, { value: "radar", label: "RADAR" }, { value: "ais", label: "AIS" }]} />
          </div>
          <div className="flex items-center justify-between">
            <span className="lbl">Own positioning</span>
            <Seg size="sm" value={cfg.ownPositioning} onChange={(v) => set((c) => void (c.ownPositioning = v))} options={[{ value: "fused", label: "FUSED" }, { value: "gnss", label: "GNSS" }, { value: "dr", label: "DR" }]} />
          </div>
        </div>

        {groups.map((g) => (
          <div key={g} className="space-y-1.5 rounded-md border border-white/8 bg-black/20 p-2.5">
            <div className="section-title">{g}</div>
            {CHANNELS.filter((c) => c.group === g).map(({ key, label, hint }) => (
              <div key={key} title={hint}>
                <div className="flex items-center gap-2">
                  <Toggle label={label} on={cfg.channels[key].on} onChange={(v) => set((c) => void (c.channels[key].on = v))} />
                  <div className="min-w-0 flex-1">
                    <Slider label={label} value={cfg.channels[key].level} min={0} max={1} step={0.05} fmt={pct} disabled={!cfg.channels[key].on} onChange={(v) => set((c) => void (c.channels[key].level = v))} />
                  </div>
                </div>
              </div>
            ))}
            {g === "Radar" && <Slider label="Radar quality (STC/FTC processing)" value={cfg.radarQuality} min={0} max={1} step={0.05} fmt={pct} onChange={(v) => set((c) => void (c.radarQuality = v))} />}
            {g === "GNSS" && <Slider label="GNSS antenna obstruction" value={cfg.gnssObstruction} min={0} max={1} step={0.05} fmt={pct} onChange={(v) => set((c) => void (c.gnssObstruction = v))} />}
          </div>
        ))}

        <div className="space-y-1.5 rounded-md border border-white/8 bg-black/20 p-2.5">
          <div className="section-title">Environment</div>
          <Slider label="Sea state (Douglas)" value={env.seaState} min={0} max={6} step={1} fmt={(v) => `${v}`} onChange={(v) => setEnv({ seaState: v })} />
          <Slider label="Wind speed" value={env.windKn} min={0} max={60} step={1} fmt={(v) => `${v} kn from 030°`} onChange={(v) => setEnv({ windKn: v })} />
          <Slider label="Rain intensity" value={env.rain} min={0} max={1} step={0.05} fmt={(v) => `${(v * MAX_RAIN_MMH).toFixed(1)} mm/h`} onChange={(v) => setEnv({ rain: v })} />
          <Slider label="Visibility" value={env.visibilityNm} min={0.2} max={12} step={0.1} fmt={(v) => `${v.toFixed(1)} NM`} onChange={(v) => setEnv({ visibilityNm: v })} />
        </div>
        <p className="text-[10px] leading-[14px] text-mist">Every change applies from the current simulation time; earlier history is kept, so you can scrub back and compare. Spoofing and jamming are synthetic training models of erroneous data only.</p>
      </div>
    </Panel>
  );
}
