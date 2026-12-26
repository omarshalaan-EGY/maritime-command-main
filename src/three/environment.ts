// Shared wave model (GPU ocean + CPU ship motion) and time-of-day/visibility palettes.
import { Color, Vector3 } from "three";
import type { Environment } from "@/engine/types";
import { NM, clamp } from "@/engine/math";

// [direction rad, wavelength m, relative amplitude, choppiness]
export const WAVES: [number, number, number, number][] = [
  [0.5, 120, 1.0, 0.6],
  [1.1, 68, 0.55, 0.5],
  [-0.2, 43, 0.33, 0.45],
  [1.7, 27, 0.2, 0.4],
  [0.2, 16, 0.1, 0.3],
];
export const SEA_STATE_AMP = [0.04, 0.18, 0.45, 0.9, 1.6, 2.6, 3.8];
export const FADE_NEAR = 1500;
export const FADE_FAR = 6000;
export const waveClock = { current: 0 };
/** Looking down from altitude crosses less of the surface haze layer than looking along the horizon. */
export const fogScale = (camY: number) => clamp(1 - (camY - 60) / 3000, 0.08, 1);

/** Wave height at world (x, z), matching the vertex shader (horizontal displacement ignored). */
export function waveHeight(x: number, z: number, t: number, amp: number, camDist: number) {
  const fade = 1 - smooth(FADE_NEAR, FADE_FAR, camDist);
  let h = 0;
  for (const [a, l, r] of WAVES) {
    const k = (2 * Math.PI) / l;
    const c = Math.sqrt(9.81 * k);
    h += amp * r * fade * Math.sin(k * (Math.cos(a) * x + Math.sin(a) * z) - c * t);
  }
  return h;
}
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface Palette {
  zenith: Color;
  horizon: Color;
  fog: Color;
  fogDensity: number;
  sunDir: Vector3;
  sunColor: Color;
  sunIntensity: number;
  hemiSky: Color;
  hemiGround: Color;
  hemiIntensity: number;
  waterDeep: Color;
  waterShallow: Color;
  stars: boolean;
  lightsOn: number; // nav-light emissive strength
  exposure: number;
}

const dir = (elevDeg: number, azDeg: number) => {
  const e = (elevDeg * Math.PI) / 180;
  const a = (azDeg * Math.PI) / 180;
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
};

const BASE = {
  day: { zenith: "#2a64a8", horizon: "#b4cee0", fog: "#a7b6c0", sun: dir(34, 140), sunColor: "#fff1dc", sunI: 2.6, hemiSky: "#cfe3f5", hemiGround: "#16384d", hemiI: 1.0, deep: "#021d2e", shallow: "#0c5566", stars: false, lights: 0.3, exposure: 0.9 },
  dusk: { zenith: "#1a2850", horizon: "#e48e57", fog: "#6e6670", sun: dir(3.5, 255), sunColor: "#ffad6b", sunI: 1.6, hemiSky: "#6d5f80", hemiGround: "#151822", hemiI: 0.55, deep: "#04121e", shallow: "#203a4a", stars: false, lights: 1.5, exposure: 1.0 },
  // moonlit night: bright enough to read silhouettes and a moon-glitter path on the water
  night: { zenith: "#030b1c", horizon: "#16283f", fog: "#0e1828", sun: dir(24, 200), sunColor: "#b9cbff", sunI: 0.75, hemiSky: "#2a3f66", hemiGround: "#050a12", hemiI: 0.5, deep: "#03101c", shallow: "#0b2a40", stars: true, lights: 4, exposure: 1.3 },
} as const;

export function palette(env: Environment): Palette {
  const b = BASE[env.timeOfDay];
  const visM = Math.max(env.visibilityNm, 0.05) * NM;
  // Koschmieder: contrast falls to 2% at the meteorological visibility.
  const fogDensity = 1.978 / visM;
  const murk = Math.pow(clamp(1 - env.visibilityNm / 4, 0, 1), 0.6);
  const fog = new Color(b.fog);
  return {
    zenith: new Color(b.zenith).lerp(fog, murk * 0.85),
    horizon: new Color(b.horizon).lerp(fog, Math.max(murk, 0.25)),
    fog: new Color(b.horizon).lerp(fog, Math.max(murk, 0.25)),
    fogDensity,
    sunDir: b.sun.clone(),
    sunColor: new Color(b.sunColor),
    sunIntensity: b.sunI * (1 - murk * 0.6),
    hemiSky: new Color(b.hemiSky),
    hemiGround: new Color(b.hemiGround),
    hemiIntensity: b.hemiI * (1 + murk * 0.3),
    waterDeep: new Color(b.deep),
    waterShallow: new Color(b.shallow),
    stars: b.stars && env.visibilityNm > 2,
    lightsOn: b.lights,
    exposure: b.exposure,
  };
}
