"use client";
// Procedural, type-specific vessel models built from Three.js primitives (no external assets).
import { useFrame } from "@react-three/fiber";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { AdditiveBlending, CanvasTexture, Color, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, type Group, type Material } from "three";
import { VESSEL_SPECS, nextRandom } from "@/engine/math";
import type { VesselType } from "@/engine/types";
import { buildHull, type HullSpec } from "./hull";

const std = (color: string, rough = 0.7, metal = 0.1) => new MeshStandardMaterial({ color, roughness: rough, metalness: metal });
const M = {
  white: std("#e9edf0", 0.55),
  offwhite: std("#d5dbe0", 0.6),
  glass: std("#0b1724", 0.15, 0.6),
  steel: std("#5b636b", 0.5, 0.5),
  dark: std("#22272c", 0.7),
  gray: std("#7f8a94", 0.55, 0.3),
  lightgray: std("#9aa4ad", 0.55, 0.3),
  orange: std("#e2661f", 0.6),
  hatch: std("#8a3a2a", 0.75),
  yellow: std("#d8b23a", 0.6),
  red: std("#b3261e", 0.6),
  hull: new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.15 }),
};
/** Night: bridge and accommodation windows glow warm (picked up by bloom). */
export function setShipNight(level: number) {
  M.glass.emissive.set("#ffb45e");
  M.glass.emissiveIntensity = level;
}

const DECK: Record<VesselType, Material> = {
  container: std("#4a5258", 0.9),
  tanker: std("#4f6146", 0.9),
  bulk: std("#5a4f45", 0.9),
  ferry: std("#8b9399", 0.8),
  fishing: std("#6d6a62", 0.9),
  patrol: std("#5d666e", 0.85),
  tug: std("#4a4d50", 0.9),
};
const FUNNEL: Record<VesselType, Material> = {
  container: std("#c0392b"),
  tanker: std("#1d2b3a"),
  bulk: std("#d4a017"),
  ferry: std("#1f4e8c"),
  fishing: std("#e7e7e7"),
  patrol: std("#6c7782"),
  tug: std("#1c1c1c"),
};

const HULLS: Record<VesselType, Omit<HullSpec, "L" | "B">> = {
  container: { draft: 9, freeboard: 6.5, bowStart: 0.72, sternStart: 0.12, transom: 0.78, flare: 0.35, fullness: 4, sheer: 2.5, hull: "#1d3452", boot: "#141414", bottom: "#7a2a22" },
  tanker: { draft: 14, freeboard: 7, bowStart: 0.82, sternStart: 0.1, transom: 0.82, flare: 0.2, fullness: 5, sheer: 2, hull: "#3b1d1a", boot: "#121212", bottom: "#6e2b23" },
  bulk: { draft: 11, freeboard: 6, bowStart: 0.8, sternStart: 0.1, transom: 0.8, flare: 0.25, fullness: 5, sheer: 2, hull: "#233a5c", boot: "#141414", bottom: "#76291f" },
  ferry: { draft: 6, freeboard: 8, bowStart: 0.68, sternStart: 0.1, transom: 0.86, flare: 0.4, fullness: 3.5, sheer: 1.5, hull: "#eef1f3", boot: "#123f78", bottom: "#7a2a22" },
  fishing: { draft: 3.5, freeboard: 2.6, bowStart: 0.6, sternStart: 0.14, transom: 0.8, flare: 0.45, fullness: 2.6, sheer: 2.2, hull: "#24548f", boot: "#e9e9e9", bottom: "#8a2a1f" },
  patrol: { draft: 3.2, freeboard: 4.2, bowStart: 0.52, sternStart: 0.06, transom: 0.86, flare: 0.5, fullness: 2.4, sheer: 2.2, hull: "#6c7782", boot: "#2b2f33", bottom: "#3d2a26" },
  tug: { draft: 4, freeboard: 2.2, bowStart: 0.58, sternStart: 0.16, transom: 0.92, flare: 0.5, fullness: 3, sheer: 1.3, hull: "#b8261c", boot: "#151515", bottom: "#222222" },
};

/** Local bridge eye position [x, y, z] used for the bridge camera. */
export function bridgeEye(type: VesselType): [number, number, number] {
  const { length: L } = VESSEL_SPECS[type];
  const h = HULLS[type];
  const z = (s: number) => (0.5 - s) * L;
  switch (type) {
    case "container":
      return [0, h.freeboard + 5 * 2.8 + 3.2, z(0.19)];
    case "tanker":
      return [0, h.freeboard + 6 * 2.8 + 3.2, z(0.165)];
    case "bulk":
      return [0, h.freeboard + 5 * 2.8 + 3.2, z(0.165)];
    case "ferry":
      return [0, h.freeboard + 5 * 2.9 + 1.8, z(0.83)];
    case "fishing":
      return [0, h.freeboard + 2 * 2.4 + 0.4, z(0.79)];
    case "patrol":
      return [0, h.freeboard + 2 * 2.6 + 1.6, z(0.63)];
    case "tug":
      return [0, h.freeboard + 2 * 2.6 + 1.8, z(0.73)];
  }
}

function Box({ p, s, m, r }: { p: [number, number, number]; s: [number, number, number]; m: Material; r?: [number, number, number] }) {
  return (
    <mesh position={p} rotation={r} material={m} castShadow receiveShadow>
      <boxGeometry args={s} />
    </mesh>
  );
}
function Cyl({ p, r, h, m, rot }: { p: [number, number, number]; r: number; h: number; m: Material; rot?: [number, number, number] }) {
  return (
    <mesh position={p} rotation={rot} material={m} castShadow>
      <cylinderGeometry args={[r, r, h, 12]} />
    </mesh>
  );
}

/** Accommodation block with bridge, wings, windows, funnel and mast. */
function Accommodation({ z, y, len, width, decks, beam, funnel, mastH = 9 }: { z: number; y: number; len: number; width: number; decks: number; beam: number; funnel: Material; mastH?: number }) {
  const H = decks * 2.8;
  return (
    <group>
      <Box p={[0, y + H / 2, z]} s={[width, H, len]} m={M.white} />
      {Array.from({ length: decks - 1 }, (_, i) => (
        <Box key={i} p={[0, y + 1.7 + i * 2.8, z - len / 2 - 0.05]} s={[width * 0.9, 0.9, 0.2]} m={M.glass} />
      ))}
      <Box p={[0, y + H + 1.5, z - len * 0.18]} s={[beam * 0.98, 3, len * 0.55]} m={M.offwhite} />
      <Box p={[0, y + H + 1.9, z - len * 0.46]} s={[beam * 0.9, 1.3, 0.25]} m={M.glass} />
      <Box p={[0, y + H + 3.15, z - len * 0.18]} s={[beam, 0.3, len * 0.6]} m={M.lightgray} />
      <Box p={[0, y + H + 3, z + len * 0.55]} s={[width * 0.35, H * 0.55 + 6, len * 0.42]} m={funnel} />
      <Box p={[0, y + H * 1.275 + 4.8, z + len * 0.55]} s={[width * 0.37, 1.2, len * 0.44]} m={M.dark} />
      <Cyl p={[0, y + H + 3.3 + mastH / 2, z - len * 0.05]} r={0.25} h={mastH} m={M.steel} />
    </group>
  );
}

function Containers({ L, B, y, from, to, seed, bowStart }: { L: number; B: number; y: number; from: number; to: number; seed: number; bowStart: number }) {
  const ref = useRef<InstancedMesh>(null);
  const items = useMemo(() => {
    const out: { p: [number, number, number]; c: Color }[] = [];
    const colors = ["#b0412e", "#2d5f8a", "#c9a227", "#3f7d4e", "#8a8f96", "#d06b2c", "#5a3e7a", "#e3e3e3", "#1e6f6f", "#7b2d26"].map((c) => new Color(c));
    let s = seed;
    const r = () => {
      const [v, n] = nextRandom(s);
      s = n;
      return v;
    };
    const bayLen = 13;
    const bays = Math.floor(((to - from) * L) / bayLen);
    for (let b = 0; b < bays; b++) {
      const st = from + ((b + 0.5) * bayLen) / L;
      const w = st > bowStart ? Math.pow(1 - Math.pow((st - bowStart) / (1 - bowStart), 2.2), 0.6) : 1;
      const rows = Math.max(2, Math.floor((B * 0.88 * w) / 2.5));
      const tiers = 2 + Math.floor(r() * 3);
      for (let row = 0; row < rows; row++)
        for (let t = 0; t < tiers - (row === 0 || row === rows - 1 ? 1 : 0); t++)
          out.push({ p: [(row - (rows - 1) / 2) * 2.5, y + 1.3 + t * 2.6, (0.5 - st) * L], c: colors[Math.floor(r() * colors.length)] });
    }
    return out;
  }, [L, B, y, from, to, seed, bowStart]);
  useLayoutEffect(() => {
    const o = new Object3D();
    items.forEach((it, i) => {
      o.position.set(...it.p);
      o.updateMatrix();
      ref.current!.setMatrixAt(i, o.matrix);
      ref.current!.setColorAt(i, it.c);
    });
    ref.current!.instanceMatrix.needsUpdate = true;
    if (ref.current!.instanceColor) ref.current!.instanceColor.needsUpdate = true;
  }, [items]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} castShadow receiveShadow>
      <boxGeometry args={[2.4, 2.55, 12.1]} />
      <meshStandardMaterial roughness={0.8} metalness={0.2} />
    </instancedMesh>
  );
}

let glowTex: CanvasTexture | null = null;
function glow() {
  if (glowTex || typeof document === "undefined") return glowTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.25, "rgba(255,255,255,0.45)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  glowTex = new CanvasTexture(c);
  return glowTex;
}

function NavLight({ p, color, strength }: { p: [number, number, number]; color: string; strength: number }) {
  const mats = useMemo(
    () => ({
      core: new MeshBasicMaterial({ color: new Color(color).multiplyScalar(1 + strength * 1.5), toneMapped: false }),
      halo: new MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: AdditiveBlending, map: glow(), toneMapped: false }),
    }),
    [color, strength],
  );
  const s = 2 + strength * 2.5;
  return (
    <group position={p}>
      <mesh material={mats.core}>
        <sphereGeometry args={[0.45, 8, 6]} />
      </mesh>
      {strength > 0.5 && (
        <sprite material={mats.halo as never} scale={[s, s, 1]} />
      )}
    </group>
  );
}

function Radar({ p, w = 4 }: { p: [number, number, number]; w?: number }) {
  const ref = useRef<Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 2.5;
  });
  return (
    <group ref={ref} position={p}>
      <Box p={[0, 0, 0]} s={[w, 0.35, 0.5]} m={M.white} />
    </group>
  );
}

export const ShipModel = memo(function ShipModel({ type, lights, seed = 1 }: { type: VesselType; lights: number; seed?: number }) {
  const { length: L, beam: B } = VESSEL_SPECS[type];
  const spec = HULLS[type];
  const geo = useMemo(() => buildHull({ L, B, ...spec }), [L, B, spec]);
  const z = (s: number) => (0.5 - s) * L;
  const fb = spec.freeboard;
  const lightsLayer = (bridgeY: number, bridgeZ: number, mastTop: [number, number, number], wing = B / 2) => (
    <>
      <NavLight p={mastTop} color="#fff8e6" strength={lights} />
      <NavLight p={[-wing, bridgeY, bridgeZ]} color="#ff2a2a" strength={lights} />
      <NavLight p={[wing, bridgeY, bridgeZ]} color="#22ff6a" strength={lights} />
      <NavLight p={[0, fb + 1.5, z(0.005)]} color="#fff8e6" strength={lights} />
    </>
  );

  let top: React.ReactNode = null;
  switch (type) {
    case "container": {
      const ay = fb;
      top = (
        <>
          <Accommodation z={z(0.145)} y={ay} len={16} width={B * 0.78} decks={5} beam={B} funnel={FUNNEL.container} />
          <Containers L={L} B={B} y={fb} from={0.22} to={0.86} seed={seed} bowStart={spec.bowStart} />
          <Box p={[0, fb + 1.5, z(0.93)]} s={[B * 0.5, 3, 8]} m={M.white} />
          <Radar p={[0, ay + 14 + 3.4 + 7, z(0.142)]} />
          {lightsLayer(ay + 14 + 2, z(0.17), [0, ay + 14 + 3.3 + 9.2, z(0.142)])}
        </>
      );
      break;
    }
    case "tanker": {
      top = (
        <>
          <Accommodation z={z(0.12)} y={fb} len={18} width={B * 0.7} decks={6} beam={B} funnel={FUNNEL.tanker} />
          {[-3, 0, 3].map((x) => (
            <Cyl key={x} p={[x, fb + 1.2, z(0.53)]} r={0.55} h={L * 0.66} m={M.steel} rot={[Math.PI / 2, 0, 0]} />
          ))}
          <Box p={[0, fb + 2.6, z(0.53)]} s={[1.6, 0.3, L * 0.68]} m={M.lightgray} />
          <Box p={[0, fb + 1.8, z(0.52)]} s={[B * 0.9, 3.2, 4]} m={M.red} />
          <Cyl p={[0, fb + 6, z(0.95)]} r={0.35} h={12} m={M.steel} />
          <Radar p={[0, fb + 16.8 + 3.4 + 7, z(0.117)]} />
          {lightsLayer(fb + 16.8 + 2, z(0.15), [0, fb + 12, z(0.95)])}
        </>
      );
      break;
    }
    case "bulk": {
      top = (
        <>
          <Accommodation z={z(0.12)} y={fb} len={16} width={B * 0.72} decks={5} beam={B} funnel={FUNNEL.bulk} />
          {Array.from({ length: 7 }, (_, i) => (
            <Box key={i} p={[0, fb + 0.9, z(0.22 + i * 0.094)]} s={[B * 0.62, 1.8, L * 0.068]} m={M.hatch} />
          ))}
          {[0, 1, 2, 3].map((i) => {
            const zz = z(0.267 + i * 0.188);
            return (
              <group key={i} position={[B * 0.18 * (i % 2 ? 1 : -1), fb, zz]}>
                <Cyl p={[0, 5, 0]} r={1.4} h={10} m={M.yellow} />
                <Box p={[0, 9, -6]} s={[1.6, 2, 3]} m={M.yellow} />
                <Box p={[0, 13, -11]} s={[0.8, 0.8, 22]} m={M.yellow} r={[0.45, 0, 0]} />
              </group>
            );
          })}
          <Radar p={[0, fb + 14 + 3.4 + 7, z(0.117)]} />
          {lightsLayer(fb + 14 + 2, z(0.15), [0, fb + 14 + 3.3 + 9.2, z(0.117)])}
        </>
      );
      break;
    }
    case "ferry": {
      const tiers = 5;
      top = (
        <>
          {Array.from({ length: tiers }, (_, i) => {
            const s0 = 0.08 + i * 0.03;
            const s1 = 0.84 - i * 0.012;
            const len = (s1 - s0) * L;
            const w = B * (0.96 - i * 0.05);
            const y = fb + i * 2.9;
            return (
              <group key={i}>
                <Box p={[0, y + 1.45, z((s0 + s1) / 2)]} s={[w, 2.9, len]} m={M.white} />
                <Box p={[0, y + 1.7, z((s0 + s1) / 2)]} s={[w + 0.1, 0.9, len * 0.94]} m={M.glass} />
              </group>
            );
          })}
          <Box p={[0, fb + tiers * 2.9 + 0.2, z(0.79)]} s={[B, 0.4, 6]} m={M.lightgray} />
          <Box p={[0, fb + tiers * 2.9 + 4, z(0.25)]} s={[4.5, 9, 9]} m={FUNNEL.ferry} />
          <Box p={[0, fb + tiers * 2.9 + 8.7, z(0.25)]} s={[4.7, 1.2, 9.2]} m={M.dark} />
          {[-1, 1].map((sd) =>
            [0.35, 0.45, 0.55, 0.65].map((s) => <Box key={`${sd}${s}`} p={[sd * B * 0.47, fb + 2 * 2.9 + 1.2, z(s)]} s={[2.2, 2.2, 7]} m={M.orange} />),
          )}
          <Cyl p={[0, fb + tiers * 2.9 + 4, z(0.75)]} r={0.25} h={8} m={M.steel} />
          <Radar p={[0, fb + tiers * 2.9 + 7, z(0.75)]} />
          {lightsLayer(fb + tiers * 2.9 - 0.8, z(0.8), [0, fb + tiers * 2.9 + 8.2, z(0.75)])}
        </>
      );
      break;
    }
    case "fishing": {
      const y = fb + 0.4;
      top = (
        <>
          <Box p={[0, y + 1.2, z(0.7)]} s={[B * 0.7, 2.4, L * 0.16]} m={M.white} />
          <Box p={[0, y + 3.6, z(0.73)]} s={[B * 0.6, 2.4, L * 0.1]} m={M.white} />
          <Box p={[0, y + 3.8, z(0.775)]} s={[B * 0.58, 1, 0.15]} m={M.glass} />
          <Cyl p={[0, y + 8, z(0.82)]} r={0.18} h={8} m={M.steel} />
          <Cyl p={[0, y + 2, z(0.2)]} r={1.3} h={B * 0.7} m={M.orange} rot={[0, 0, Math.PI / 2]} />
          {[-1, 1].map((sd) => (
            <Cyl key={sd} p={[sd * B * 0.38, y + 3.5, z(0.04)]} r={0.22} h={7} m={M.yellow} />
          ))}
          <Box p={[0, y + 7, z(0.04)]} s={[B * 0.8, 0.4, 0.4]} m={M.yellow} />
          <Radar p={[0, y + 5.2, z(0.73)]} w={1.8} />
          {lightsLayer(y + 3.4, z(0.73), [0, y + 12, z(0.82)], B * 0.32)}
        </>
      );
      break;
    }
    case "patrol": {
      const y = fb + 0.3;
      top = (
        <>
          <Box p={[0, y + 1.4, z(0.48)]} s={[B * 0.78, 2.8, L * 0.28]} m={M.gray} />
          <Box p={[0, y + 4, z(0.55)]} s={[B * 0.62, 2.6, L * 0.14]} m={M.gray} />
          <Box p={[0, y + 4.4, z(0.625)]} s={[B * 0.6, 1, 0.2]} m={M.glass} />
          <mesh position={[0, y + 9.5, z(0.52)]} material={M.gray} castShadow>
            <coneGeometry args={[1.8, 8, 4]} />
          </mesh>
          <Radar p={[0, y + 13.8, z(0.52)]} w={3.2} />
          <group position={[0, y, z(0.78)]}>
            <Cyl p={[0, 0.8, 0]} r={1.4} h={1.6} m={M.gray} />
            <Cyl p={[0, 1.2, -2.6]} r={0.15} h={4.5} m={M.dark} rot={[Math.PI / 2, 0, 0]} />
          </group>
          <Box p={[0, fb - 0.2, z(0.12)]} s={[B * 0.85, 0.3, L * 0.18]} m={M.dark} />
          {lightsLayer(y + 3, z(0.6), [0, y + 13.5, z(0.52)])}
        </>
      );
      break;
    }
    case "tug": {
      const y = fb + 0.3;
      top = (
        <>
          <Box p={[0, y + 1.5, z(0.62)]} s={[B * 0.7, 3, L * 0.3]} m={M.white} />
          <Box p={[0, y + 4.3, z(0.66)]} s={[B * 0.66, 2.6, L * 0.16]} m={M.white} />
          <Box p={[0, y + 4.5, z(0.66)]} s={[B * 0.68, 1.1, L * 0.165]} m={M.glass} />
          {[-1, 1].map((sd) => (
            <Box key={sd} p={[sd * 1.6, y + 4, z(0.44)]} s={[1, 6, 1.6]} m={FUNNEL.tug} />
          ))}
          <Cyl p={[0, y + 9, z(0.68)]} r={0.18} h={6} m={M.steel} />
          <Cyl p={[0, y + 0.9, z(0.22)]} r={1} h={B * 0.5} m={M.red} rot={[0, 0, Math.PI / 2]} />
          <mesh position={[0, fb - 0.1, 0]} material={M.dark}>
            <boxGeometry args={[B + 0.9, 1.1, L * 0.92]} />
          </mesh>
          <Radar p={[0, y + 6, z(0.66)]} w={1.8} />
          {lightsLayer(y + 4, z(0.68), [0, y + 12, z(0.68)])}
        </>
      );
      break;
    }
  }
  return (
    <group>
      <mesh geometry={geo.hull} material={M.hull} castShadow receiveShadow />
      <mesh geometry={geo.deck} material={DECK[type]} receiveShadow />
      {top}
    </group>
  );
});
