"use client";
import { OrbitControls, Stars } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { ACESFilmicToneMapping, DirectionalLight, FogExp2, Vector3, type PerspectiveCamera } from "three";
import type { OrbitControls as OrbitImpl } from "three-stdlib";
import { rad } from "@/engine/math";
import { engine, useSim, type CameraMode, type Shot } from "@/sim/store";
import { fogScale, palette, waveHeight, waveClock, SEA_STATE_AMP } from "./environment";
import { Ocean, SkyDome } from "./Ocean";
import { bridgeEye } from "./ShipModel";
import { DoverChart } from "./Chart";
import { Lightning, PostFX } from "./Effects";
import { VesselLabels } from "./Labels";
import { setShipNight } from "./ShipModel";
import { Rain } from "./SensorLayer";
import { VesselLayer } from "./Vessels";

const tmpA = new Vector3();
const tmpB = new Vector3();

/** Desired camera position/target for a mode at the current interpolated state. */
function desired(mode: CameraMode, look: { yaw: number; pitch: number }, outPos: Vector3, outTarget: Vector3, shot?: Shot, clockT = 0) {
  const poses = engine.sim.poses(engine.time);
  const os = poses[0];
  const osP = new Vector3(os.x, 0, -os.y);
  const h = rad(os.heading);
  const fwd = new Vector3(Math.sin(h), 0, -Math.cos(h));
  if (mode === "tactical") {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of poses) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, -p.y); maxZ = Math.max(maxZ, -p.y);
    }
    const span = Math.max(maxX - minX, maxZ - minZ, 4000);
    outTarget.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    outPos.set(outTarget.x, span * 1.25, outTarget.z + span * 0.62);
  } else if (mode === "cinematic" && shot) {
    const f = poses.find((p) => p.id === shot.focus) ?? os;
    const a = shot.angle + shot.orbit * clockT;
    outTarget.set(f.x, shot.lookY, -f.y);
    outPos.set(f.x + Math.sin(a) * shot.dist, shot.height, -f.y + Math.cos(a) * shot.dist);
  } else if (mode === "follow" || mode === "free") {
    outTarget.copy(osP).addScaledVector(fwd, 260).setY(10);
    outPos.copy(osP).addScaledVector(fwd, -560).setY(115);
  } else {
    const type = engine.sim.history[0].vessels[0].type;
    const [, ey, ez] = bridgeEye(type);
    // local -z is forward, so eye is at osP + fwd * (-ez)
    outPos.copy(osP).addScaledVector(fwd, -ez).setY(ey);
    const yaw = h + rad(look.yaw);
    outTarget.set(outPos.x + Math.sin(yaw) * 1000, ey + Math.tan(rad(look.pitch)) * 1000, outPos.z - Math.cos(yaw) * 1000);
  }
}

function CameraRig() {
  const mode = useSim((s) => s.cameraMode);
  const reset = useSim((s) => s.cameraReset);
  const controls = useRef<OrbitImpl>(null);
  const { camera, gl } = useThree();
  const trans = useRef({ t: 0, active: true, fromPos: new Vector3(), fromTarget: new Vector3() });
  const anchor = useRef(new Vector3());
  const look = useRef({ yaw: 0, pitch: -3 });

  const lastReset = useRef(reset);
  useEffect(() => {
    const isReset = lastReset.current !== reset;
    lastReset.current = reset;
    // free camera keeps the current view unless explicitly reset
    trans.current.active = mode !== "free" || isReset;
    trans.current.t = 0;
    trans.current.fromPos.copy(camera.position);
    trans.current.fromTarget.copy(controls.current?.target ?? tmpB);
    look.current = { yaw: 0, pitch: -3 };
    (camera as PerspectiveCamera).fov = mode === "bridge" ? 55 : 45;
    camera.updateProjectionMatrix();
  }, [mode, reset, camera]);

  // drag-to-look on the bridge
  useEffect(() => {
    if (mode !== "bridge") return;
    const el = gl.domElement;
    let down = false;
    let lx = 0, ly = 0;
    const dn = (e: PointerEvent) => ((down = true), (lx = e.clientX), (ly = e.clientY));
    const up = () => (down = false);
    const mv = (e: PointerEvent) => {
      if (!down) return;
      look.current.yaw = Math.max(-170, Math.min(170, look.current.yaw + (e.clientX - lx) * 0.15));
      look.current.pitch = Math.max(-35, Math.min(20, look.current.pitch - (e.clientY - ly) * 0.15));
      lx = e.clientX;
      ly = e.clientY;
    };
    el.addEventListener("pointerdown", dn);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointermove", mv);
    return () => {
      el.removeEventListener("pointerdown", dn);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointermove", mv);
    };
  }, [mode, gl]);

  useFrame((state, dt) => {
    const c = controls.current;
    if (!c) return;
    const tr = trans.current;
    const os = engine.sim.poses(engine.time)[0];
    const osP = tmpA.set(os.x, 0, -os.y);
    const dPos = new Vector3();
    const dTarget = new Vector3();
    desired(mode, look.current, dPos, dTarget, useSim.getState().shot, state.clock.elapsedTime);

    if (mode === "bridge" || mode === "cinematic") c.enabled = false;
    if (mode === "bridge") {
      c.enabled = false;
      const amp = SEA_STATE_AMP[useSim.getState().env.seaState] ?? 1;
      dPos.y += waveHeight(dPos.x, dPos.z, waveClock.current, amp, 0) * 0.3;
    }
    if (tr.active) {
      tr.t = Math.min(1, tr.t + dt / 1.4);
      const k = tr.t < 0.5 ? 4 * tr.t ** 3 : 1 - (-2 * tr.t + 2) ** 3 / 2;
      state.camera.position.lerpVectors(tr.fromPos, dPos, k);
      c.target.lerpVectors(tr.fromTarget, dTarget, k);
      if (tr.t >= 1) tr.active = false;
      anchor.current.copy(mode === "tactical" ? dTarget : osP);
    } else if (mode === "bridge" || mode === "cinematic") {
      state.camera.position.copy(dPos);
      c.target.copy(dTarget);
    } else {
      c.enabled = true;
      // follow: carry the user's orbit offset along with the moving anchor
      const a = mode === "tactical" ? dTarget : mode === "follow" ? osP : null;
      if (a) {
        const delta = a.clone().sub(anchor.current);
        state.camera.position.add(delta);
        c.target.add(delta);
        anchor.current.copy(a);
      }
    }
    if (state.camera.position.y < 4) state.camera.position.y = 4;
    if (mode === "bridge" || mode === "cinematic") state.camera.lookAt(c.target);
    else c.update();
  });

  return <OrbitControls ref={controls as never} makeDefault enableDamping dampingFactor={0.12} maxPolarAngle={Math.PI / 2 - 0.03} minDistance={25} maxDistance={45000} />;
}

function Lighting({ env, flashEl }: { env: ReturnType<typeof useSim.getState>["env"]; flashEl: { current: HTMLDivElement | null } }) {
  const pal = useMemo(() => palette(env), [env]);
  const chart = useSim((s) => s.scenario.chart);
  const night = Math.min(1, pal.lightsOn / 4);
  const sun = useRef<DirectionalLight>(null);
  const { scene, gl } = useThree();
  useEffect(() => {
    scene.fog = new FogExp2(pal.fog.getHex(), pal.fogDensity);
    gl.toneMappingExposure = pal.exposure;
    setShipNight(night > 0.3 ? night * 2.2 : 0);
  }, [pal, scene, gl, night]);
  useFrame(({ controls, camera }) => {
    if (scene.fog instanceof FogExp2) scene.fog.density = pal.fogDensity * fogScale(camera.position.y);
    const t = (controls as unknown as OrbitImpl | null)?.target;
    if (!sun.current || !t) return;
    sun.current.position.copy(t).addScaledVector(pal.sunDir, 2000);
    sun.current.target.position.copy(t);
    sun.current.target.updateMatrixWorld();
  });
  return (
    <>
      <SkyDome pal={pal} />
      <hemisphereLight args={[pal.hemiSky, pal.hemiGround, pal.hemiIntensity]} />
      <directionalLight
        ref={sun}
        color={pal.sunColor}
        intensity={pal.sunIntensity}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-450}
        shadow-camera-right={450}
        shadow-camera-top={450}
        shadow-camera-bottom={-450}
        shadow-camera-near={10}
        shadow-camera-far={5000}
        shadow-bias={-0.0004}
      />
      {pal.stars && <Stars radius={20000} depth={8000} count={4000} factor={220} saturation={0} fade speed={0} />}
      <Ocean pal={pal} seaState={env.seaState} windKn={env.windKn} timeRef={waveClock} />
      <Rain intensity={env.rain} />
      <VesselLayer lights={pal.lightsOn} seaState={env.seaState} />
      {chart === "dover" && <DoverChart night={night} />}
      <Lightning active={env.rain >= 0.6 && env.windKn >= 30} flashEl={flashEl} />
      <PostFX night={night} />
    </>
  );
}

/** Wave animation runs in real time while playing and freezes on pause. */
function WaveClock() {
  useFrame((_, dt) => {
    if (useSim.getState().playing) waveClock.current += Math.min(dt, 0.1);
  });
  return null;
}

export default function Scene({ active }: { active: boolean }) {
  const env = useSim((s) => s.env);
  const flashEl = useRef<HTMLDivElement>(null);
  return (
    <div className="absolute inset-0">
    <Canvas
      shadows="percentage"
      frameloop={active ? "always" : "never"}
      dpr={[1, 1.75]}
      camera={{ position: [0, 6000, 4000], fov: 45, near: 2, far: 130000 }}
      gl={{ antialias: true, toneMapping: ACESFilmicToneMapping, powerPreference: "high-performance" }}
      onPointerMissed={() => undefined}
    >
      <WaveClock />
      <Lighting env={env} flashEl={flashEl} />
      <CameraRig />
    </Canvas>
    <VesselLabels />
    <div ref={flashEl} className="pointer-events-none absolute inset-0 bg-[#dfe8ff] opacity-0 mix-blend-screen" />
    </div>
  );
}
