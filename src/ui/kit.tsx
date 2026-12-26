"use client";
import { useState, type ReactNode } from "react";

export function Panel({ title, right, children, className = "", bodyClass = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`glass flex min-h-0 flex-col rounded-lg ${className}`}>
      {title && (
        <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-white/5 px-3">
          <div className="section-title flex items-center gap-2">
            <span className="h-3 w-[2px] rounded bg-sonar" />
            {title}
          </div>
          {right}
        </header>
      )}
      <div className={`min-h-0 ${bodyClass}`}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, unit, color, big }: { label: string; value: ReactNode; unit?: string; color?: string; big?: boolean }) {
  return (
    <div className="min-w-0 rounded-md border border-white/5 bg-black/20 px-2.5 py-1.5">
      <div className="lbl truncate">{label}</div>
      <div className={`mono truncate ${big ? "text-[22px] leading-7" : "text-[14px] leading-5"}`} style={{ color }}>
        {value}
        {unit && <span className="ml-1 text-[10px] text-mist">{unit}</span>}
      </div>
    </div>
  );
}

export function Seg<T extends string | number>({ value, options, onChange, size = "md" }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "md" }) {
  return (
    <div className="inline-flex rounded-md border border-white/10 bg-black/30 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`rounded px-2 ${size === "sm" ? "h-5 text-[10px]" : "h-6 text-[10.5px]"} tracking-wider transition-colors ${
            o.value === value ? "bg-sonar/20 text-sonar shadow-[inset_0_0_0_1px_rgba(56,225,255,0.5)]" : "text-mist hover:text-foam"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Numeric input that commits valid values immediately and tolerates partial typing. */
export function NumField({ value, onChange, step = 1, min, max, unit, dp = 1 }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; unit?: string; dp?: number }) {
  const [draft, setText] = useState(value.toFixed(dp));
  const [focus, setFocus] = useState(false);
  const text = focus ? draft : value.toFixed(dp);
  return (
    <div className="relative">
      <input
        className="field pr-8"
        inputMode="decimal"
        value={text}
        step={step}
        onFocus={() => {
          setText(value.toFixed(dp));
          setFocus(true);
        }}
        onBlur={() => setFocus(false)}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max)) onChange(v);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const v = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value + (e.key === "ArrowUp" ? step : -step)));
            onChange(Number(v.toFixed(dp)));
            setText(v.toFixed(dp));
          }
        }}
      />
      {unit && <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-mist">{unit}</span>}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <div className="lbl mb-1">{label}</div>
      {children}
    </label>
  );
}

export function Chip({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="chip" style={{ color, background: `${color}14` }}>
      {children}
    </span>
  );
}
