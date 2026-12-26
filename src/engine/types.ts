// Core simulation types. Units: metres (x = east, y = north), seconds, knots, degrees true.
import type { Motion, Observations, OwnEstimate, SensorConfig, SensorDiag, SensorState, TrackState, TrackStatus, TruthAssessment } from "./sensors/types";

export type * from "./sensors/types";

export type VesselType = "container" | "tanker" | "bulk" | "ferry" | "fishing" | "patrol" | "tug";

export interface VesselInit {
  id: string;
  name: string;
  type: VesselType;
  x: number;
  y: number;
  course: number;
  speed: number; // knots
  aisOff?: boolean; // "dark" vessel: no AIS transmissions, radar only
}

export interface VesselState {
  id: string;
  name: string;
  type: VesselType;
  own: boolean;
  x: number;
  y: number;
  heading: number;
  speed: number;
  orderedHeading: number;
  orderedSpeed: number;
  length: number;
  beam: number;
  aisOff?: boolean;
}

/** ARPA-style alpha-beta track of a target built from noisy radar plots. */
export interface Track {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number; // seconds since acquisition
}

export type RiskLevel = "none" | "low" | "medium" | "high" | "critical";

export type Encounter =
  | "none"
  | "head-on"
  | "crossing-give-way"
  | "crossing-stand-on"
  | "overtaking"
  | "being-overtaken"
  | "restricted-visibility";

export type Role = "give-way" | "stand-on" | "none";

export interface TargetAssessment {
  id: string;
  range: number; // m (tracked)
  trueBearing: number; // deg, from OS to target
  relBearing: number; // deg, 0..360 relative to OS heading
  aspect: number; // deg, 0..360: bearing of OS relative to target's heading
  course: number; // tracked COG
  speed: number; // tracked SOG, knots
  tcpa: number; // s (negative = CPA already passed)
  dcpa: number; // m
  cpaOs: { x: number; y: number };
  cpaTarget: { x: number; y: number };
  acquired: boolean; // track established (ARPA acquisition time elapsed)
  risk: RiskLevel;
  riskOfCollision: boolean;
  inSight: boolean;
  encounter: Encounter;
  role: Role;
  rule: string;
  reason: string;
  dcpaSigma: number; // 1σ uncertainty of DCPA from track covariance, m
  confidence: number; // track confidence 0..1
  trackStatus: TrackStatus;
  vesselId: string | null; // ground-truth link (evaluation/instructor only)
}

export type ControlMode = "autonomous" | "manual" | "challenge";

export type NavMode = "transit" | "stand-on" | "avoiding" | "resuming" | "manual";

export type ActionCategory = "maintain" | "starboard" | "port" | "speed" | "starboard+speed" | "port+speed";

export interface Recommendation {
  category: ActionCategory;
  course: number;
  speed: number;
  delta: number; // + starboard / - port, degrees
  summary: string;
  rule: string;
  rationale: string[];
  predictedMinSep: number; // m, from forward simulation
  feasible: boolean;
  targetIds: string[];
}

export interface ActiveManeuver {
  course: number;
  speed: number;
  startedAt: number;
  targetIds: string[];
  source: "autonomous" | "trainee" | "manual";
  summary: string;
}

export interface PendingChallenge {
  key: string;
  t: number;
  targetIds: string[];
  stage: "initial" | "stand-on-action";
  situation: string;
  recommendation: Recommendation;
}

export interface NavState {
  control: ControlMode;
  mode: NavMode;
  baseCourse: number;
  baseSpeed: number;
  maneuver: ActiveManeuver | null;
  recommendation: Recommendation | null;
  locks: Record<string, { encounter: Encounter; reason: string; t: number }>; // Rule 13(d): classification persists until past and clear
  lastPlanT: number;
  challenge: PendingChallenge | null;
  challenged: string[];
  notified: string[];
}

export interface Snapshot {
  t: number;
  vessels: VesselState[]; // ground truth
  sensors: SensorState; // noise-process states
  obs: Observations; // raw sensor observations
  own: OwnEstimate; // filtered own-ship estimate
  tracks: Record<string, TrackState>; // filtered target tracks
  diag: SensorDiag[];
  motion: Motion;
  truth: Record<string, TruthAssessment>; // true CPA/risk per vessel (evaluation only)
  assessments: TargetAssessment[]; // built only from estimates
  nav: NavState;
  trueRange: Record<string, number>;
  minRange: Record<string, { range: number; t: number }>;
  closing: Record<string, boolean>;
  collided: string[];
}

export type EventKind =
  | "info"
  | "acquire"
  | "risk"
  | "classify"
  | "decision"
  | "maneuver"
  | "resume"
  | "clear"
  | "warning"
  | "collision"
  | "cpa"
  | "challenge"
  | "command"
  | "sensor";

export interface SimEvent {
  t: number;
  kind: EventKind;
  title: string;
  detail?: string;
  targetId?: string;
  rule?: string;
}

export type Command =
  | { t: number; kind: "helm"; course?: number; speed?: number }
  | { t: number; kind: "control"; control: ControlMode }
  | { t: number; kind: "maneuver"; course: number; speed: number; category: ActionCategory; label: string }
  | { t: number; kind: "spawn"; vessel: VesselInit };

export interface SimParams {
  safeDcpaNm: number;
  tcpaLimitMin: number;
  acquisitionS: number;
  standOnActionMin: number; // Rule 17(a)(ii) trigger
  rotDegPerS: number; // own ship rate of turn
  accelKnPerS: number;
  seed: number;
  control: ControlMode;
}

export type TimeOfDay = "day" | "dusk" | "night";

export interface Environment {
  timeOfDay: TimeOfDay;
  seaState: number; // Douglas 0..6
  visibilityNm: number;
  windKn: number;
  rain: number; // 0..1 (1 ≙ 25 mm/h)
}

export type EncounterType = "baseline" | "crossing" | "crossing-stand-on" | "overtaking" | "head-on" | "multi" | "restricted" | "strait" | "sensor" | "custom";

export interface Scenario {
  id: string;
  name: string;
  description: string;
  encounter: EncounterType;
  duration: number; // s
  vessels: VesselInit[]; // vessels[0] is own ship
  params: SimParams;
  env: Environment;
  sensors: SensorConfig;
  briefing?: { sensors: string; observe: string; unreliable: string; effect: string };
  chart?: "dover"; // visual chart overlay (coastline, TSS); not used by the engine
}
