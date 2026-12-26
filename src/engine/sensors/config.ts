import { NM, clamp } from "../math";
import type { Environment } from "../types";
import type { Channel, PositionProfile, SensorConfig, SensorPresetId } from "./types";

export const MAX_POSITION_ERROR_NM = 3;
export const MAX_POSITION_ERROR_M = MAX_POSITION_ERROR_NM * NM; // 5 556 m

export const POSITION_PROFILES: Record<Exclude<PositionProfile, "custom">, number> = {
  normal: 0.05,
  moderate: 0.25,
  high: 0.5,
  severe: 1.0,
  extreme: 3.0,
};

/** Hard upper bound on the GNSS position error for a config, metres (never above 3 NM). */
export function positionLimitM(cfg: SensorConfig) {
  const nm = cfg.positionProfile === "custom" ? cfg.positionMaxNm : POSITION_PROFILES[cfg.positionProfile];
  return clamp(nm, 0, MAX_POSITION_ERROR_NM) * NM;
}

/** Effective 0..1.5 level of a channel after the overall intensity multiplier; 0 when disabled. */
export const lvl = (cfg: SensorConfig, c: Channel) => (cfg.channels[c].on ? clamp(cfg.channels[c].level * cfg.intensity, 0, 1.5) : 0);

export const CHANNELS: { key: Channel; label: string; group: "Radar" | "GNSS" | "Heading" | "Motion & logs"; hint: string }[] = [
  { key: "radarNoise", label: "Radar noise", group: "Radar", hint: "Range/bearing measurement error and background noise" },
  { key: "seaClutter", label: "Sea clutter", group: "Radar", hint: "Wave returns near own ship; grows with sea state and wind" },
  { key: "rainClutter", label: "Rain clutter", group: "Radar", hint: "Precipitation returns and attenuation; grows with rain rate" },
  { key: "falseTargets", label: "False targets", group: "Radar", hint: "Persistent clutter echoes that can form false tracks" },
  { key: "missedDetections", label: "Missed detections", group: "Radar", hint: "SNR-based detection probability (off = perfect detection)" },
  { key: "gnss", label: "GNSS degradation", group: "GNSS", hint: "Noise, bias, drift, multipath, jumps, degradation, outages" },
  { key: "jamming", label: "Jamming (simulated)", group: "GNSS", hint: "Synthetic loss of signal-to-noise and loss of fix" },
  { key: "spoofing", label: "Spoofing (simulated)", group: "GNSS", hint: "Synthetic erroneous positions with healthy-looking quality" },
  { key: "gyroDrift", label: "Gyrocompass drift", group: "Heading", hint: "Bias, drift, noise, speed and ballistic errors" },
  { key: "compassDeviation", label: "Magnetic deviation", group: "Heading", hint: "Heading-dependent deviation curve and compass swing" },
  { key: "speedLog", label: "Speed log error", group: "Motion & logs", hint: "Bias, noise, fluctuation, lag" },
  { key: "rotSensor", label: "Rate-of-turn error", group: "Motion & logs", hint: "Noise, bias, lag" },
  { key: "dropouts", label: "Sensor dropouts", group: "Motion & logs", hint: "Probability of temporary sensor failure" },
  { key: "vesselMotion", label: "Vessel motion", group: "Motion & logs", hint: "Roll/pitch/heave intensity (0.5 = realistic) and its effect on sensors" },
];

const ch = (levels: Partial<Record<Channel, number>>): SensorConfig["channels"] =>
  Object.fromEntries(CHANNELS.map(({ key }) => [key, { on: (levels[key] ?? 0) > 0, level: levels[key] ?? 0.3 }])) as SensorConfig["channels"];

const base = (preset: SensorPresetId, levels: Partial<Record<Channel, number>>, extra: Partial<SensorConfig> = {}): SensorConfig => ({
  preset,
  intensity: 1,
  positionProfile: "normal",
  positionMaxNm: 1,
  targetTracking: "fused",
  ownPositioning: "fused",
  channels: ch(levels),
  radarQuality: 0.7,
  gnssObstruction: 0.2,
  failures: { radar: false, gyro: false, log: false },
  ...extra,
});

export const SENSOR_PRESETS: Record<Exclude<SensorPresetId, "custom">, { label: string; blurb: string; config: () => SensorConfig; env?: Partial<Environment> }> = {
  clear: { label: "Clear Conditions", blurb: "Ideal sensors, no interference — estimates equal ground truth.", config: () => base("clear", {}) },
  normal: {
    label: "Normal Operations",
    blurb: "Typical well-maintained bridge equipment in moderate weather.",
    config: () => base("normal", { radarNoise: 0.25, seaClutter: 0.2, missedDetections: 0.3, gnss: 0.3, gyroDrift: 0.15, compassDeviation: 0.3, speedLog: 0.2, rotSensor: 0.2, dropouts: 0.05, vesselMotion: 0.5 }),
  },
  moderate: {
    label: "Moderate Degradation",
    blurb: "Ageing sensors and some interference; tracks are noisier and occasionally coast.",
    config: () =>
      base("moderate", { radarNoise: 0.5, seaClutter: 0.45, rainClutter: 0.3, falseTargets: 0.3, missedDetections: 0.5, gnss: 0.6, gyroDrift: 0.4, compassDeviation: 0.5, speedLog: 0.4, rotSensor: 0.4, dropouts: 0.2, vesselMotion: 0.6 }, { positionProfile: "moderate" }),
  },
  "heavy-weather": {
    label: "Heavy Weather",
    blurb: "Sea state 6, 45 kn wind and heavy rain: strong clutter, large ship motion, small targets fade.",
    config: () =>
      base("heavy-weather", { radarNoise: 0.5, seaClutter: 1, rainClutter: 0.9, falseTargets: 0.6, missedDetections: 0.9, gnss: 0.5, gyroDrift: 0.3, compassDeviation: 0.6, speedLog: 0.7, rotSensor: 0.5, dropouts: 0.15, vesselMotion: 0.9 }, { positionProfile: "moderate", gnssObstruction: 0.5 }),
    env: { seaState: 6, windKn: 45, rain: 0.8, visibilityNm: 2.5 },
  },
  severe: {
    label: "Severe Sensor Degradation",
    blurb: "Every sensor badly degraded; 1 NM GNSS error, unstable heading, noisy radar.",
    config: () =>
      base("severe", { radarNoise: 0.9, seaClutter: 0.7, rainClutter: 0.5, falseTargets: 0.7, missedDetections: 0.8, gnss: 1, gyroDrift: 0.8, compassDeviation: 0.8, speedLog: 0.8, rotSensor: 0.8, dropouts: 0.4, vesselMotion: 0.7 }, { positionProfile: "severe", radarQuality: 0.35 }),
  },
  "gnss-outage": {
    label: "GNSS Outage",
    blurb: "Simulated regional jamming: no GNSS fix for own ship or AIS targets; dead reckoning only.",
    config: () => base("gnss-outage", { radarNoise: 0.25, missedDetections: 0.3, gnss: 0.6, jamming: 1, gyroDrift: 0.2, compassDeviation: 0.3, speedLog: 0.3, rotSensor: 0.2, vesselMotion: 0.5 }, { positionProfile: "high" }),
  },
  "radar-degradation": {
    label: "Radar Degradation",
    blurb: "Poor radar: heavy noise, clutter and false targets, frequent missed detections.",
    config: () => base("radar-degradation", { radarNoise: 1, seaClutter: 0.9, rainClutter: 0.7, falseTargets: 1, missedDetections: 1, gnss: 0.3, gyroDrift: 0.15, speedLog: 0.2, dropouts: 0.3, vesselMotion: 0.5 }, { radarQuality: 0.2, targetTracking: "radar" }),
  },
  "multi-failure": {
    label: "Multi-Sensor Failure",
    blurb: "Gyro, log and GNSS failing intermittently together with radar dropouts and spoofed positions.",
    config: () =>
      base("multi-failure", { radarNoise: 0.6, seaClutter: 0.5, falseTargets: 0.4, missedDetections: 0.6, gnss: 0.9, spoofing: 0.8, gyroDrift: 0.9, compassDeviation: 0.7, speedLog: 0.9, rotSensor: 0.9, dropouts: 1, vesselMotion: 0.6 }, { positionProfile: "severe" }),
  },
};

export const defaultSensors = () => SENSOR_PRESETS.normal.config();

export function normalizeConfig(c: SensorConfig): SensorConfig {
  return { ...c, failures: Object.assign({ radar: false, gyro: false, log: false }, c.failures), intensity: clamp(c.intensity, 0, 2), positionMaxNm: clamp(c.positionMaxNm, 0, MAX_POSITION_ERROR_NM), radarQuality: clamp(c.radarQuality, 0, 1), gnssObstruction: clamp(c.gnssObstruction, 0, 1) };
}

export const MAX_RAIN_MMH = 25; // env.rain 1.0 ≙ 25 mm/h (heavy rain)
