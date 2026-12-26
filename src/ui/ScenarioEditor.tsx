"use client";
import { useState } from "react";
import { NM, VESSEL_SPECS, norm360, rad } from "@/engine/math";
import { ENCOUNTER_LABEL, PRESETS, generateTargets, rangeBearing } from "@/engine/scenarios";
import type { Scenario, TimeOfDay, VesselInit, VesselType } from "@/engine/types";
import { useSim } from "@/sim/store";
import { Field, NumField, Panel, Seg } from "./kit";

const TYPES = Object.keys(VESSEL_SPECS) as VesselType[];
type GenKind = "crossing" | "crossing-stand-on" | "head-on" | "overtaking" | "mixed";

function VesselEditor({ v, own, index, onChange, onRemove }: { v: VesselInit; own: VesselInit; index: number; onChange: (v: VesselInit) => void; onRemove?: () => void }) {
  const [open, setOpen] = useState(index < 3);
  const rb = rangeBearing(own, v);
  const setRB = (rangeNm: number, bearing: number) => onChange({ ...v, x: Math.round(own.x + Math.sin(rad(bearing)) * rangeNm * NM), y: Math.round(own.y + Math.cos(rad(bearing)) * rangeNm * NM) });
  return (
    <div className="rounded-md border border-white/8 bg-black/20">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen(!open)}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${index === 0 ? "bg-sonar" : "bg-[#ffb347]"}`} />
          <span className="truncate text-[12px] font-semibold">{v.name}</span>
          <span className="text-[10px] text-mist">{index === 0 ? "OWN" : v.id}</span>
        </button>
        {onRemove && (
          <button className="btn h-5 !px-1.5 text-[10px] hover:!border-danger hover:!text-danger" onClick={onRemove} title="Remove vessel">
            ✕
          </button>
        )}
        <span className="text-[10px] text-mist">{open ? "▾" : "▸"}</span>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-2 border-t border-white/5 p-2.5">
          <Field label="Name">
            <input className="field" value={v.name} onChange={(e) => onChange({ ...v, name: e.target.value })} />
          </Field>
          <Field label="Type">
            <select className="field" value={v.type} onChange={(e) => onChange({ ...v, type: e.target.value as VesselType })}>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {VESSEL_SPECS[t].label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Course">
            <NumField value={v.course} min={0} max={360} step={5} dp={0} unit="°" onChange={(c) => onChange({ ...v, course: norm360(c) })} />
          </Field>
          <Field label="Speed">
            <NumField value={v.speed} min={0} max={35} step={0.5} unit="kn" onChange={(s) => onChange({ ...v, speed: s })} />
          </Field>
          <Field label="Position E">
            <NumField value={v.x / NM} min={-30} max={30} step={0.1} dp={2} unit="NM" onChange={(x) => onChange({ ...v, x: Math.round(x * NM) })} />
          </Field>
          <Field label="Position N">
            <NumField value={v.y / NM} min={-30} max={30} step={0.1} dp={2} unit="NM" onChange={(y) => onChange({ ...v, y: Math.round(y * NM) })} />
          </Field>
          {index > 0 && (
            <>
              <Field label="Initial range">
                <NumField value={rb.rangeNm} min={0.1} max={30} step={0.25} dp={2} unit="NM" onChange={(r) => setRB(r, rb.bearing)} />
              </Field>
              <Field label="Bearing from OS">
                <NumField value={rb.bearing} min={0} max={360} step={5} dp={0} unit="°" onChange={(b) => setRB(rb.rangeNm, b)} />
              </Field>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ScenarioEditor() {
  const scenario = useSim((s) => s.scenario);
  const edit = useSim((s) => s.editScenario);
  const loadScenario = useSim((s) => s.loadScenario);
  const env = useSim((s) => s.env);
  const params = useSim((s) => s.params);
  const setEnv = useSim((s) => s.setEnv);
  const setParams = useSim((s) => s.setParams);
  const [gen, setGen] = useState<GenKind>("mixed");
  const [count, setCount] = useState(3);
  const [seed, setSeed] = useState(7);
  const own = scenario.vessels[0];
  const mut = (fn: (sc: Scenario) => void) =>
    edit((sc) => {
      fn(sc);
      sc.encounter = "custom";
      sc.id = "custom";
      return sc;
    });
  const nextId = () => {
    const used = new Set(scenario.vessels.map((v) => v.id));
    let i = 1;
    while (used.has(`T${i}`)) i++;
    return `T${i}`;
  };

  return (
    <Panel title="Scenario Editor" right={<span className="lbl">live</span>} className="min-h-0 flex-1" bodyClass="overflow-y-auto scroll-thin flex-1">
      <div className="space-y-3 p-2.5">
        <div className="grid grid-cols-[1fr_96px] gap-2">
          <Field label="Scenario name">
            <input className="field" value={scenario.name} onChange={(e) => mut((sc) => void (sc.name = e.target.value))} />
          </Field>
          <Field label="Duration">
            <NumField value={scenario.duration / 60} min={5} max={120} step={5} dp={0} unit="min" onChange={(m) => mut((sc) => void (sc.duration = Math.round(m * 60)))} />
          </Field>
        </div>
        <Field label="Load preset">
          <select className="field" value="" onChange={(e) => e.target.value && loadScenario(PRESETS[e.target.value as keyof typeof PRESETS]())}>
            <option value="">Select a preset…</option>
            {Object.keys(PRESETS).map((k) => (
              <option key={k} value={k}>
                {ENCOUNTER_LABEL[k as keyof typeof ENCOUNTER_LABEL]}
              </option>
            ))}
          </select>
        </Field>

        <div className="rounded-md border border-sonar/20 bg-sonar/5 p-2.5">
          <div className="section-title mb-2">Encounter generator</div>
          <div className="grid grid-cols-[1fr_64px_64px] gap-2">
            <Field label="Encounter type">
              <select className="field" value={gen} onChange={(e) => setGen(e.target.value as GenKind)}>
                <option value="mixed">Multi-vessel (mixed)</option>
                <option value="crossing">Crossing — give-way</option>
                <option value="crossing-stand-on">Crossing — stand-on</option>
                <option value="head-on">Head-on</option>
                <option value="overtaking">Overtaking</option>
              </select>
            </Field>
            <Field label="Targets">
              <NumField value={count} min={1} max={8} step={1} dp={0} onChange={setCount} />
            </Field>
            <Field label="Seed">
              <NumField value={seed} min={0} max={99999} step={1} dp={0} onChange={setSeed} />
            </Field>
          </div>
          <button className="btn btn-primary mt-2 h-7 w-full" onClick={() => mut((sc) => void (sc.vessels = [sc.vessels[0], ...generateTargets(sc.vessels[0], gen, count, seed)]))}>
            Generate {count} target{count > 1 ? "s" : ""} on collision course
          </button>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <div className="section-title">Vessels · {scenario.vessels.length}</div>
            <button
              className="btn h-6 text-[10px]"
              disabled={scenario.vessels.length >= 10}
              onClick={() =>
                mut((sc) => {
                  const id = nextId();
                  const b = 45;
                  sc.vessels.push({ id, name: `MV TARGET ${id.slice(1)}`, type: "bulk", x: Math.round(own.x + Math.sin(rad(b)) * 5 * NM), y: Math.round(own.y + Math.cos(rad(b)) * 5 * NM), course: 270, speed: 12 });
                })
              }
            >
              + Add vessel
            </button>
          </div>
          <div className="space-y-1.5">
            {scenario.vessels.map((v, i) => (
              <VesselEditor
                key={v.id}
                v={v}
                own={own}
                index={i}
                onChange={(nv) => mut((sc) => void (sc.vessels[i] = nv))}
                onRemove={i === 0 ? undefined : () => mut((sc) => void sc.vessels.splice(i, 1))}
              />
            ))}
          </div>
        </div>

        <div className="space-y-2 rounded-md border border-white/8 bg-black/20 p-2.5">
          <div className="section-title">Environment</div>
          <div className="flex items-center justify-between">
            <span className="lbl">Time of day</span>
            <Seg<TimeOfDay> size="sm" value={env.timeOfDay} onChange={(t) => setEnv({ timeOfDay: t })} options={["day", "dusk", "night"].map((t) => ({ value: t as TimeOfDay, label: t.toUpperCase() }))} />
          </div>
          <label className="block">
            <div className="lbl mb-1 flex justify-between">
              <span>Sea state (Douglas)</span>
              <span className="mono text-foam">{env.seaState}</span>
            </div>
            <input type="range" className="slim" min={0} max={6} step={1} value={env.seaState} onChange={(e) => setEnv({ seaState: Number(e.target.value) })} />
          </label>
          <label className="block">
            <div className="lbl mb-1 flex justify-between">
              <span>Visibility</span>
              <span className="mono text-foam">{env.visibilityNm.toFixed(1)} NM {env.visibilityNm < 2 ? "· Rule 19" : ""}</span>
            </div>
            <input type="range" className="slim" min={0.2} max={12} step={0.1} value={env.visibilityNm} onChange={(e) => setEnv({ visibilityNm: Number(e.target.value) })} />
          </label>
        </div>

        <div className="space-y-2 rounded-md border border-white/8 bg-black/20 p-2.5">
          <div className="section-title">Engine parameters</div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Safe CPA">
              <NumField value={params.safeDcpaNm} min={0.2} max={4} step={0.1} unit="NM" onChange={(v) => setParams({ safeDcpaNm: v })} />
            </Field>
            <Field label="TCPA horizon">
              <NumField value={params.tcpaLimitMin} min={4} max={60} step={1} dp={0} unit="min" onChange={(v) => setParams({ tcpaLimitMin: v })} />
            </Field>
            <Field label="ARPA acquisition">
              <NumField value={params.acquisitionS} min={10} max={180} step={10} dp={0} unit="s" onChange={(v) => setParams({ acquisitionS: v })} />
            </Field>
            <Field label="Rule 17(a)(ii) at">
              <NumField value={params.standOnActionMin} min={1} max={15} step={1} dp={0} unit="min" onChange={(v) => setParams({ standOnActionMin: v })} />
            </Field>
            <Field label="OS rate of turn">
              <NumField value={params.rotDegPerS} min={0.1} max={3} step={0.1} unit="°/s" onChange={(v) => setParams({ rotDegPerS: v })} />
            </Field>
            <Field label="Random seed">
              <NumField value={params.seed} min={0} max={999999} step={1} dp={0} onChange={(v) => mut((sc) => void (sc.params.seed = v))} />
            </Field>
          </div>
          <p className="text-[10px] leading-[14px] text-mist">Vessel edits restart the scenario at T+0. Environment and engine parameters apply from the current simulation time.</p>
        </div>
      </div>
    </Panel>
  );
}
