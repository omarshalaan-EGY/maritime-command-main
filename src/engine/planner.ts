// Trial-manoeuvre planner: forward-simulates own ship (with rate-of-turn and acceleration limits)
// against straight-line tracked targets to find the smallest rule-compliant alteration that passes clear.
import { KN, NM, clamp, norm180, norm360, rad } from "./math";
import { RULES, sideConstraints } from "./colreg";
import type { ActionCategory, Recommendation, SimParams, TargetAssessment, Track } from "./types";

/** Own-ship state the planner starts from: estimated position, measured heading, estimated speed. */
export interface Kin {
  x: number;
  y: number;
  heading: number;
  speed: number;
}

export interface Mover {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export const HORIZON_S = 1800;
const DT = 5;
const MARGIN = 1.15;

export function moversFrom(tracks: Record<string, Track>): Mover[] {
  return Object.entries(tracks).map(([id, t]) => ({ id, x: t.x, y: t.y, vx: t.vx, vy: t.vy }));
}

/** Minimum separation to each target if own ship steers `course` at `speed` from now. */
export function predictSeparation(os: Kin, course: number, speed: number, targets: Mover[], p: SimParams) {
  let { x, y, heading: h, speed: s } = os;
  const per: Record<string, number> = {};
  for (const m of targets) per[m.id] = Infinity;
  for (let t = 0; t <= HORIZON_S; t += DT) {
    for (const m of targets) {
      const d = Math.hypot(m.x + m.vx * t - x, m.y + m.vy * t - y);
      if (d < per[m.id]) per[m.id] = d;
    }
    h = norm360(h + clamp(norm180(course - h), -p.rotDegPerS * DT, p.rotDegPerS * DT));
    s += clamp(speed - s, -p.accelKnPerS * DT, p.accelKnPerS * DT);
    x += s * KN * Math.sin(rad(h)) * DT;
    y += s * KN * Math.cos(rad(h)) * DT;
  }
  return per;
}

/** A target is satisfied if it never closes below the safe distance (or below its current range if already inside it). */
function evaluate(os: Kin, course: number, speed: number, targets: Mover[], ranges: Record<string, number>, p: SimParams) {
  const safe = p.safeDcpaNm * NM;
  const per = predictSeparation(os, course, speed, targets, p);
  let ok = true;
  let minSep = Infinity;
  let score = Infinity; // worst ratio of achieved / required
  for (const m of targets) {
    const req = Math.min(safe * MARGIN, ranges[m.id] * 0.98);
    if (per[m.id] < req) ok = false;
    minSep = Math.min(minSep, per[m.id]);
    score = Math.min(score, per[m.id] / req);
  }
  return { ok, minSep, score };
}

const categoryOf = (delta: number, sf: number): ActionCategory => {
  const turn = delta > 0 ? "starboard" : delta < 0 ? "port" : "";
  if (sf < 1) return turn ? (`${turn}+speed` as ActionCategory) : "speed";
  return turn ? (turn as ActionCategory) : "maintain";
};

export function describeAction(delta: number, course: number, speed: number, baseSpeed: number) {
  const parts: string[] = [];
  if (delta !== 0) parts.push(`Alter ${Math.abs(delta)}° to ${delta > 0 ? "starboard" : "port"} → ${Math.round(norm360(course)).toString().padStart(3, "0")}°`);
  if (speed < baseSpeed - 0.05) parts.push(`reduce speed to ${speed.toFixed(1)} kn`);
  if (!parts.length) return "Maintain course and speed";
  const s = parts.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Plan an avoiding manoeuvre for the given risk targets, checked against ALL tracked targets.
 * Candidates are ordered by Rule 8 preference: course alteration alone (≥30° to be readily apparent),
 * starboard before port, smallest first; then speed reduction; then combined.
 */
export function planManeuver(
  os: Kin,
  baseCourse: number,
  baseSpeed: number,
  risky: TargetAssessment[],
  all: TargetAssessment[],
  tracks: Record<string, Track>,
  p: SimParams,
  stage: "initial" | "stand-on-action" = "initial",
): Recommendation {
  let starboard = true;
  let port = true;
  const rationale: string[] = [];
  for (const a of risky) {
    const c = sideConstraints(a);
    starboard &&= c.starboard;
    port &&= c.port;
    rationale.push(`${a.id}: ${RULES[a.encounter].title} — ${c.note}`);
  }
  if (!starboard && !port) {
    starboard = true;
    rationale.push("Conflicting side constraints between targets — Rule 2(b) departure: starboard alteration chosen as least hazardous.");
  }
  const movers = moversFrom(tracks);
  const ranges: Record<string, number> = {};
  for (const a of all) ranges[a.id] = a.range;

  const candidates: { delta: number; sf: number }[] = [];
  for (const sf of [1, 0.5]) {
    if (sf < 1) candidates.push({ delta: 0, sf });
    for (let mag = 30; mag <= 90; mag += 5) {
      if (starboard) candidates.push({ delta: mag, sf });
      if (port) candidates.push({ delta: -mag, sf });
    }
  }
  type Cand = { delta: number; sf: number; minSep: number; score: number };
  let best: Cand | null = null;
  let chosen: Cand | null = null;
  for (const c of candidates) {
    const course = norm360(baseCourse + c.delta);
    const r = evaluate(os, course, baseSpeed * c.sf, movers, ranges, p);
    if (!best || r.score > best.score) best = { ...c, minSep: r.minSep, score: r.score };
    if (r.ok) {
      chosen = { ...c, minSep: r.minSep, score: r.score };
      break;
    }
  }
  const feasible = !!chosen;
  const pick = chosen ?? best!;
  const course = norm360(baseCourse + pick.delta);
  const speed = baseSpeed * pick.sf;
  const primary = risky[0];
  const rule = stage === "stand-on-action" ? "Rule 17(a)(ii)" : primary ? RULES[primary.encounter].rule : "Rule 8";
  if (stage === "stand-on-action") rationale.unshift("Give-way vessel is not taking appropriate action and TCPA is below the stand-on action threshold: independent action permitted (Rule 17(a)(ii)).");
  rationale.push(
    feasible
      ? `Trial manoeuvre: smallest compliant alteration that keeps every tracked target ≥ ${(p.safeDcpaNm * MARGIN).toFixed(2)} NM over a ${HORIZON_S / 60}-min horizon (Rule 8(a),(b),(d)).`
      : "No candidate achieves the safe passing distance — best available action selected; consider Rule 17(b)/8(e) further speed reduction.",
  );
  return {
    category: categoryOf(pick.delta, pick.sf),
    course,
    speed,
    delta: pick.delta,
    summary: describeAction(pick.delta, course, speed, baseSpeed),
    rule,
    rationale,
    predictedMinSep: pick.minSep,
    feasible,
    targetIds: risky.map((a) => a.id),
  };
}

/** Is it safe to return to the planned course? (all targets kept at a safe distance) */
export function safeToResume(os: Kin, baseCourse: number, baseSpeed: number, all: TargetAssessment[], tracks: Record<string, Track>, p: SimParams) {
  const ranges: Record<string, number> = {};
  for (const a of all) ranges[a.id] = a.range;
  return evaluate(os, baseCourse, baseSpeed, moversFrom(tracks), ranges, p).ok;
}

export function minSeparationFor(os: Kin, course: number, speed: number, tracks: Record<string, Track>, p: SimParams) {
  return Math.min(...Object.values(predictSeparation(os, course, speed, moversFrom(tracks), p)), Infinity);
}
