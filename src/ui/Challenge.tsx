"use client";
import { useState } from "react";
import { RULES } from "@/engine/colreg";
import { VESSEL_SPECS } from "@/engine/math";
import { rangeBearing } from "@/engine/scenarios";
import { Simulation } from "@/engine/simulation";
import type { ActionCategory } from "@/engine/types";
import { engine, useSim } from "@/sim/store";
import { RecommendationCard } from "./IntelPanel";
import { clock, deg3, mmss, nm, relSide } from "./format";
import { Chip } from "./kit";

const OPTIONS: { value: ActionCategory; label: string; hint: string }[] = [
  { value: "maintain", label: "Maintain course & speed", hint: "Stand on" },
  { value: "starboard", label: "Alter to starboard", hint: "Course alteration" },
  { value: "port", label: "Alter to port", hint: "Course alteration" },
  { value: "speed", label: "Reduce speed", hint: "Engine" },
  { value: "starboard+speed", label: "Starboard + reduce speed", hint: "Combined" },
];

const VERDICT_COLOR = { CORRECT: "#3fd18b", ACCEPTABLE: "#f5c542", INCORRECT: "#ff3b5c" } as const;

function Modal({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#01040a]/70 backdrop-blur-sm">
      <div className={`glass max-h-[90vh] w-[94vw] overflow-y-auto rounded-xl scroll-thin ${wide ? "max-w-[880px]" : "max-w-[720px]"}`}>{children}</div>
    </div>
  );
}

export function ChallengeModal() {
  const at = useSim((s) => s.challengeAt);
  const close = useSim((s) => s.closeChallenge);
  const command = useSim((s) => s.command);
  const play = useSim((s) => s.play);
  const [cat, setCat] = useState<ActionCategory>("starboard");
  const [mag, setMag] = useState(30);
  const [pct, setPct] = useState(50);
  const [debrief, setDebrief] = useState<{ title: string; detail: string } | null>(null);
  const [pending, setPending] = useState<ReturnType<typeof engine.sim.at>["nav"]["challenge"]>(null);
  if (at === null) return null;
  const snap = engine.sim.at(at);
  const ch = pending ?? snap.nav.challenge;
  if (!ch) return null;
  const os = snap.vessels[0];
  const targets = snap.assessments.filter((a) => ch.targetIds.includes(a.id));
  const choice = Simulation.buildChoice(snap.nav, os, cat, mag, pct);

  const commit = () => {
    setPending(ch);
    command({ kind: "maneuver", course: choice.course, speed: choice.speed, category: cat, label: choice.label });
    const ev = engine.sim.events.filter((e) => e.t === at && e.kind === "command").pop();
    setDebrief({ title: ev?.title ?? choice.label, detail: ev?.detail ?? "" });
  };
  const resume = () => {
    setDebrief(null);
    setPending(null);
    close();
    play();
  };
  const verdict = debrief?.title.match(/(CORRECT|ACCEPTABLE|INCORRECT)$/)?.[1] as keyof typeof VERDICT_COLOR | undefined;

  return (
    <Modal wide>
      <div className="border-b border-white/5 px-5 py-3">
        <div className="flex items-center justify-between">
          <div className="section-title text-[#c792ff]">Training challenge · {clock(at)}</div>
          <Chip color="#c792ff">{ch.stage === "initial" ? "Decision point" : "Situation deteriorating"}</Chip>
        </div>
        <div className="mt-1 text-[17px] font-semibold">{debrief ? "Debrief" : "What action do you take?"}</div>
      </div>
      <div className="grid gap-4 p-5 md:grid-cols-2">
        <div className="space-y-2">
          <div className="lbl">Radar / visual picture</div>
          {targets.map((a) => (
            <div key={a.id} className="rounded-md border border-white/5 bg-black/25 p-2.5 text-[11.5px] leading-5">
              <div className="font-semibold">{engine.sim.name(a.id)}</div>
              <div className="mono grid grid-cols-2 gap-x-3 text-[11px]">
                <span>Bearing {deg3(a.trueBearing)} ({relSide(a.relBearing)})</span>
                <span>Range {nm(a.range)} NM</span>
                <span>CPA {nm(a.dcpa)} NM</span>
                <span>TCPA {mmss(a.tcpa)}</span>
                <span>Target {deg3(a.course)} / {a.speed.toFixed(1)} kn</span>
                <span>Aspect {deg3(a.aspect)}</span>
              </div>
              <div className="mt-1 text-[10.5px] text-mist">{a.inSight ? "Target in sight visually." : "Not in sight — radar contact only (restricted visibility)."}</div>
            </div>
          ))}
          <div className="text-[11px] text-mist">
            Own ship {deg3(os.heading)} / {os.speed.toFixed(1)} kn · safe passing distance {engine.sim.params.safeDcpaNm.toFixed(1)} NM
          </div>
          {debrief && (
            <div className="rounded-md border border-white/10 bg-black/25 p-2.5 text-[11px] leading-[16px]">
              <div className="lbl mb-1">Classification (revealed)</div>
              {targets.map((a) => (
                <div key={a.id} className="mb-1">
                  <b className="text-foam">{engine.sim.name(a.id)}:</b> {RULES[a.encounter].title} ({a.rule}) — <span className="text-mist">{RULES[a.encounter].principle}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-3">
          {!debrief ? (
            <>
              <div className="space-y-1.5">
                {OPTIONS.map((o) => (
                  <button key={o.value} onClick={() => setCat(o.value)} className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-[12px] ${cat === o.value ? "border-sonar/70 bg-sonar/10 text-foam" : "border-white/8 bg-black/20 text-mist hover:text-foam"}`}>
                    {o.label}
                    <span className="lbl">{o.hint}</span>
                  </button>
                ))}
              </div>
              {(cat === "starboard" || cat === "port" || cat === "starboard+speed") && (
                <label className="block">
                  <div className="lbl mb-1 flex justify-between">
                    <span>Alteration</span>
                    <span className="mono text-foam">{mag}°</span>
                  </div>
                  <input type="range" className="slim" min={5} max={90} step={5} value={mag} onChange={(e) => setMag(Number(e.target.value))} />
                </label>
              )}
              {(cat === "speed" || cat === "starboard+speed") && (
                <label className="block">
                  <div className="lbl mb-1 flex justify-between">
                    <span>New speed</span>
                    <span className="mono text-foam">{pct}% · {choice.speed.toFixed(1)} kn</span>
                  </div>
                  <input type="range" className="slim" min={0} max={90} step={10} value={pct} onChange={(e) => setPct(Number(e.target.value))} />
                </label>
              )}
              <div className="rounded-md border border-white/5 bg-black/20 px-3 py-2 text-[12px]">
                Order: <b className="text-sonar">{choice.label}</b>
              </div>
              <button className="btn btn-primary h-9 w-full text-[12px]" onClick={commit}>
                Commit decision
              </button>
            </>
          ) : (
            <>
              <div className="rounded-md border p-3" style={{ borderColor: verdict ? VERDICT_COLOR[verdict] : "#8299b2", background: `${verdict ? VERDICT_COLOR[verdict] : "#8299b2"}14` }}>
                <div className="text-[15px] font-bold tracking-wider" style={{ color: verdict ? VERDICT_COLOR[verdict] : undefined }}>
                  {verdict ?? "RECORDED"}
                </div>
                <div className="mt-0.5 text-[12px] text-foam">Your order: {choice.label}</div>
                <p className="mt-2 text-[11px] leading-[16px] text-mist">{debrief.detail}</p>
              </div>
              <div className="section-title">Recommended training response</div>
              <RecommendationCard rec={ch.recommendation} executing={null} />
              <button className="btn btn-primary h-9 w-full text-[12px]" onClick={resume}>
                Execute my order &amp; continue
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function Briefing() {
  const briefing = useSim((s) => s.briefing);
  const scenario = useSim((s) => s.scenario);
  const play = useSim((s) => s.play);
  const setBriefing = useSim((s) => s.setBriefing);
  if (!briefing) return null;
  const own = scenario.vessels[0];
  return (
    <Modal wide>
      <div className="border-b border-white/5 px-5 py-3">
        <div className="section-title">Exercise briefing</div>
        <div className="mt-1 text-[18px] font-semibold">{scenario.name}</div>
      </div>
      <div className="space-y-4 p-5">
        <div>
          <div className="lbl mb-1">1 · Initial situation</div>
          <p className="text-[12.5px] leading-5 text-foam/90">
            {/* in challenge mode keep the situation, hide the stated answer */}
            {scenario.params.control === "challenge" ? `${scenario.description.split(". ")[0].replace(/\.$/, "")}.` : scenario.description}
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
            <Chip color="#38e1ff">{scenario.env.timeOfDay}</Chip>
            <Chip color="#38e1ff">Sea state {scenario.env.seaState}</Chip>
            <Chip color={scenario.env.visibilityNm < 2 ? "#f5c542" : "#38e1ff"}>Visibility {scenario.env.visibilityNm} NM</Chip>
            <Chip color="#38e1ff">Safe CPA {scenario.params.safeDcpaNm} NM</Chip>
            <Chip color="#c792ff">{scenario.params.control === "challenge" ? "Challenge mode — you decide" : "Demonstration — autonomous"}</Chip>
          </div>
        </div>
        <div>
          <div className="lbl mb-1">2 · Vessel information</div>
          <table className="mono w-full text-[11.5px]">
            <thead className="text-left text-mist">
              <tr className="border-b border-white/5">
                <th className="py-1 font-normal">Vessel</th>
                <th className="font-normal">Type</th>
                <th className="font-normal">Range</th>
                <th className="font-normal">Bearing</th>
                <th className="font-normal">Course</th>
                <th className="font-normal">Speed</th>
              </tr>
            </thead>
            <tbody>
              {scenario.vessels.map((v, i) => {
                const rb = rangeBearing(own, v);
                return (
                  <tr key={v.id} className="border-b border-white/5">
                    <td className="py-1 font-sans text-foam">{i === 0 ? `${v.name} (own)` : v.name}</td>
                    <td className="font-sans text-mist">{VESSEL_SPECS[v.type].label}</td>
                    <td>{i === 0 ? "—" : `${rb.rangeNm.toFixed(2)} NM`}</td>
                    <td>{i === 0 ? "—" : deg3(rb.bearing)}</td>
                    <td>{deg3(v.course)}</td>
                    <td>{v.speed.toFixed(1)} kn</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {scenario.briefing && (
          <div className="grid gap-2 rounded-md border border-[#c792ff]/30 bg-[#c792ff]/5 p-3 text-[11.5px] leading-[17px] md:grid-cols-2">
            {(
              [
                ["Initial sensor conditions", scenario.briefing.sensors],
                ["What you can observe", scenario.briefing.observe],
                ["Unreliable measurements", scenario.briefing.unreliable],
                ["Effect on collision prediction", scenario.briefing.effect],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <div className="lbl mb-0.5 !text-[#d9b8ff]">{k}</div>
                <div className="text-foam/90">{v}</div>
              </div>
            ))}
            <div className="text-[10.5px] text-mist md:col-span-2">The debrief compares what the sensors showed with ground truth (false/missed alerts, track losses, position and heading errors). Use the Sensors tab to watch sensor health live.</div>
          </div>
        )}
        <p className="text-[11px] leading-4 text-mist">
          Phases: encounter development → risk detection → navigation decision → manoeuvre execution → post-manoeuvre analysis. Targets hold course and speed throughout (they do not take avoiding action), which is what makes stand-on scenarios progress to Rule 17(a)(ii).
        </p>
        <div className="flex justify-end gap-2">
          <button className="btn h-9" onClick={() => setBriefing(false)}>
            Close
          </button>
          <button className="btn btn-primary h-9 px-5 text-[12px]" onClick={play}>
            Begin exercise
          </button>
        </div>
      </div>
    </Modal>
  );
}
