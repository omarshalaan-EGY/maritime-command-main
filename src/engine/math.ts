import type { VesselType } from "./types";

export const NM = 1852;
export const KN = 1852 / 3600; // m/s per knot (Python used 0.51444)

export const rad = (d: number) => (d * Math.PI) / 180;
export const deg = (r: number) => (r * 180) / Math.PI;
export const norm360 = (a: number) => ((a % 360) + 360) % 360;
export const norm180 = (a: number) => {
  const b = norm360(a);
  return b > 180 ? b - 360 : b;
};
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const velocity = (course: number, speedKn: number) => ({
  vx: speedKn * KN * Math.sin(rad(course)),
  vy: speedKn * KN * Math.cos(rad(course)),
});

/** True bearing (0 = north, clockwise) of a displacement. */
export const bearingOf = (dx: number, dy: number) => norm360(deg(Math.atan2(dx, dy)));

/** Closest point of approach from relative position (target - own) and relative velocity (target - own). */
export function cpa(dx: number, dy: number, rvx: number, rvy: number) {
  const v2 = rvx * rvx + rvy * rvy;
  if (v2 < 1e-9) return { tcpa: 0, dcpa: Math.hypot(dx, dy) };
  const tcpa = -(dx * rvx + dy * rvy) / v2;
  return { tcpa, dcpa: Math.hypot(dx + rvx * tcpa, dy + rvy * tcpa) };
}

/** Deterministic PRNG (mulberry32). State is a uint32 stored in each snapshot. */
export function nextRandom(state: number): [number, number] {
  const s = (state + 0x6d2b79f5) >>> 0;
  let r = Math.imul(s ^ (s >>> 15), 1 | s);
  r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
  return [((r ^ (r >>> 14)) >>> 0) / 4294967296, s];
}

/** Standard normal sample (Box–Muller). */
export function gaussian(state: number): [number, number] {
  const [u1, s1] = nextRandom(state);
  const [u2, s2] = nextRandom(s1);
  return [Math.sqrt(-2 * Math.log(Math.max(u1, 1e-12))) * Math.cos(2 * Math.PI * u2), s2];
}

// mast: radar/GNSS antenna height above waterline (m); rcs: radar cross-section (dBsm)
export const VESSEL_SPECS: Record<VesselType, { label: string; length: number; beam: number; typicalSpeed: number; mast: number; rcs: number }> = {
  container: { label: "Container Ship", length: 180, beam: 28, typicalSpeed: 16, mast: 40, rcs: 40 },
  tanker: { label: "Crude Tanker", length: 240, beam: 42, typicalSpeed: 13, mast: 42, rcs: 42 },
  bulk: { label: "Bulk Carrier", length: 190, beam: 32, typicalSpeed: 12, mast: 38, rcs: 40 },
  ferry: { label: "Ro-Pax Ferry", length: 160, beam: 26, typicalSpeed: 20, mast: 40, rcs: 38 },
  fishing: { label: "Fishing Vessel", length: 38, beam: 9, typicalSpeed: 8, mast: 12, rcs: 20 },
  patrol: { label: "Patrol Vessel", length: 80, beam: 12, typicalSpeed: 22, mast: 22, rcs: 24 },
  tug: { label: "Harbour Tug", length: 32, beam: 11, typicalSpeed: 10, mast: 14, rcs: 18 },
};

// Display-only geodetic reference (Dover Strait) for lat/lon readouts of the local plane.
export const ORIGIN = { lat: 51.0, lon: 1.5 };
export function toLatLon(x: number, y: number) {
  const lat = ORIGIN.lat + y / 111320;
  const lon = ORIGIN.lon + x / (111320 * Math.cos(rad(ORIGIN.lat)));
  return { lat, lon };
}
