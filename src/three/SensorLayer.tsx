"use client";
// 3D sensor picture: what the bridge *believes* (estimates with uncertainty, raw radar returns, lost tracks)
// drawn over the real world; the instructor layer adds truth-vs-estimate error lines.
import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BufferAttribute, BufferGeometry, Vector3, type Group, type Points } from "three";
import { engine } from "@/sim/store";
import { RISK_COLOR } from "@/ui/format";
import { magnification } from "./Vessels";

interface Mark {
  id: string;
  x: number;
  y: number;
  sigma: number;
  color: string;
  kind: "track" | "lost" | "own";
}

const tmp = new Vector3();

function Marker({ m }: { m: Mark }) {
  const ref = useRef<Group>(null);
  useFrame(({ camera }) => {
    const g = ref.current;
    if (!g) return;
    const mag = magnification(camera.position.distanceTo(tmp.set(m.x, 0, -m.y)));
    // uncertainty ring at its true size (2σ), never smaller than a legible symbol
    g.children[0].scale.setScalar(Math.max(2 * m.sigma, 28 * mag));
    g.children[1].scale.setScalar(16 * mag);
  });
  return (
    <group ref={ref} position={[m.x, 5, -m.y]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
        <ringGeometry args={[0.94, 1, 48]} />
        <meshBasicMaterial color={m.color} transparent opacity={m.kind === "lost" ? 0.5 : 0.75} toneMapped={false} depthWrite={false} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, m.kind === "lost" ? Math.PI / 4 : 0]} renderOrder={3}>
        {m.kind === "lost" ? <planeGeometry args={[1.6, 0.18]} /> : m.kind === "own" ? <ringGeometry args={[0.35, 0.55, 4]} /> : <ringGeometry args={[0.45, 0.7, 4]} />}
        <meshBasicMaterial color={m.color} toneMapped={false} depthWrite={false} transparent opacity={0.95} />
      </mesh>
      {m.kind === "lost" && (
        <mesh rotation={[-Math.PI / 2, 0, -Math.PI / 4]} scale={1} renderOrder={3}>
          <planeGeometry args={[1.6, 0.18]} />
          <meshBasicMaterial color={m.color} toneMapped={false} depthWrite={false} />
        </mesh>
      )}
    </group>
  );
}

function RadarReturns({ step }: { step: number }) {
  const geo = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(3 * 200), 3));
    return g;
  }, []);
  const ref = useRef<Points>(null);
  const snap = engine.sim.at(step);
  const a = geo.attributes.position as BufferAttribute;
  let n = 0;
  for (const [cx, cy] of snap.obs.clutter) if (n < 200) a.setXYZ(n++, snap.own.x + cx, 3, -(snap.own.y + cy));
  for (const p of snap.obs.plots) if (n < 200) a.setXYZ(n++, p.x, 3, -p.y);
  a.needsUpdate = true;
  geo.setDrawRange(0, n);
  geo.computeBoundingSphere();
  return (
    <points ref={ref} geometry={geo} frustumCulled={false} renderOrder={3}>
      <pointsMaterial color="#ffd166" size={4} sizeAttenuation={false} transparent opacity={0.85} toneMapped={false} depthWrite={false} />
    </points>
  );
}

export function Rain({ intensity }: { intensity: number }) {
  const count = Math.round(intensity * 4000);
  const geo = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(count * 6);
    let s = 7;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647); // decorative only, not sensor noise
    for (let i = 0; i < count; i++) {
      const x = (r() - 0.5) * 400, y = r() * 160, z = (r() - 0.5) * 400;
      pos.set([x, y, z, x - 1, y - 7, z], i * 6);
    }
    g.setAttribute("position", new BufferAttribute(pos, 3));
    return g;
  }, [count]);
  const ref = useRef<Group>(null);
  useFrame(({ camera, clock }) => {
    if (!ref.current) return;
    ref.current.visible = camera.position.y < 450; // rain is a near-surface effect; hide it from aerial views
    const fall = (clock.elapsedTime * 90) % 160;
    ref.current.position.set(camera.position.x, camera.position.y - fall, camera.position.z);
  });
  if (!count) return null;
  return (
    <group ref={ref}>
      <lineSegments geometry={geo} frustumCulled={false}>
        <lineBasicMaterial color="#b9cde0" transparent opacity={0.28} />
      </lineSegments>
    </group>
  );
}

export function SensorLayer({ step, instructor }: { step: number; instructor: boolean }) {
  const snap = engine.sim.at(step);
  const marks: Mark[] = [{ id: "own", x: snap.own.x, y: snap.own.y, sigma: snap.own.posSigma, color: "#38e1ff", kind: "own" }];
  for (const a of snap.assessments) {
    const tr = snap.tracks[a.id];
    marks.push({ id: a.id, x: tr.x, y: tr.y, sigma: tr.posSigma, color: tr.status === "coasting" ? "#f5c542" : RISK_COLOR[a.risk] === RISK_COLOR.none ? "#9fe8ff" : RISK_COLOR[a.risk], kind: "track" });
  }
  for (const [id, tr] of Object.entries(snap.tracks)) if (tr.status === "lost") marks.push({ id, x: tr.x, y: tr.y, sigma: tr.posSigma, color: "#ff3b5c", kind: "lost" });
  const os = snap.vessels[0];
  const byId = Object.fromEntries(snap.vessels.map((v) => [v.id, v]));
  return (
    <>
      {marks.map((m) => (
        <Marker key={`${m.kind}-${m.id}`} m={m} />
      ))}
      <RadarReturns step={step} />
      {instructor && (
        <>
          <Line points={[[os.x, 8, -os.y], [snap.own.x, 8, -snap.own.y]]} color="#c792ff" lineWidth={2} />
          {Object.values(snap.tracks)
            .filter((tr) => tr.vesselId && byId[tr.vesselId])
            .map((tr) => (
              <Line key={tr.vesselId!} points={[[byId[tr.vesselId!].x, 8, -byId[tr.vesselId!].y], [tr.x, 8, -tr.y]]} color="#c792ff" lineWidth={2} dashed dashSize={40} gapSize={25} />
            ))}
          {snap.sensors.echoes.map((e) => (
            <mesh key={e.id} position={[e.x, 4, -e.y]} rotation={[-Math.PI / 2, 0, 0]}>
              <circleGeometry args={[40, 16]} />
              <meshBasicMaterial color="#c792ff" transparent opacity={0.35} toneMapped={false} depthWrite={false} />
            </mesh>
          ))}
        </>
      )}
    </>
  );
}
