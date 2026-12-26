// Procedural lofted ship hull: stations from stern (s=0) to bow (s=1), local frame x = starboard, y = up, -z = forward.
import { BufferAttribute, BufferGeometry, Color } from "three";

export interface HullSpec {
  L: number;
  B: number;
  draft: number;
  freeboard: number;
  bowStart: number;
  sternStart: number;
  transom: number;
  flare: number;
  fullness: number;
  sheer: number;
  hull: string;
  boot: string;
  bottom: string;
}

const STATIONS = 44;

export function buildHull(h: HullSpec) {
  const half = h.B / 2;
  const hull = new Color(h.hull);
  const boot = new Color(h.boot);
  const bottom = new Color(h.bottom);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const deckPts: [number, number, number][] = []; // per station: half width, y, z

  // denser stations toward the bow
  const ss = Array.from({ length: STATIONS + 1 }, (_, i) => {
    const u = i / STATIONS;
    return u < 0.6 ? u : 0.6 + (1 - Math.pow(1 - (u - 0.6) / 0.4, 1.6)) * 0.4;
  });
  let P = 0;
  ss.forEach((s, si) => {
    let w = 1;
    let wl = 1;
    let n = h.fullness;
    if (s > h.bowStart) {
      const t = (s - h.bowStart) / (1 - h.bowStart);
      w = Math.max(Math.pow(1 - Math.pow(t, 2.2), 0.6), 0.01);
      wl = Math.max(w * (1 - 0.35 * t), 0.008);
      n = h.fullness - (h.fullness - 2) * t;
    } else if (s < h.sternStart) {
      const t = s / h.sternStart;
      w = h.transom + (1 - h.transom) * Math.sin((t * Math.PI) / 2);
      wl = w * (0.8 + 0.2 * t);
      n = 2.5 + (h.fullness - 2.5) * t;
    }
    const draft = s > 0.92 ? h.draft * (1 - 0.55 * ((s - 0.92) / 0.08)) : s < 0.06 ? h.draft * (0.55 + 0.45 * (s / 0.06)) : h.draft;
    const top = h.freeboard + h.sheer * Math.pow(Math.max(0, (s - 0.65) / 0.35), 2);
    const z = (0.5 - s) * h.L;
    const bootTop = Math.min(0.9, top * 0.4);
    const bootBot = -Math.min(0.5, draft * 0.3);
    const levels: [number, Color][] = [
      [top, hull],
      [(top + bootTop) / 2, hull],
      [bootTop + 0.01, hull],
      [bootTop, boot],
      [0, boot],
      [bootBot, boot],
      [bootBot - 0.01, bottom],
      [-draft * 0.55, bottom],
      [-draft * 0.85, bottom],
      [-draft * 0.97, bottom],
      [-draft, bottom],
    ];
    const hw = (y: number) => {
      if (y >= 0) return half * (wl + (w - wl) * Math.pow(y / top, 1 - h.flare));
      const f = Math.min(1, -y / draft);
      return half * wl * Math.pow(Math.max(0, 1 - Math.pow(f, n)), 1 / n);
    };
    const profile: [number, number, Color][] = [];
    for (const [y, c] of levels) profile.push([-hw(y), y, c]);
    for (let i = levels.length - 1; i >= 0; i--) profile.push([hw(levels[i][0]), levels[i][0], levels[i][1]]);
    P = profile.length;
    for (const [x, y, c] of profile) {
      pos.push(x, y, z);
      col.push(c.r, c.g, c.b);
    }
    deckPts.push([hw(top), top, z]);
    if (si === 0) {
      // transom fan
      const ci = pos.length / 3;
      pos.push(0, top * 0.3 - draft * 0.3, z);
      col.push(hull.r, hull.g, hull.b);
      for (let j = 0; j < P - 1; j++) idx.push(ci, j, j + 1);
    }
  });
  const stride = (k: number) => (k === 0 ? 0 : P + 1 + (k - 1) * P); // station 0 has the extra fan centre
  for (let k = 0; k < STATIONS; k++) {
    const a = stride(k);
    const b = stride(k + 1);
    for (let j = 0; j < P - 1; j++) idx.push(a + j, b + j, b + j + 1, a + j, b + j + 1, a + j + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("color", new BufferAttribute(new Float32Array(col), 3));
  g.setIndex(idx);
  g.computeVertexNormals();

  const dp: number[] = [];
  const di: number[] = [];
  deckPts.forEach(([w, y, z]) => dp.push(-w * 0.97, y + 0.05, z, w * 0.97, y + 0.05, z));
  for (let k = 0; k < deckPts.length - 1; k++) {
    const e = k * 2;
    di.push(e, e + 1, e + 3, e, e + 3, e + 2);
  }
  const deck = new BufferGeometry();
  deck.setAttribute("position", new BufferAttribute(new Float32Array(dp), 3));
  deck.setIndex(di);
  deck.computeVertexNormals();
  return { hull: g, deck, deckY: (s: number) => h.freeboard + h.sheer * Math.pow(Math.max(0, (s - 0.65) / 0.35), 2) };
}
