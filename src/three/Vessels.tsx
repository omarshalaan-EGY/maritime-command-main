"use client";
import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, LineBasicMaterial, ShaderMaterial, type Group, type Mesh } from "three";
import { KN, NM, VESSEL_SPECS, clamp, rad } from "@/engine/math";
import type { RiskLevel, VesselState } from "@/engine/types";
import { engine, useSim } from "@/sim/store";
import { RISK_COLOR } from "@/ui/format";
import { SEA_STATE_AMP, waveClock, waveHeight } from "./environment";
import { LabelProjector } from "./Labels";
import { SensorLayer } from "./SensorLayer";
import { ShipModel } from "./ShipModel";

/** Display magnification so ships stay legible from the tactical view (does not affect the simulation). */
export const magnification = (camDist: number) => clamp(camDist / 1400, 1, 4);

const wakeMat = () =>
  new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uStrength: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);} `,
    fragmentShader: `
      varying vec2 vUv; uniform float uTime; uniform float uStrength;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){
        float y = 1.0 - vUv.y;      // 0 at stern, 1 far astern
        float x = (vUv.x - 0.5) * 2.0;
        float w = 0.06 + y * 0.32;
        float core = exp(-pow(x / (0.05 + y * 0.12), 2.0)) * pow(1.0 - y, 1.6);
        float arms = exp(-pow((abs(x) - w) / (0.015 + y * 0.03), 2.0)) * pow(1.0 - y, 2.0) * 0.6;
        float tex = n(vec2(x * 18.0, y * 60.0 - uTime * 1.5)) * 0.6 + n(vec2(x * 50.0, y * 140.0 - uTime * 3.0)) * 0.4;
        float a = (core * (0.55 + 0.6 * tex) + arms * tex) * uStrength;
        gl_FragColor = vec4(vec3(0.9, 0.95, 1.0) * a, a);
      }`,
  });

function Vessel({ index, v, risk, selected, lights, seaState }: { index: number; v: VesselState; risk: RiskLevel | "own"; selected: boolean; lights: number; seaState: number }) {
  const yaw = useRef<Group>(null);
  const scaler = useRef<Group>(null);
  const motion = useRef<Group>(null);
  const ring = useRef<Mesh>(null);
  const wake = useMemo(() => wakeMat(), []);
  const prevHeading = useRef<number | null>(null);
  const heel = useRef(0);
  const spec = VESSEL_SPECS[v.type];
  const select = useSim((s) => s.select);

  useFrame(({ camera }, dt) => {
    const pose = engine.sim.poses(engine.time)[index];
    if (!pose || !yaw.current) return;
    const X = pose.x;
    const Z = -pose.y;
    yaw.current.position.set(X, 0, Z);
    yaw.current.rotation.y = -rad(pose.heading);
    const camDist = camera.position.distanceTo(yaw.current.position);
    const mag = magnification(camDist);
    scaler.current!.scale.setScalar(mag);
    // ship motion from the shared wave field (sampled at bow/stern/sides, damped by size)
    const amp = SEA_STATE_AMP[seaState] ?? 1;
    const t = waveClock.current;
    const hdg = rad(pose.heading);
    const fx = Math.sin(hdg);
    const fz = -Math.cos(hdg);
    const L4 = spec.length / 4;
    const B2 = spec.beam / 2;
    const hBow = waveHeight(X + fx * L4, Z + fz * L4, t, amp, camDist);
    const hSt = waveHeight(X - fx * L4, Z - fz * L4, t, amp, camDist);
    const hP = waveHeight(X + fz * B2, Z - fx * B2, t, amp, camDist);
    const hS = waveHeight(X - fz * B2, Z + fx * B2, t, amp, camDist);
    const damp = clamp(60 / spec.length, 0.25, 1);
    const dh = prevHeading.current === null ? 0 : ((pose.heading - prevHeading.current + 540) % 360) - 180;
    prevHeading.current = pose.heading;
    const rot = dt > 0 ? dh / dt : 0; // deg/s (render-rate, includes sim speed)
    heel.current += (clamp(rot * 0.02, -0.06, 0.06) - heel.current) * Math.min(1, dt * 2);
    motion.current!.position.y = ((hBow + hSt + hP + hS) / 4) * damp / mag;
    motion.current!.rotation.x = Math.atan2(hBow - hSt, spec.length / 2) * damp;
    motion.current!.rotation.z = Math.atan2(hS - hP, spec.beam) * damp * 0.8 + heel.current;
    wake.uniforms.uTime.value = t;
    wake.uniforms.uStrength.value = clamp(pose.speed / 14, 0, 1.2) / (1 + lights * 0.45); // foam is lit by daylight
    if (ring.current) ring.current.rotation.z += dt * 0.6;
  });

  const color = risk === "own" ? "#38e1ff" : RISK_COLOR[risk];
  return (
    <group ref={yaw}>
      <group ref={scaler}>
        <mesh position={[0, 0.25, spec.length * 0.5 + spec.length * 1.5]} rotation={[-Math.PI / 2, 0, 0]} material={wake} renderOrder={1}>
          <planeGeometry args={[spec.beam * 5, spec.length * 3]} />
        </mesh>
        <group ref={motion} onClick={(e) => (e.stopPropagation(), select(v.id))}>
          <ShipModel type={v.type} lights={lights} seed={index * 7919 + 13} />
        </group>
        {(selected || risk === "high" || risk === "critical") && (
          <mesh ref={ring} position={[0, 0.6, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
            <ringGeometry args={[spec.length * 0.75, spec.length * 0.8, 64, 1, 0, Math.PI * 1.7]} />
            <meshBasicMaterial color={color} transparent opacity={0.85} toneMapped={false} depthWrite={false} />
          </mesh>
        )}
      </group>
    </group>
  );
}

/** Course/speed vector (radar-style, 6 min) drawn per frame from the interpolated pose. */
function Vectors({ count }: { count: number }) {
  const geo = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(count * 6), 3));
    return g;
  }, [count]);
  const mat = useMemo(() => new LineBasicMaterial({ color: "#9fe8ff", transparent: true, opacity: 0.8, toneMapped: false }), []);
  useFrame(() => {
    const a = geo.attributes.position as BufferAttribute;
    engine.sim.poses(engine.time).forEach((p, i) => {
      const len = p.speed * KN * 360;
      a.setXYZ(i * 2, p.x, 3, -p.y);
      a.setXYZ(i * 2 + 1, p.x + Math.sin(rad(p.heading)) * len, 3, -(p.y + Math.cos(rad(p.heading)) * len));
    });
    a.needsUpdate = true;
  });
  return <lineSegments geometry={geo} material={mat} frustumCulled={false} />;
}

function Trails({ step, revision }: { step: number; revision: number }) {
  const bucket = Math.floor(step / 5);
  const lines = useMemo(() => {
    const h = engine.sim.history;
    const end = Math.min(bucket * 5, h.length - 1);
    // index-stable: vessels are only ever appended (spawned contacts), so index i is the same ship throughout
    return h[end].vessels.map((_, i) => {
      const pts: [number, number, number][] = [];
      for (let t = 0; t <= end; t += 10) if (h[t].vessels[i]) pts.push([h[t].vessels[i].x, 2, -h[t].vessels[i].y]);
      pts.push([h[end].vessels[i].x, 2, -h[end].vessels[i].y]);
      return pts;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket, revision]);
  return (
    <>
      {lines.map((pts, i) => (pts.length > 1 ? <Line key={i} points={pts} color={i === 0 ? "#38e1ff" : "#ffb347"} lineWidth={2} transparent opacity={0.75} /> : null))}
    </>
  );
}

function SafetyDomain({ radius, color }: { radius: number; color: string }) {
  const ref = useRef<Group>(null);
  useFrame(() => {
    const p = engine.sim.poses(engine.time)[0];
    ref.current?.position.set(p.x, 1.5, -p.y);
  });
  const pts = useMemo(() => Array.from({ length: 129 }, (_, i) => [Math.cos((i / 128) * Math.PI * 2) * radius, 0, Math.sin((i / 128) * Math.PI * 2) * radius] as [number, number, number]), [radius]);
  return (
    <group ref={ref}>
      <Line points={pts} color={color} lineWidth={1.5} dashed dashSize={radius / 30} gapSize={radius / 40} transparent opacity={0.7} />
    </group>
  );
}

function CpaMarkers({ step }: { step: number }) {
  const snap = engine.sim.at(step);
  const selected = useSim((s) => s.selectedId);
  const show = snap.assessments.filter((a) => a.acquired && a.tcpa > 0 && (a.riskOfCollision || a.id === selected));
  return (
    <>
      {show.map((a) => {
        const c = RISK_COLOR[a.risk];
        const os = snap.own;
        const tg = snap.tracks[a.id];
        return (
          <group key={a.id}>
            <Line points={[[a.cpaOs.x, 4, -a.cpaOs.y], [a.cpaTarget.x, 4, -a.cpaTarget.y]]} color={c} lineWidth={2.5} />
            <Line points={[[os.x, 4, -os.y], [a.cpaOs.x, 4, -a.cpaOs.y]]} color={c} lineWidth={1} dashed dashSize={60} gapSize={40} transparent opacity={0.6} />
            <Line points={[[tg.x, 4, -tg.y], [a.cpaTarget.x, 4, -a.cpaTarget.y]]} color={c} lineWidth={1} dashed dashSize={60} gapSize={40} transparent opacity={0.6} />
            <mesh position={[a.cpaTarget.x, 4, -a.cpaTarget.y]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[40, 70, 32]} />
              <meshBasicMaterial color={c} toneMapped={false} transparent opacity={0.9} />
            </mesh>
          </group>
        );
      })}
    </>
  );
}

export function VesselLayer({ lights, seaState }: { lights: number; seaState: number }) {
  const step = useSim((s) => s.step);
  const revision = useSim((s) => s.revision);
  const selected = useSim((s) => s.selectedId);
  const layers = useSim((s) => s.layers);
  const safe = useSim((s) => s.params.safeDcpaNm);
  const snap = engine.sim.at(step);
  const worst = snap.assessments.reduce<RiskLevel>((w, a) => (RANK[a.risk] > RANK[w] ? a.risk : w), "none");
  return (
    <>
      {snap.vessels.map((v, i) => (
        <Vessel
          key={`${v.id}-${v.type}`}
          index={i}
          v={v}
          risk={i === 0 ? "own" : (snap.assessments.find((a) => a.vesselId === v.id)?.risk ?? "none")}
          selected={selected === v.id}
          lights={lights}
          seaState={seaState}
        />
      ))}
      <LabelProjector />
      {layers.trails && <Trails step={step} revision={revision} />}
      {layers.vectors && <Vectors count={snap.vessels.length} />}
      {layers.vectors && <CpaMarkers step={step} />}
      {layers.sensor && <SensorLayer step={step} instructor={layers.instructor} />}
      {layers.domain && <SafetyDomain radius={safe * NM} color={worst === "none" || worst === "low" ? "#38e1ff" : RISK_COLOR[worst]} />}
    </>
  );
}

export const RANK: Record<RiskLevel, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };
