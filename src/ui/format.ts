import { NM, norm360, toLatLon } from "@/engine/math";
import type { RiskLevel } from "@/engine/types";

export const RISK_COLOR: Record<RiskLevel, string> = {
  none: "#5f7d99",
  low: "#3fd18b",
  medium: "#f5c542",
  high: "#ff8a3d",
  critical: "#ff3b5c",
};

export const RISK_LABEL: Record<RiskLevel, string> = { none: "NO RISK", low: "LOW", medium: "MEDIUM", high: "HIGH", critical: "CRITICAL" };

export const deg3 = (d: number) => `${Math.round(norm360(d)) % 360}`.padStart(3, "0") + "°";
export const nm = (m: number, dp = 2) => (m / NM).toFixed(dp);
export const clock = (t: number) => {
  const s = Math.max(0, Math.floor(t));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
export const mmss = (t: number) => {
  const s = Math.abs(Math.round(t));
  return `${t < 0 ? "-" : ""}${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const dm = (v: number, pos: string, neg: string, w: number) => {
  const a = Math.abs(v);
  const d = Math.floor(a);
  return `${String(d).padStart(w, "0")}°${((a - d) * 60).toFixed(2).padStart(5, "0")}′${v >= 0 ? pos : neg}`;
};
export const latlon = (x: number, y: number) => {
  const { lat, lon } = toLatLon(x, y);
  return { lat: dm(lat, "N", "S", 2), lon: dm(lon, "E", "W", 3) };
};
export const relSide = (rel: number) => {
  const r = norm360(rel);
  if (r < 5 || r > 355) return "dead ahead";
  if (r < 67.5) return "starboard bow";
  if (r < 112.5) return "starboard beam";
  if (r < 175) return "starboard quarter";
  if (r <= 185) return "astern";
  if (r < 247.5) return "port quarter";
  if (r < 292.5) return "port beam";
  return "port bow";
};
