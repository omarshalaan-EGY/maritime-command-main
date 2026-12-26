"use client";
import { RULES } from "@/engine/colreg";
import { KN, NM, VESSEL_SPECS, bearingOf, norm360, rad } from "@/engine/math";
import type { Recommendation, Snapshot, TargetAssessment } from "@/engine/types";
import { engine, useSim } from "@/sim/store";
import { RISK_COLOR, RISK_LABEL, clock, deg3, mmss, nm, relSide } from "./format";
import { Chip, Panel, Stat } from "./kit";
import { TRACK_COLOR } from "./VesselPanel";

const RISK_STEPS = ["none", "low", "medium", "high", "critical"] as const;

/** Radar PPI (north-up), relative positions from the ARPA tracks. */
function Radar({ snap, selected, onSelect }: { snap: Snapshot; selected: string; onSelect: (id: string) => void }) {
  const os = snap.own; // radar picture is drawn around the estimated own position with the measured heading
  const far = Math.max(...snap.assessments.map((a) => a.range), 1) / NM;
  const rangeNm = [3, 6, 12, 24].find((r) => r >= far * 1.05) ?? 24;
  const R = 112;
  const k = R / (rangeNm * NM);
  const safe = engine.sim.params.safeDcpaNm * NM * k;
  const h = rad(os.heading);
  return (
    <svg viewBox="-125 -125 250 250" className="mx-auto block w-full max-w-[250px]">
      <defs>
        <radialGradient id="ppi" r="1">
          <stop offset="0" stopColor="#0d2a3e" />
          <stop offset="1" stopColor="#030a14" />
        </radialGradient>
        <linearGradient id="sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#38e1ff" stopOpacity="0" />
          <stop offset="1" stopColor="#38e1ff" stopOpacity=".28" />
        </linearGradient>
      </defs>
      <circle r={R} fill="url(#ppi)" stroke="#1d4766" />
      {[0.25, 0.5, 0.75].map((f) => (
        <circle key={f} r={R * f} fill="none" stroke="#1a3c57" strokeDasharray="2 3" />
      ))}
      {Array.from({ length: 12 }, (_, i) => (
        <line key={i} x2={Math.sin((i * Math.PI) / 6) * R} y2={-Math.cos((i * Math.PI) / 6) * R} stroke="#12304a" />
      ))}
      <g className="radar-sweep">
        <path d={`M0 0 L${R} 0 A${R} ${R} 0 0 0 ${R * Math.cos(-0.6)} ${R * Math.sin(-0.6)} Z`} fill="url(#sweep)" />
      </g>
      <circle r={safe} fill="none" stroke="#38e1ff" strokeOpacity=".45" strokeDasharray="3 3" />
      <line x2={Math.sin(h) * R} y2={-Math.cos(h) * R} stroke="#38e1ff" strokeOpacity=".7" />
      {snap.obs.clutter.map(([cx, cy], i) => (
        <circle key={`c${i}`} cx={cx * k} cy={-cy * k} r="0.9" fill="#f5c542" opacity="0.55" />
      ))}
      {snap.obs.plots.map((p, i) => (
        <circle key={`p${i}`} cx={(p.x - os.x) * k} cy={-(p.y - os.y) * k} r="1.4" fill="#ffe08a" opacity="0.8" />
      ))}
      {!snap.obs.radarUp && (
        <text y={-R / 2} textAnchor="middle" fontSize="11" fill="#ff3b5c" fontWeight="700">
          NO RADAR VIDEO
        </text>
      )}
      {Object.entries(snap.tracks)
        .filter(([, tr]) => tr.status === "lost")
        .map(([id, tr]) => {
          const x = (tr.x - os.x) * k;
          const y = -(tr.y - os.y) * k;
          return (
            <g key={id} stroke="#ff3b5c" strokeWidth="1.2">
              <line x1={x - 3} y1={y - 3} x2={x + 3} y2={y + 3} />
              <line x1={x - 3} y1={y + 3} x2={x + 3} y2={y - 3} />
            </g>
          );
        })}
      {snap.assessments.map((a) => {
        const tr = snap.tracks[a.id];
        const x = (tr.x - os.x) * k;
        const y = -(tr.y - os.y) * k;
        const c = RISK_COLOR[a.risk];
        const vx = tr.vx * 360 * k;
        const vy = -tr.vy * 360 * k;
        return (
          <g key={a.id} onClick={() => onSelect(a.id)} className="cursor-pointer">
            {a.acquired && <line x1={x} y1={y} x2={x + vx} y2={y + vy} stroke={c} strokeWidth="1.2" />}
            <circle cx={x} cy={y} r={Math.max(2, 2 * tr.posSigma * k)} fill="none" stroke={c} strokeOpacity="0.35" />
            <circle cx={x} cy={y} r={selected === a.id ? 5.5 : 4} fill={a.acquired ? c : "none"} stroke={c} strokeWidth="1.4" />
            {selected === a.id && <circle cx={x} cy={y} r="9" fill="none" stroke="#e4eef8" strokeDasharray="2 2" />}
            <text x={x + 7} y={y - 6} fontSize="8" fill="#cfe3f5" fontFamily="var(--font-mono)">
              {a.id}
            </text>
          </g>
        );
      })}
      <path d={`M0 -6 L4 5 L0 3 L-4 5Z`} fill="#38e1ff" transform={`rotate(${os.heading})`} />
      <line x2={os.vx * 360 * k} y2={-os.vy * 360 * k} stroke="#e4fbff" strokeWidth="1.5" />
      <text x={-118} y={118} fontSize="8" fill="#8299b2" fontFamily="var(--font-mono)">
        N-UP · {rangeNm} NM · rings {rangeNm / 4} NM
      </text>
      <text x={0} y={-R - 3} fontSize="8" fill="#8299b2" textAnchor="middle">
        N
      </text>
    </svg>
  );
}

function RiskGauge({ risk }: { risk: TargetAssessment["risk"] }) {
  const idx = RISK_STEPS.indexOf(risk);
  return (
    <div className="flex gap-1">
      {RISK_STEPS.map((r, i) => (
        <div key={r} className="h-1.5 flex-1 rounded-sm" style={{ background: i <= idx && idx > 0 ? RISK_COLOR[RISK_STEPS[idx]] : "rgba(130,153,178,0.18)" }} />
      ))}
    </div>
  );
}

export function RecommendationCard({ rec, executing }: { rec: Recommendation | null; executing: string | null }) {
  if (!rec)
    return (
      <div className="rounded-md border border-white/5 bg-black/20 p-2.5 text-[11px] text-mist">
        No action required — maintain planned course and speed, keep a proper lookout (Rule 5) and continue to assess risk (Rule 7).
        {executing && <div className="mt-1 text-sonar">Current: {executing}</div>}
      </div>
    );
  return (
    <div className="rounded-md border border-sonar/30 bg-sonar/5 p-2.5">
      <div className="flex items-center justify-between">
        <Chip color={rec.feasible ? "#38e1ff" : "#ff8a3d"}>{rec.rule}</Chip>
        <span className="mono text-[10px] text-mist">pred. min sep {nm(rec.predictedMinSep)} NM</span>
      </div>
      <div className="mt-1.5 text-[13px] font-semibold text-foam">{rec.summary}</div>
      {executing && <div className="mt-0.5 text-[10.5px] text-ok">● Executing: {executing}</div>}
      <ul className="mt-1.5 space-y-1 text-[10.5px] leading-[15px] text-mist">
        {rec.rationale.map((r, i) => (
          <li key={i} className="flex gap-1.5">
            <span className="text-sonar">›</span>
            {r}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TargetIntel({ snap, a }: { snap: Snapshot; a: TargetAssessment }) {
  const v = a.vesselId ? snap.vessels.find((x) => x.id === a.vesselId) : undefined;
  const os = snap.own;
  const instructor = useSim((s) => s.layers.instructor);
  const truth = a.vesselId ? snap.truth[a.vesselId] : undefined;
  const tr = snap.tracks[a.id];
  const c = RISK_COLOR[a.risk];
  const rule = RULES[a.encounter];
  const passBrg = norm360(bearingOf(a.cpaTarget.x - a.cpaOs.x, a.cpaTarget.y - a.cpaOs.y) - os.heading);
  const ahead = passBrg < 90 || passBrg > 270;
  return (
    <div className="space-y-2.5 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[14px] font-semibold tracking-wide">{engine.sim.name(a.id)}</div>
          <div className="text-[10.5px] text-mist">
            {a.id} · {v ? `${VESSEL_SPECS[v.type].label} · ${v.length} m` : "Unidentified radar target"} · <span style={{ color: TRACK_COLOR[a.trackStatus] }}>{a.trackStatus.toUpperCase()}</span>
          </div>
        </div>
        <Chip color={c}>{a.acquired ? RISK_LABEL[a.risk] : "ACQUIRING"}</Chip>
      </div>
      <RiskGauge risk={a.risk} />
      <div className="grid grid-cols-2 gap-1.5">
        <Stat big label={`DCPA ±${nm(a.dcpaSigma, 2)}`} value={a.acquired ? nm(a.dcpa) : "—"} unit="NM" color={c} />
        <Stat big label="TCPA" value={a.acquired ? (a.tcpa > 0 ? mmss(a.tcpa) : "PASSED") : "—"} unit={a.tcpa > 0 ? "mm:ss" : ""} color={c} />
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Stat label="Range" value={nm(a.range)} unit="NM" />
        <Stat label="True brg" value={deg3(a.trueBearing)} />
        <Stat label="Rel brg" value={deg3(a.relBearing)} />
        <Stat label="Aspect" value={deg3(a.aspect)} />
        <Stat label="Tgt COG" value={deg3(a.course)} />
        <Stat label="Tgt SOG" value={a.speed.toFixed(1)} unit="kn" />
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Stat label="Pos σ" value={tr.posSigma.toFixed(0)} unit="m" />
        <Stat label="Vel σ" value={(tr.velSigma / KN).toFixed(2)} unit="kn" />
        <Stat label="Confidence" value={`${Math.round(a.confidence * 100)}%`} color={a.confidence < 0.5 ? "#f5c542" : undefined} />
      </div>
      {instructor && (
        <div className="rounded-md border border-[#c792ff]/40 bg-[#c792ff]/10 p-2 text-[10.5px] leading-4 text-[#e2ccff]">
          <div className="lbl mb-0.5 !text-[#d9b8ff]">Ground truth (instructor)</div>
          {truth && v ? (
            <span className="mono">
              true DCPA {nm(truth.dcpa)} NM · TCPA {truth.tcpa > 0 ? mmss(truth.tcpa) : "past"} · track error {Math.hypot(tr.x - v.x, tr.y - v.y).toFixed(0)} m · {truth.risk === a.riskOfCollision ? "alert correct" : a.riskOfCollision ? "FALSE ALERT" : "MISSED ALERT"}
            </span>
          ) : (
            <span>No vessel here — clutter-born false track.</span>
          )}
        </div>
      )}
      <div className="rounded-md border border-white/5 bg-black/20 p-2.5 text-[11px] leading-4">
        <div className="lbl mb-1">Closest approach prediction</div>
        {a.acquired ? (
          a.tcpa > 0 ? (
            <span>
              At <b className="mono">{clock(snap.t + a.tcpa)}</b> the target is predicted to pass <b className="mono" style={{ color: c }}>{nm(a.dcpa)} NM</b> {ahead ? "ahead" : "astern"} ({relSide(passBrg)}). Target now on our {relSide(a.relBearing)}.
            </span>
          ) : (
            <span className="text-mist">CPA passed {mmss(-a.tcpa)} ago at {nm(a.dcpa)} NM; range opening.</span>
          )
        ) : (
          <span className="text-mist">Track acquisition in progress — vector not yet reliable.</span>
        )}
      </div>
      <div className="rounded-md border border-white/5 bg-black/20 p-2.5">
        <div className="mb-1 flex items-center justify-between">
          <span className="lbl">COLREG classification</span>
          {a.encounter !== "none" && <Chip color={a.role === "give-way" ? "#ff8a3d" : a.role === "stand-on" ? "#f5c542" : "#8299b2"}>{a.role}</Chip>}
        </div>
        <div className="text-[12.5px] font-semibold text-foam">
          {rule.title} <span className="text-sonar">· {a.rule}</span>
        </div>
        <p className="mt-1 text-[10.5px] leading-[15px] text-mist">{a.reason}</p>
        {a.encounter !== "none" && <p className="mt-1 text-[10.5px] leading-[15px] text-foam/80">{rule.principle}</p>}
      </div>
    </div>
  );
}

export function IntelPanel() {
  const step = useSim((s) => s.step);
  const selected = useSim((s) => s.selectedId);
  const select = useSim((s) => s.select);
  const snap = engine.sim.at(step);
  const a = snap.assessments.find((x) => x.id === selected);
  const nav = snap.nav;
  const rec = nav.recommendation;
  const executing = nav.maneuver && (nav.mode === "avoiding" || nav.mode === "resuming") ? (nav.mode === "resuming" ? `Returning to ${deg3(nav.baseCourse)}` : nav.maneuver.summary) : null;
  return (
    <>
      <Panel title="Radar · ARPA" right={<span className="mono text-[10px] text-mist">{deg3(snap.own.heading)} · {snap.own.speed.toFixed(1)} kn · {snap.obs.radarUp ? "TX" : "NO VIDEO"}</span>} className="shrink-0">
        <div className="p-2">
          <Radar snap={snap} selected={selected} onSelect={select} />
        </div>
      </Panel>
      <Panel title="Navigation Intelligence" className="min-h-0 flex-1" bodyClass="overflow-y-auto scroll-thin flex-1">
        {a ? (
          <TargetIntel snap={snap} a={a} />
        ) : (
          <div className="space-y-2 p-3 text-[11px] text-mist">
            <div className="text-[13px] font-semibold text-foam">Own ship situation</div>
            {snap.assessments.map((x) => (
              <button key={x.id} onClick={() => select(x.id)} className="flex w-full items-center justify-between rounded border border-white/5 bg-black/20 px-2 py-1.5 hover:border-sonar/40">
                <span className="text-foam">{engine.sim.name(x.id)}</span>
                <span className="mono" style={{ color: RISK_COLOR[x.risk] }}>
                  {nm(x.dcpa)} NM · {x.tcpa > 0 ? mmss(x.tcpa) : "past"}
                </span>
              </button>
            ))}
            <div>Select a target for full CPA/TCPA analysis.</div>
          </div>
        )}
        <div className="px-3 pb-3">
          <div className="section-title mb-1.5">Recommended training manoeuvre</div>
          <RecommendationCard rec={rec} executing={executing} />
          <p className="mt-2 text-[9.5px] leading-[13px] text-mist/80">
            Training model: targets hold course and speed; recommendations come from a {Math.round(1800 / 60)}-min trial-manoeuvre prediction on ARPA tracks. Not for navigational use.
          </p>
        </div>
      </Panel>
    </>
  );
}
