// Sensor-layer types. Ground truth lives in Snapshot.vessels; everything here is either a raw
// observation, a noise-process state, or a filtered estimate built only from observations.

export type SensorStatus = "NOMINAL" | "DEGRADED" | "UNRELIABLE" | "LOST";

export type PositionProfile = "normal" | "moderate" | "high" | "severe" | "extreme" | "custom";

export type Channel =
  | "radarNoise"
  | "seaClutter"
  | "rainClutter"
  | "falseTargets"
  | "missedDetections"
  | "gnss"
  | "jamming"
  | "spoofing"
  | "gyroDrift"
  | "compassDeviation"
  | "speedLog"
  | "rotSensor"
  | "dropouts"
  | "vesselMotion";

export type SensorPresetId = "clear" | "normal" | "moderate" | "heavy-weather" | "severe" | "gnss-outage" | "radar-degradation" | "multi-failure" | "custom";

export interface SensorConfig {
  preset: SensorPresetId;
  intensity: number; // overall multiplier 0..2 applied to every channel level
  positionProfile: PositionProfile;
  positionMaxNm: number; // used by the custom profile, ≤ 3 NM
  targetTracking: "fused" | "radar" | "ais";
  ownPositioning: "fused" | "gnss" | "dr";
  channels: Record<Channel, { on: boolean; level: number }>; // level 0..1
  radarQuality: number; // 0..1, 1 = high-end radar with good STC/FTC processing
  gnssObstruction: number; // 0..1, antenna sky-view masking by masts/superstructure
  failures: { radar: boolean; gyro: boolean; log: boolean }; // forced failures (instructor/threat console)
}

/** Composite 2-D GNSS position-error process (metres). */
export interface GnssErrorState {
  bx: number; // slowly varying bias (Gauss–Markov)
  by: number;
  wx: number; // random-walk drift (weakly mean-reverting)
  wy: number;
  ax: number; // temporally correlated (AR(1), multipath-like)
  ay: number;
  jx: number; // decaying offset from a sudden jump
  jy: number;
  sx: number; // synthetic spoofing offset (training model only)
  sy: number;
  degraded: boolean; // intermittent degradation (Markov)
  outage: boolean; // complete loss of fix (Markov / jamming)
  reacqUntil: number; // reacquisition period after an outage
  lastFix: number;
}

export interface FalseEcho {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  until: number;
  kind: "sea" | "rain";
}

export interface SensorState {
  rng: Record<string, number>; // independent deterministic streams per sensor
  ownGnss: GnssErrorState;
  aisGnss: Record<string, GnssErrorState>;
  gyro: { bias: number; drift: number; ballistic: number; failedUntil: number; lastOk: number };
  compass: { coef: [number, number, number, number, number]; lastOk: number };
  log: { bias: number; value: number; failedUntil: number; lastOk: number };
  rot: { bias: number; value: number; failedUntil: number; lastOk: number };
  radar: { failedUntil: number; lastOk: number };
  echoes: FalseEcho[];
  fade: Record<string, number>; // correlated target fading (dB) per echo source
  echoSeq: number;
  gnssRejects: number;
}

export interface Motion {
  roll: number; // deg, + = starboard down
  pitch: number; // deg, + = bow up
  heave: number; // m
  rollAmp: number;
  pitchAmp: number;
  hs: number; // significant wave height, m
  rot: number; // true rate of turn, deg/s
  accel: number; // true longitudinal acceleration, m/s²
}

export interface RadarPlot {
  src: string; // echo source (vessel id or false-echo id) — used only for data association, see README
  x: number; // absolute position computed from own-ship estimate + measured range/bearing
  y: number;
  range: number; // measured, m
  bearing: number; // measured true bearing, deg
  sr: number; // 1σ range error, m
  sb: number; // 1σ bearing error, deg
}

export interface AisReport {
  id: string;
  x: number;
  y: number;
  sog: number;
  cog: number;
  sigma: number; // receiver-reported accuracy (not the real error)
}

export interface Observations {
  gnss: { x: number; y: number; sigma: number } | null;
  gnssErr: { x: number; y: number }; // raw − truth (instructor/evaluation only)
  gyro: number | null;
  magnetic: number;
  heading: number; // heading actually used by the bridge (gyro, else magnetic)
  headingSource: "gyro" | "magnetic" | "dead";
  headingErr: number; // used − true, deg (instructor/evaluation only)
  log: number | null;
  rot: number | null;
  radarUp: boolean;
  plots: RadarPlot[];
  clutter: [number, number][]; // raw clutter returns, metres relative to own ship (display)
  ais: AisReport[];
  pd: Record<string, number>; // radar detection probability per echo source this sweep
}

export interface OwnEstimate {
  x: number;
  y: number;
  vx: number;
  vy: number;
  P: number[]; // 4×4 covariance, row-major
  heading: number; // measured
  speed: number; // estimated speed over ground, kn
  rot: number | null;
  posSigma: number;
  mode: "fused" | "gnss" | "dr";
}

export type TrackStatus = "tentative" | "acquiring" | "tracking" | "coasting" | "lost";

export interface TrackState {
  x: number; // absolute estimate = own estimate + relative position (display/assessment)
  y: number;
  rx: number; // filter state: position relative to own ship (radar measures this directly)
  ry: number;
  vx: number;
  vy: number;
  age: number; // seconds since track initiation
  P: number[];
  status: TrackStatus;
  hits: number;
  firstSeen: number;
  lastSeen: number;
  vesselId: string | null; // ground-truth link for evaluation; null for clutter-born tracks
  posSigma: number;
  velSigma: number;
  confidence: number; // 0..1
}

export interface SensorDiag {
  key: "gnss" | "gyro" | "compass" | "log" | "rot" | "radar" | "ais";
  name: string;
  status: SensorStatus;
  accuracy: string; // receiver/sensor-estimated 1σ
  actualError: string; // truth comparison (instructor)
  bias: string;
  noise: string;
  quality: number; // 0..1 signal quality
  confidence: number; // 0..1 detection / measurement confidence
  lastObs: number; // sim time of last good observation (-1 = never)
  source: string; // current degradation source(s)
}

export interface TruthAssessment {
  dcpa: number;
  tcpa: number;
  risk: boolean;
}
