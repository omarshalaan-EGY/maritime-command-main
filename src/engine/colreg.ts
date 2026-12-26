// COLREG encounter classification, collision-risk grading and decision grading.
// Training model only — see README "Limitations" for what is simplified.
import { NM, KN, bearingOf, cpa, norm360, deg } from "./math";
import type { ActionCategory, Encounter, RiskLevel, Role, SimParams, TargetAssessment, TrackState } from "./types";

export const HEAD_ON_SECTOR = 10; // deg either side of the bow; Rule 14(c): when in doubt assume head-on
export const ABAFT_BEAM = 112.5; // 22.5° abaft the beam (Rule 13(b))

const fmt = (d: number) => `${Math.round(norm360(d)).toString().padStart(3, "0")}°`;
const side = (rel: number) => (rel < 180 ? "starboard" : "port");

export function riskLevel(tcpa: number, dcpa: number, range: number, p: SimParams): RiskLevel {
  const safe = p.safeDcpaNm * NM;
  const lim = p.tcpaLimitMin * 60;
  if (tcpa <= 0) return range < 0.5 * safe ? "low" : "none";
  if (tcpa > lim) return dcpa < safe ? "low" : "none";
  if (dcpa >= 2 * safe) return "none";
  if (dcpa >= safe) return "low";
  if ((dcpa < 0.5 * safe && tcpa < 300) || range < 0.5 * safe) return "critical";
  return tcpa < lim / 2 ? "high" : "medium";
}

export const RULES: Record<Encounter, { role: Role; rule: string; title: string; principle: string }> = {
  none: { role: "none", rule: "—", title: "No encounter", principle: "Maintain lookout (Rule 5) and keep assessing risk (Rule 7)." },
  "head-on": {
    role: "give-way",
    rule: "Rule 14",
    title: "Head-on situation",
    principle: "Both vessels alter course to starboard so that each passes on the port side of the other.",
  },
  "crossing-give-way": {
    role: "give-way",
    rule: "Rule 15 / 16",
    title: "Crossing — give-way",
    principle: "Target is on our starboard side: keep out of the way, take early and substantial action and avoid crossing ahead of her.",
  },
  "crossing-stand-on": {
    role: "stand-on",
    rule: "Rule 15 / 17",
    title: "Crossing — stand-on",
    principle: "Target is on our port side: keep course and speed (17(a)(i)); act only when it is apparent she is not taking action (17(a)(ii)); never alter to port for a vessel on our port side (17(c)).",
  },
  overtaking: {
    role: "give-way",
    rule: "Rule 13",
    title: "Overtaking — we are overtaking",
    principle: "Overtaking vessel keeps out of the way of the vessel being overtaken until finally past and clear; may pass on either side.",
  },
  "being-overtaken": {
    role: "stand-on",
    rule: "Rule 13 / 17",
    title: "Being overtaken",
    principle: "We are the vessel being overtaken: keep course and speed; the overtaking vessel must keep clear.",
  },
  "restricted-visibility": {
    role: "give-way",
    rule: "Rule 19",
    title: "Restricted visibility — not in sight",
    principle: "No stand-on/give-way: every vessel takes avoiding action in ample time. Avoid altering to port for a vessel forward of the beam (except one being overtaken) and avoid altering towards a vessel abeam or abaft the beam.",
  },
};

/** Geometry-only classification of the encounter from own ship's point of view. */
export function classify(relBearing: number, aspect: number, osSpeed: number, tgtSpeed: number, inSight: boolean): { encounter: Encounter; reason: string } {
  const rb = `Target bears ${fmt(relBearing)} relative (${side(relBearing)} side)`;
  const asp = `we bear ${fmt(aspect)} relative from her bow`;
  if (!inSight) {
    return { encounter: "restricted-visibility", reason: `${rb}; target beyond visual range in restricted visibility, so Rules 11–18 do not apply — Rule 19 governs.` };
  }
  if (aspect >= ABAFT_BEAM && aspect <= 360 - ABAFT_BEAM && osSpeed > tgtSpeed + 0.2) {
    return { encounter: "overtaking", reason: `${asp} — more than 22.5° abaft her beam — and we are faster, so we are the overtaking vessel (Rule 13(b)).` };
  }
  if (relBearing >= ABAFT_BEAM && relBearing <= 360 - ABAFT_BEAM && tgtSpeed > osSpeed + 0.2) {
    return { encounter: "being-overtaken", reason: `${rb}, more than 22.5° abaft our beam, and she is faster — she is overtaking us (Rule 13).` };
  }
  const nearBow = (b: number) => b <= HEAD_ON_SECTOR || b >= 360 - HEAD_ON_SECTOR;
  if (nearBow(relBearing) && nearBow(aspect)) {
    return { encounter: "head-on", reason: `${rb} and ${asp}: each vessel is nearly ahead of the other on reciprocal courses (within ±${HEAD_ON_SECTOR}°, Rule 14(c) doubt margin).` };
  }
  if (relBearing > 0 && relBearing < ABAFT_BEAM) {
    return { encounter: "crossing-give-way", reason: `${rb}, forward of 22.5° abaft our starboard beam, not head-on and not overtaking — crossing with target on our starboard side (Rule 15).` };
  }
  if (relBearing > 360 - ABAFT_BEAM) {
    return { encounter: "crossing-stand-on", reason: `${rb}, forward of 22.5° abaft our port beam — crossing with target on our port side; she is the give-way vessel (Rule 15).` };
  }
  return { encounter: "none", reason: `${rb}; geometry does not form a defined encounter.` };
}

/** Own-ship kinematics as known to the bridge (estimated position/velocity, measured heading). */
export interface OwnKin {
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
}

export function assess(own: OwnKin, id: string, track: TrackState, p: SimParams, inSight: boolean): TargetAssessment {
  const dx = track.x - own.x;
  const dy = track.y - own.y;
  const range = Math.hypot(dx, dy);
  const trueBearing = bearingOf(dx, dy);
  const relBearing = norm360(trueBearing - own.heading);
  const course = norm360(deg(Math.atan2(track.vx, track.vy)));
  const speed = Math.hypot(track.vx, track.vy) / KN;
  const aspect = norm360(trueBearing + 180 - course);
  const ownSpeed = Math.hypot(own.vx, own.vy) / KN;
  const rvx = track.vx - own.vx;
  const rvy = track.vy - own.vy;
  const { tcpa, dcpa } = cpa(dx, dy, rvx, rvy);
  const tc = Math.max(tcpa, 0);
  const acquired = track.age >= p.acquisitionS && track.status !== "acquiring" && track.status !== "tentative";
  const risk = acquired ? riskLevel(tcpa, dcpa, range, p) : "none";
  const cls = acquired
    ? classify(relBearing, aspect, ownSpeed, speed, inSight)
    : { encounter: "none" as Encounter, reason: `Acquiring track — ARPA vector valid after ${p.acquisitionS} s (${Math.floor(track.age)} s).` };
  return {
    id,
    range,
    trueBearing,
    relBearing,
    aspect,
    course,
    speed,
    tcpa,
    dcpa,
    cpaOs: { x: own.x + own.vx * tc, y: own.y + own.vy * tc },
    cpaTarget: { x: track.x + track.vx * tc, y: track.y + track.vy * tc },
    acquired,
    risk,
    riskOfCollision: acquired && tcpa > 0 && (risk === "medium" || risk === "high" || risk === "critical"),
    inSight,
    encounter: cls.encounter,
    role: RULES[cls.encounter].role,
    rule: RULES[cls.encounter].rule,
    reason: cls.reason,
    dcpaSigma: Math.hypot(track.posSigma, track.velSigma * tc),
    confidence: track.confidence,
    trackStatus: track.status,
    vesselId: track.vesselId,
  };
}

/** Which way own ship may alter for this target, per the applicable rule. */
export function sideConstraints(a: TargetAssessment): { starboard: boolean; port: boolean; note: string } {
  const rb = a.relBearing;
  switch (a.encounter) {
    case "head-on":
      return { starboard: true, port: false, note: "Rule 14(a): alter to starboard." };
    case "crossing-give-way":
      return { starboard: true, port: false, note: "Rule 15: avoid crossing ahead — alter to starboard (or slow down), never to port." };
    case "crossing-stand-on":
      return { starboard: true, port: false, note: "Rule 17(c): do not alter to port for a vessel on own port side." };
    case "restricted-visibility":
      if (rb < 90 || rb > 270) return { starboard: true, port: false, note: "Rule 19(d)(i): avoid alteration to port for a vessel forward of the beam." };
      if (rb < 180) return { starboard: false, port: true, note: "Rule 19(d)(ii): avoid alteration towards a vessel abeam/abaft the beam (starboard side)." };
      return { starboard: true, port: false, note: "Rule 19(d)(ii): avoid alteration towards a vessel abeam/abaft the beam (port side)." };
    default:
      return { starboard: true, port: true, note: "Either side permitted; starboard preferred by good seamanship." };
  }
}

export interface Grade {
  verdict: "correct" | "acceptable" | "incorrect";
  notes: string[];
}

/** Grades a trainee decision against the rule set and the predicted outcome of that decision. */
export function gradeDecision(
  category: ActionCategory,
  delta: number,
  predictedMinSep: number,
  targets: TargetAssessment[],
  stage: "initial" | "stand-on-action",
  p: SimParams,
): Grade {
  const notes: string[] = [];
  const safe = p.safeDcpaNm * NM;
  const allStandOn = targets.every((a) => a.role === "stand-on");
  if (stage === "initial" && allStandOn) {
    if (category === "maintain") return { verdict: "correct", notes: ["Rule 17(a)(i): as stand-on vessel you keep your course and speed, while monitoring the give-way vessel."] };
    return {
      verdict: "incorrect",
      notes: ["Premature action by the stand-on vessel. Rule 17(a)(i) requires keeping course and speed; independent action is only permitted once it is apparent the give-way vessel is not acting (17(a)(ii))."],
    };
  }
  let verdict: Grade["verdict"] = "correct";
  if (category === "maintain") {
    notes.push(
      stage === "stand-on-action"
        ? "The give-way vessel is not acting and the situation is deteriorating: Rule 17(a)(ii) permits — and at close quarters 17(b) requires — action to avoid collision."
        : "As give-way vessel you must take early and substantial action to keep well clear (Rule 16).",
    );
    return { verdict: "incorrect", notes };
  }
  const usesPort = category.startsWith("port");
  const usesStbd = category.startsWith("starboard");
  for (const a of targets) {
    const c = sideConstraints(a);
    if ((usesPort && !c.port) || (usesStbd && !c.starboard)) {
      verdict = "incorrect";
      notes.push(c.note);
    }
  }
  if ((usesPort || usesStbd) && Math.abs(delta) < 30) {
    if (verdict === "correct") verdict = "acceptable";
    notes.push("Alterations under ~30° may not be readily apparent to another vessel observing visually or by radar (Rule 8(b)).");
  }
  if (predictedMinSep < safe) {
    verdict = "incorrect";
    notes.push(`Predicted minimum separation ${(predictedMinSep / NM).toFixed(2)} NM is below the ${p.safeDcpaNm.toFixed(1)} NM safe passing distance (Rule 8(d)).`);
  } else {
    notes.push(`Predicted minimum separation ${(predictedMinSep / NM).toFixed(2)} NM — passes at a safe distance (Rule 8(d)).`);
  }
  return { verdict, notes };
}
