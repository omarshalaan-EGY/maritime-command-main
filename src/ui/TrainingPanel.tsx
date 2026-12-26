"use client";
import { useState } from "react";
import { NM } from "@/engine/math";
import { ENCOUNTER_LABEL, PRESETS, SENSOR_EXERCISES } from "@/engine/scenarios";
import { alertStats } from "@/report/data";
import type { EncounterType, SimEvent, Snapshot } from "@/engine/types";
import { engine, useSim } from "@/sim/store";
import { clock } from "./format";
import { Chip, Panel, Seg } from "./kit";
import { NavLog } from "./VesselPanel";

const EXERCISES: { id: EncounterType; blurb: string }[] = [
  { id: "crossing", blurb: "Target on starboard bow — give way (Rule 15/16)" },
  { id: "overtaking", blurb: "Coming up on a slower vessel (Rule 13)" },
  { id: "head-on", blurb: "Reciprocal courses (Rule 14)" },
  { id: "multi", blurb: "Four vessels, mixed obligations" },
  { id: "crossing-stand-on", blurb: "Stand-on duties & Rule 17 action" },
  { id: "restricted", blurb: "Radar-only encounters in fog (Rule 19)" },
  { id: "baseline", blurb: "Original Python reference scenario" },
  { id: "custom", blurb: "Your scenario from the Scenario Editor" },
];

export const PHASES = ["Initial situation", "Vessel information", "Encounter development", "Risk detection", "Navigation decision", "Manoeuvre execution", "Post-manoeuvre analysis"];

/** Derive the current training phase (0-based) from engine state. */
export function trainingPhase(events: SimEvent[], snap: Snapshot, acquisitionS: number): number {
  const ev = events.filter((e) => e.t <= snap.t);
  const decision = ev.filter((e) => e.kind === "decision" || e.kind === "command" || e.kind === "challenge");
  const risk = ev.some((e) => e.kind === "risk");
  if (snap.t < acquisitionS / 2) return 0;
  if (snap.t < acquisitionS) return 1;
  if (!risk) return 2;
  if (!decision.length) return 3;
  const last = decision[decision.length - 1];
  const mode = snap.nav.mode;
  if (snap.nav.challenge || snap.t - last.t < 20) return 4;
  if (mode === "avoiding" || mode === "resuming" || mode === "stand-on" || Object.keys(snap.nav.locks).length) return 5;
  return 6;
}

const PHASE_TEXT = [
  "Own ship on passage. Review the traffic picture and environmental conditions.",
  "Radar targets acquired; ARPA vectors are building (track acquisition period).",
  "Tracks established. Monitoring compass bearing and range for any risk of collision (Rule 7).",
  "Risk of collision detected — CPA inside the safe passing distance. Classifying the encounter.",
  "Decision point: determine responsibilities (give-way / stand-on) and plan action under Rules 8 & 13–19.",
  "Manoeuvre in progress. Monitoring effectiveness until the other vessel is finally past and clear (Rule 8(d)).",
  "All targets past and clear. Review the outcome below and in Analytics.",
];

function Debrief({ snap }: { snap: Snapshot }) {
  const names = Object.fromEntries(snap.vessels.map((v) => [v.id, v.name]));
  const safe = engine.sim.params.safeDcpaNm;
  const decisions = engine.sim.events.filter((e) => e.t <= snap.t && e.kind === "command" && e.title.startsWith("Trainee"));
  return (
    <div className="space-y-1.5">
      {Object.entries(snap.minRange).map(([id, m]) => {
        const ok = m.range / NM >= safe * 0.95;
        return (
          <div key={id} className="flex items-center justify-between rounded border border-white/5 bg-black/20 px-2 py-1.5 text-[11px]">
            <span>{names[id]}</span>
            <span className="mono" style={{ color: snap.collided.includes(id) ? "#ff3b5c" : ok ? "#3fd18b" : "#f5c542" }}>
              {(m.range / NM).toFixed(2)} NM @ {clock(m.t)}
            </span>
          </div>
        );
      })}
      <SensorOutcome t={snap.t} />
      {decisions.map((d, i) => (
        <div key={i} className="rounded border border-white/5 bg-black/20 px-2 py-1.5 text-[10.5px] leading-[15px] text-mist">
          <b className="text-foam">{d.title}</b>
        </div>
      ))}
    </div>
  );
}

function SensorOutcome({ t }: { t: number }) {
  const a = alertStats(engine.sim, t);
  const row = (k: string, v: string, warn: boolean) => (
    <div className="flex justify-between">
      <span className="text-mist">{k}</span>
      <span className="mono" style={{ color: warn ? "#f5c542" : "#3fd18b" }}>
        {v}
      </span>
    </div>
  );
  return (
    <div className="space-y-0.5 rounded border border-[#c792ff]/30 bg-[#c792ff]/5 px-2 py-1.5 text-[10.5px]">
      <div className="lbl mb-0.5 !text-[#d9b8ff]">Sensor picture vs ground truth</div>
      {row("False collision alerts", `${a.falseAlertS} s`, a.falseAlertS > 0)}
      {row("Missed collision alerts", `${a.missedAlertS} s`, a.missedAlertS > engine.sim.params.acquisitionS + 5)}
      {row("Clutter-born tracks", `${a.falseTracks}`, a.falseTracks > 0)}
      {row("Tracks lost", `${a.lostEvents}`, a.lostEvents > 0)}
      {row("Own position error max / RMS", `${a.maxOwnErr.toFixed(0)} / ${a.rmsOwnErr.toFixed(0)} m`, a.maxOwnErr > 200)}
      {row("Heading error max", `${a.maxHdg.toFixed(1)}°`, a.maxHdg > 2)}
    </div>
  );
}

export function TrainingPanel() {
  const step = useSim((s) => s.step);
  const loadScenario = useSim((s) => s.loadScenario);
  const scenario = useSim((s) => s.scenario);
  const [challenge, setChallenge] = useState(true);
  const [custom] = useState(() => structuredClone(scenario));
  const [tab, setTab] = useState<"colreg" | "sensors">(scenario.encounter === "sensor" ? "sensors" : "colreg");
  const snap = engine.sim.at(step);
  const phase = trainingPhase(engine.sim.events, snap, engine.sim.params.acquisitionS);

  const start = (id: EncounterType) => {
    const sc = id === "custom" ? structuredClone(custom.encounter === "custom" ? custom : { ...scenario, encounter: "custom" as const }) : PRESETS[id as keyof typeof PRESETS]();
    sc.params.control = challenge ? "challenge" : "autonomous";
    loadScenario(sc, { briefing: true });
  };
  const startSensor = (id: string) => {
    const sc = SENSOR_EXERCISES[id].build();
    sc.params.control = challenge ? "challenge" : "autonomous";
    loadScenario(sc, { briefing: true });
  };

  return (
    <>
      <Panel title="Training Exercises" className="shrink-0">
        <div className="space-y-2 p-2.5">
          <div className="flex items-center justify-between">
            <span className="lbl">Mode</span>
            <Seg
              size="sm"
              value={challenge ? "c" : "d"}
              onChange={(v) => setChallenge(v === "c")}
              options={[
                { value: "c", label: "CHALLENGE", title: "You choose the action at each decision point" },
                { value: "d", label: "DEMONSTRATION", title: "Watch the recommended response executed" },
              ]}
            />
          </div>
          <Seg
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: "colreg", label: "COLREG ENCOUNTERS" },
              { value: "sensors", label: "SENSOR DEGRADATION" },
            ]}
          />
          {tab === "sensors" ? (
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(SENSOR_EXERCISES).map(([id, e]) => (
                <button key={id} onClick={() => startSensor(id)} className={`rounded-md border px-2 py-1.5 text-left transition-colors ${scenario.id === id ? "border-sonar/60 bg-sonar/10" : "border-white/5 bg-black/20 hover:border-sonar/30"}`}>
                  <div className="text-[11px] font-semibold">{e.label}</div>
                  <div className="text-[9.5px] leading-3 text-mist">{e.blurb}</div>
                </button>
              ))}
            </div>
          ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {EXERCISES.map((e) => (
              <button
                key={e.id}
                onClick={() => start(e.id)}
                className={`rounded-md border px-2 py-1.5 text-left transition-colors ${scenario.encounter === e.id ? "border-sonar/60 bg-sonar/10" : "border-white/5 bg-black/20 hover:border-sonar/30"}`}
              >
                <div className="text-[11px] font-semibold">{ENCOUNTER_LABEL[e.id]}</div>
                <div className="text-[9.5px] leading-3 text-mist">{e.blurb}</div>
              </button>
            ))}
          </div>
          )}
        </div>
      </Panel>
      <Panel title="Exercise Progress" right={<Chip color="#38e1ff">{phase + 1} / 7</Chip>} className="shrink-0">
        <ol className="space-y-0.5 p-2.5">
          {PHASES.map((p, i) => (
            <li key={p} className={`flex items-center gap-2 rounded px-1.5 py-1 text-[11px] ${i === phase ? "bg-sonar/10 text-foam" : i < phase ? "text-mist" : "text-mist/50"}`}>
              <span className={`grid h-4 w-4 place-items-center rounded-full border text-[9px] ${i < phase ? "border-ok bg-ok/20 text-ok" : i === phase ? "border-sonar text-sonar" : "border-white/15"}`}>{i < phase ? "✓" : i + 1}</span>
              {p}
            </li>
          ))}
        </ol>
        <p className="px-3 pb-2.5 text-[10.5px] leading-[15px] text-foam/80">{PHASE_TEXT[phase]}</p>
        {phase === 6 && (
          <div className="px-2.5 pb-2.5">
            <div className="lbl mb-1">Outcome — actual closest approach (ground truth)</div>
            <Debrief snap={snap} />
          </div>
        )}
      </Panel>
      <NavLog />
    </>
  );
}
