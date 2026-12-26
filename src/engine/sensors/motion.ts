// Deterministic own-ship motion model used to drive sensor degradation (not hydrodynamics).
import { KN, VESSEL_SPECS, clamp, norm180, rad } from "../math";
import type { Environment, VesselState } from "../types";
import type { Motion } from "./types";

/** Significant wave height per Douglas sea state (m, band mid-points). */
export const HS = [0, 0.1, 0.4, 1.0, 2.0, 3.5, 5.0];
/** Waves and wind are modelled as coming from 030° (assumption, see README). */
export const WAVE_FROM = 30;

export function shipMotion(t: number, v: VesselState, prev: VesselState | null, env: Environment, motionLevel: number, dt: number): Motion {
  const spec = VESSEL_SPECS[v.type];
  const m = 2 * motionLevel; // 0.5 → realistic response
  const hs = HS[clamp(Math.round(env.seaState), 0, 6)] + Math.max(0, env.windKn - 25) * 0.03;
  const mu = rad(WAVE_FROM - v.heading);
  const rot = prev ? norm180(v.heading - prev.heading) / dt : 0;
  const accel = prev ? ((v.speed - prev.speed) * KN) / dt : 0;
  const rollAmp = m * hs * 2.0 * Math.abs(Math.sin(mu)) * Math.sqrt(30 / spec.beam);
  const pitchAmp = m * hs * 0.8 * Math.abs(Math.cos(mu)) * Math.sqrt(150 / spec.length);
  const heaveAmp = m * hs * 0.35;
  const tr = clamp((0.8 * spec.beam) / Math.sqrt(1.2), 5, 22);
  const tp = clamp(0.55 * Math.sqrt(spec.length), 3, 10);
  // steady-turn heel is outward (turning to starboard heels to port)
  const heel = m > 0 ? clamp(-v.speed * KN * rot * 0.25, -6, 6) : 0;
  return {
    roll: rollAmp * Math.sin((2 * Math.PI * t) / tr) + heel,
    pitch: pitchAmp * Math.sin((2 * Math.PI * t) / tp + 1.1),
    heave: heaveAmp * Math.sin((2 * Math.PI * t) / (tp * 1.15) + 0.4),
    rollAmp,
    pitchAmp,
    hs,
    rot,
    accel,
  };
}
