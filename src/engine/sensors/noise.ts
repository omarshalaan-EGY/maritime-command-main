// Noise generation, independent of any filtering. Every stream is a deterministic PRNG whose state is
// stored in the snapshot; each step draws a fixed number of samples so toggling a channel never
// reshuffles another sensor's realisation.
import { clamp, gaussian, nextRandom } from "../math";
import type { GnssErrorState } from "./types";

export class Stream {
  constructor(public s: number) {}
  u() {
    const [v, n] = nextRandom(this.s);
    this.s = n;
    return v;
  }
  n() {
    const [v, n] = gaussian(this.s);
    this.s = n;
    return v;
  }
  /** Poisson sample (Knuth), λ small. */
  poisson(lambda: number, cap = 60) {
    const L = Math.exp(-Math.min(lambda, 40));
    let k = 0;
    let p = this.u();
    while (p > L && k < cap) {
      k++;
      p *= this.u();
    }
    return k;
  }
}

/** FNV-1a hash → independent stream seed per sensor name. */
export function streamSeed(seed: number, name: string) {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** First-order Gauss–Markov step with stationary σ and time constant τ. */
export const gaussMarkov = (x: number, sigma: number, tau: number, dt: number, n: number) => x * Math.exp(-dt / tau) + sigma * Math.sqrt(1 - Math.exp((-2 * dt) / tau)) * n;

export const newGnssError = (): GnssErrorState => ({ bx: 0, by: 0, wx: 0, wy: 0, ax: 0, ay: 0, jx: 0, jy: 0, sx: 0, sy: 0, degraded: false, outage: false, reacqUntil: -1, lastFix: 0 });

export interface GnssDrivers {
  t: number;
  dt: number;
  level: number; // GNSS degradation 0..1.5
  maxM: number; // hard error bound for the profile
  jamming: number; // 0..1.5
  spoofing: number; // 0..1.5 (own ship only)
  dropouts: number;
  obstruction: number; // effective sky-view masking incl. motion
}

/**
 * Advance a composite GNSS error process. Components: white measurement noise, slowly varying bias,
 * random-walk drift, AR(1) correlated (multipath-like) noise, sudden decaying jumps, intermittent
 * degradation, complete outages with reacquisition, and an optional synthetic spoofing offset.
 * The returned error is radially clamped to `maxM` (≤ 3 NM).
 */
export function stepGnssError(e: GnssErrorState, d: GnssDrivers, r: Stream) {
  const n = Array.from({ length: 12 }, () => r.n());
  const u = Array.from({ length: 6 }, () => r.u());
  const L = d.level;
  const M = d.maxM;
  const s = { ...e };
  s.bx = gaussMarkov(e.bx, 0.22 * M * L, 900, d.dt, n[0]);
  s.by = gaussMarkov(e.by, 0.22 * M * L, 900, d.dt, n[1]);
  s.wx = e.wx * Math.exp(-d.dt / 3600) + 0.006 * M * L * Math.sqrt(d.dt) * n[2];
  s.wy = e.wy * Math.exp(-d.dt / 3600) + 0.006 * M * L * Math.sqrt(d.dt) * n[3];
  s.ax = gaussMarkov(e.ax, 0.12 * M * L * (1 + d.obstruction), 25, d.dt, n[4]);
  s.ay = gaussMarkov(e.ay, 0.12 * M * L * (1 + d.obstruction), 25, d.dt, n[5]);
  s.jx = e.jx * Math.exp(-d.dt / 90);
  s.jy = e.jy * Math.exp(-d.dt / 90);
  if (u[0] < (L * d.dt) / 900) {
    const mag = (0.3 + 0.5 * u[1]) * M;
    const ang = u[2] * 2 * Math.PI;
    s.jx += mag * Math.sin(ang);
    s.jy += mag * Math.cos(ang);
  }
  // intermittent degradation (two-state Markov), more likely with antenna masking
  s.degraded = e.degraded ? u[3] > 0.04 : u[3] < 0.0015 * L * (1 + 3 * d.obstruction);
  // outages: jamming drives loss of fix; dropouts add random outages
  const jamOut = d.jamming >= 0.7 || (d.jamming > 0 && u[4] < 0.02 * d.jamming * d.jamming);
  const wasOut = e.outage;
  s.outage = jamOut || (e.outage ? u[5] > 0.02 : u[5] < 0.0006 * d.dropouts + 0.0002 * L);
  if (wasOut && !s.outage) s.reacqUntil = d.t + 30;
  // synthetic spoofing: slow ramp to a fixed seeded direction; receiver quality still looks healthy
  if (d.spoofing > 0) {
    const ang = SPOOF_BEARING;
    s.sx = clamp(e.sx + 1.5 * d.spoofing * Math.sin(ang) * d.dt, -M, M);
    s.sy = clamp(e.sy + 1.5 * d.spoofing * Math.cos(ang) * d.dt, -M, M);
  } else {
    s.sx = e.sx * Math.exp(-d.dt / 60);
    s.sy = e.sy * Math.exp(-d.dt / 60);
  }
  const mult = (s.degraded ? 3 : 1) * (d.t < s.reacqUntil ? 4 : 1) * (1 + 4 * d.jamming);
  const white = 0.05 * M * L * mult;
  let ex = s.bx + s.wx + s.ax + s.jx + s.sx + white * n[6];
  let ey = s.by + s.wy + s.ay + s.jy + s.sy + white * n[7];
  const mag = Math.hypot(ex, ey);
  if (mag > M && mag > 0) {
    ex *= M / mag;
    ey *= M / mag;
  }
  if (!s.outage) s.lastFix = d.t;
  // receiver-reported 1σ: reflects noise, multipath and degradation it can sense — not bias, jumps or spoofing
  const reported = Math.max(3, (white + 0.6 * 0.12 * M * L * (1 + d.obstruction)) * 1.3 + 4) * (s.degraded ? 2 : 1);
  return { state: s, ex, ey, reported, white };
}

// Synthetic offset direction (060°). A training abstraction, not a model of any real interference technique.
const SPOOF_BEARING = Math.PI / 3;
