// Simplified Dover Strait traffic separation scheme (visual chart + scenario layout; not a navigational chart).
// Local frame: own-ship start at the origin in the centre of the north-east-bound lane.
import { NM, rad } from "./math";

export const TSS_AXIS = 40; // lane direction, degrees true
const ux = Math.sin(rad(TSS_AXIS));
const uy = Math.cos(rad(TSS_AXIS));
// "across" is positive towards the south-east (French side)
const nx = Math.cos(rad(TSS_AXIS));
const ny = -Math.sin(rad(TSS_AXIS));

/** Position (m) from along-lane and across-lane offsets in nautical miles. */
export const strait = (alongNm: number, acrossNm: number) => ({ x: (alongNm * ux + acrossNm * nx) * NM, y: (alongNm * uy + acrossNm * ny) * NM });

export const DOVER = {
  laneHalf: 1.25, // NM
  neLane: 0, // centre across-offsets, NM
  sepZone: -1.75,
  sepHalf: 0.5,
  swLane: -3.5,
  england: -9, // coastline across-offsets, NM
  france: 6.5,
  length: 26, // half-length drawn, NM
};
