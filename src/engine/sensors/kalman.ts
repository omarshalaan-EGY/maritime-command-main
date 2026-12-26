// Minimal constant-velocity Kalman filter on [x, y, vx, vy] with a 4×4 row-major covariance.

export const P0 = (posVar: number, velVar: number) => [posVar, 0, 0, 0, 0, posVar, 0, 0, 0, 0, velVar, 0, 0, 0, 0, velVar];

/** Predict with white-acceleration process noise of spectral density q (m²/s³). */
export function predict(x: number[], P: number[], dt: number, q: number) {
  const nx = [x[0] + x[2] * dt, x[1] + x[3] * dt, x[2], x[3]];
  // F P Fᵀ for F = [[I, dt·I], [0, I]]
  const p = (r: number, c: number) => P[r * 4 + c];
  const N = new Array(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      const a = p(r, c) + (r < 2 ? dt * p(r + 2, c) : 0);
      const b = c < 2 ? p(r, c + 2) + (r < 2 ? dt * p(r + 2, c + 2) : 0) : 0;
      N[r * 4 + c] = a + dt * b;
    }
  const q4 = (q * dt ** 3) / 3;
  const q2 = (q * dt ** 2) / 2;
  const q1 = q * dt;
  N[0] += q4;
  N[5] += q4;
  N[10] += q1;
  N[15] += q1;
  N[2] += q2;
  N[8] += q2;
  N[7] += q2;
  N[13] += q2;
  return { x: nx, P: N };
}

/**
 * Update with a 2-D measurement of state components (i, i+1) — position (0) or velocity (2) —
 * and covariance R = [[r00, r01], [r01, r11]]. Returns the squared Mahalanobis innovation.
 */
export function update(x: number[], P: number[], i: 0 | 2, z: [number, number], R: [number, number, number]) {
  const y0 = z[0] - x[i];
  const y1 = z[1] - x[i + 1];
  const s00 = P[i * 4 + i] + R[0];
  const s01 = P[i * 4 + i + 1] + R[1];
  const s11 = P[(i + 1) * 4 + i + 1] + R[2];
  const det = s00 * s11 - s01 * s01;
  if (!(det > 1e-12)) return { x, P, d2: Infinity };
  const i00 = s11 / det;
  const i01 = -s01 / det;
  const i11 = s00 / det;
  const d2 = y0 * (i00 * y0 + i01 * y1) + y1 * (i01 * y0 + i11 * y1);
  // K = P Hᵀ S⁻¹ (4×2)
  const K: number[] = [];
  for (let r = 0; r < 4; r++) {
    const a = P[r * 4 + i];
    const b = P[r * 4 + i + 1];
    K.push(a * i00 + b * i01, a * i01 + b * i11);
  }
  const nx = x.map((v, r) => v + K[r * 2] * y0 + K[r * 2 + 1] * y1);
  const NP = P.slice();
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) NP[r * 4 + c] = P[r * 4 + c] - (K[r * 2] * P[i * 4 + c] + K[r * 2 + 1] * P[(i + 1) * 4 + c]);
  // symmetrise against round-off
  for (let r = 0; r < 4; r++)
    for (let c = r + 1; c < 4; c++) {
      const m = (NP[r * 4 + c] + NP[c * 4 + r]) / 2;
      NP[r * 4 + c] = m;
      NP[c * 4 + r] = m;
    }
  return { x: nx, P: NP, d2 };
}

/** Polar (range/bearing) measurement covariance in east/north metres. */
export function polarCov(range: number, bearingDeg: number, sr: number, sbDeg: number): [number, number, number] {
  const b = (bearingDeg * Math.PI) / 180;
  const ux = Math.sin(b), uy = Math.cos(b); // radial
  const wx = Math.cos(b), wy = -Math.sin(b); // tangential
  const rr = sr * sr + 1;
  const tt = (range * (sbDeg * Math.PI) / 180) ** 2 + 1;
  return [rr * ux * ux + tt * wx * wx, rr * ux * uy + tt * wx * wy, rr * uy * uy + tt * wy * wy];
}

export const posSigma = (P: number[]) => Math.sqrt(Math.max(0, (P[0] + P[5]) / 2));
export const velSigma = (P: number[]) => Math.sqrt(Math.max(0, (P[10] + P[15]) / 2));
