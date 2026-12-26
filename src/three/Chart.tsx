"use client";
// Visual chart for the Dover Strait scenario: coastlines with cliffs, ECDIS-style TSS lanes, buoys,
// a lighthouse and town lights. Purely visual — the engine does not use land or lanes.
import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, ExtrudeGeometry, MeshStandardMaterial, Shape, type Group, type Mesh } from "three";
import { DOVER, strait } from "@/engine/chart";
import { NM } from "@/engine/math";

const P = (along: number, across: number, y = 0): [number, number, number] => {
  const p = strait(along, across);
  return [p.x, y, -p.y];
};

// deterministic jitter for coast outlines (visual only)
const jitter = (i: number, k: number) => Math.sin(i * 12.9898 + k * 78.233) * 0.5 + Math.sin(i * 3.1 + k) * 0.3;

function Land({ coast, inland, height, cliff, top, seed }: { coast: number; inland: number; height: number; cliff: string; top: string; seed: number }) {
  const geo = useMemo(() => {
    const shape = new Shape();
    const L = DOVER.length + 8;
    const steps = 70;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= steps; i++) {
      const along = -L + (2 * L * i) / steps;
      pts.push(strait(along, coast + jitter(i, seed) * 0.6 + Math.sin(along / 5 + seed) * 0.9));
    }
    pts.push(strait(L, inland), strait(-L, inland));
    shape.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) shape.lineTo(p.x, p.y);
    const g = new ExtrudeGeometry(shape, { depth: height, bevelEnabled: true, bevelThickness: height * 0.35, bevelSize: 260, bevelSegments: 2, steps: 1 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, -height * 0.3, 0);
    return g;
  }, [coast, inland, height, seed]);
  const mats = useMemo(() => [new MeshStandardMaterial({ color: top, roughness: 0.95 }), new MeshStandardMaterial({ color: cliff, roughness: 0.85 })], [top, cliff]);
  return <mesh geometry={geo} material={mats} receiveShadow />;
}

function Arrow({ along, across, dir }: { along: number; across: number; dir: 1 | -1 }) {
  const len = 0.9;
  const w = 0.35;
  const tip = P(along + (dir * len) / 2, across, 1.2);
  const tail = P(along - (dir * len) / 2, across, 1.2);
  const l = P(along + (dir * len) / 2 - dir * 0.35, across - w, 1.2);
  const r = P(along + (dir * len) / 2 - dir * 0.35, across + w, 1.2);
  return <Line points={[tail, tip, l, tip, r]} color="#d16bd8" lineWidth={2} transparent opacity={0.7} />;
}

function Buoy({ along, across, color }: { along: number; across: number; color: string }) {
  const light = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    if (light.current) light.current.visible = Math.floor(clock.elapsedTime * 1.2 + along) % 3 === 0; // quick-flash rhythm
  });
  return (
    <group position={P(along, across)}>
      <mesh position={[0, 3, 0]} castShadow>
        <cylinderGeometry args={[1.2, 2.2, 6, 10]} />
        <meshStandardMaterial color={color} roughness={0.6} />
      </mesh>
      <mesh position={[0, 7.5, 0]}>
        <coneGeometry args={[1.1, 2.5, 8]} />
        <meshStandardMaterial color="#1b1b1b" />
      </mesh>
      <mesh ref={light} position={[0, 9.5, 0]}>
        <sphereGeometry args={[1.4, 8, 6]} />
        <meshBasicMaterial color={[6, 5.5, 3]} toneMapped={false} />
      </mesh>
    </group>
  );
}

function Lighthouse({ along, across, night, base }: { along: number; across: number; night: number; base: number }) {
  const beam = useRef<Group>(null);
  useFrame((_, dt) => {
    if (beam.current) beam.current.rotation.y += dt * 0.9;
  });
  const [x, , z] = P(along, across);
  return (
    <group position={[x, base, z]}>
      <mesh position={[0, 18, 0]} castShadow>
        <cylinderGeometry args={[5, 8, 36, 16]} />
        <meshStandardMaterial color="#f2f2ee" roughness={0.5} />
      </mesh>
      <mesh position={[0, 39, 0]}>
        <cylinderGeometry args={[4, 4, 6, 12]} />
        <meshBasicMaterial color={night > 0.5 ? [8, 7, 4] : "#e8d79a"} toneMapped={false} />
      </mesh>
      {night > 0.5 && (
        <group ref={beam} position={[0, 39, 0]}>
          <mesh position={[1400, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <coneGeometry args={[160, 2800, 24, 1, true]} />
            <meshBasicMaterial color="#fff2c4" transparent opacity={0.07} blending={AdditiveBlending} depthWrite={false} toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  );
}

function TownLights({ coast, count, seed }: { coast: number; count: number; seed: number }) {
  const geo = useMemo(() => {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const cluster = Math.floor(i / (count / 4));
      const along = -14 + cluster * 9 + jitter(i, seed) * 3;
      const across = coast + Math.sign(coast) * (0.6 + Math.abs(jitter(i, seed + 1)) * 2.2);
      const [x, , z] = P(along, across, 0);
      pos.set([x, 60 + Math.abs(jitter(i, seed + 2)) * 40, z], i * 3);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    return g;
  }, [coast, count, seed]);
  return (
    <points geometry={geo}>
      <pointsMaterial color={[4, 3, 1.6]} size={3} sizeAttenuation={false} toneMapped={false} />
    </points>
  );
}

export function DoverChart({ night }: { night: number }) {
  const L = DOVER.length;
  const lines = useMemo(() => {
    const edge = (across: number) => [P(-L, across, 1), P(L, across, 1)];
    return {
      outerNE: edge(DOVER.neLane + DOVER.laneHalf),
      innerNE: edge(DOVER.sepZone + DOVER.sepHalf),
      innerSW: edge(DOVER.sepZone - DOVER.sepHalf),
      outerSW: edge(DOVER.swLane - DOVER.laneHalf),
    };
  }, [L]);
  const sepGeo = useMemo(() => {
    const a = strait(-L, DOVER.sepZone - DOVER.sepHalf);
    const b = strait(L, DOVER.sepZone - DOVER.sepHalf);
    const c = strait(L, DOVER.sepZone + DOVER.sepHalf);
    const d = strait(-L, DOVER.sepZone + DOVER.sepHalf);
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([a.x, 0.8, -a.y, b.x, 0.8, -b.y, c.x, 0.8, -c.y, a.x, 0.8, -a.y, c.x, 0.8, -c.y, d.x, 0.8, -d.y]), 3));
    return g;
  }, [L]);
  const arrows: { along: number; across: number; dir: 1 | -1 }[] = [];
  for (let a = -L + 2; a < L; a += 4) {
    arrows.push({ along: a, across: DOVER.neLane, dir: 1 }, { along: a + 2, across: DOVER.swLane, dir: -1 });
  }
  return (
    <group>
      <Land coast={DOVER.england} inland={DOVER.england - 9} height={110} cliff="#e9e6dc" top="#5d7a45" seed={1} />
      <Land coast={DOVER.france} inland={DOVER.france + 9} height={55} cliff="#c9b48f" top="#6b8350" seed={2} />
      <Lighthouse along={0.5} across={DOVER.england - 0.6} night={night} base={112} />
      <Lighthouse along={-6} across={DOVER.france + 0.6} night={night} base={56} />
      {night > 0.5 && (
        <>
          <TownLights coast={DOVER.england} count={160} seed={3} />
          <TownLights coast={DOVER.france} count={140} seed={4} />
        </>
      )}
      <mesh geometry={sepGeo} renderOrder={1}>
        <meshBasicMaterial color="#c050c8" transparent opacity={0.13} depthWrite={false} side={2} />
      </mesh>
      {Object.values(lines).map((pts, i) => (
        <Line key={i} points={pts} color="#d16bd8" lineWidth={1.5} dashed={i === 0 || i === 3} dashSize={NM * 0.3} gapSize={NM * 0.2} transparent opacity={0.65} />
      ))}
      {arrows.map((a, i) => (
        <Arrow key={i} {...a} />
      ))}
      {Array.from({ length: 7 }, (_, i) => -L + 4 + i * 7.5).map((a, i) => (
        <group key={a}>
          <Buoy along={a} across={DOVER.sepZone + DOVER.sepHalf} color={i % 2 ? "#e2c22e" : "#d23a2a"} />
          <Buoy along={a + 3} across={DOVER.sepZone - DOVER.sepHalf} color={i % 2 ? "#2e8b4a" : "#e2c22e"} />
        </group>
      ))}
    </group>
  );
}
