"use client";
// Post-processing (bloom, ACES tone mapping, vignette) and storm lightning. Visual only.
import { useFrame } from "@react-three/fiber";
import { Bloom, EffectComposer, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { useRef } from "react";
import type { AmbientLight } from "three";
import { audio } from "@/ui/audio";

export function PostFX({ night }: { night: number }) {
  return (
    // MSAA render targets render black on some GPUs; SMAA restores edge quality instead
    <EffectComposer multisampling={0}>
      <Bloom mipmapBlur luminanceThreshold={1} luminanceSmoothing={0.2} intensity={0.35 + night * 0.9} radius={0.75} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <Vignette eskil={false} offset={0.28} darkness={0.55} />
      <SMAA />
    </EffectComposer>
  );
}

/** Lightning flashes while a storm is set (heavy rain and strong wind); thunder follows with a delay. */
export function Lightning({ active, flashEl }: { active: boolean; flashEl: { current: HTMLDivElement | null } }) {
  const amb = useRef<AmbientLight>(null);
  const next = useRef(3);
  const flash = useRef(0);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (active && t > next.current) {
      flash.current = 1;
      next.current = t + 4 + ((t * 7919) % 9); // irregular interval, decorative only
      const dist = 1 + ((t * 104729) % 3);
      setTimeout(() => audio.thunder(1 / dist), dist * 900);
    }
    // double-pulse flicker
    const f = flash.current;
    const k = f > 0.8 ? 1 : f > 0.6 ? 0.2 : f > 0.4 ? 0.8 : f * 0.6;
    if (amb.current) amb.current.intensity = active ? k * 4 : 0;
    if (flashEl.current) flashEl.current.style.opacity = String(active ? k * 0.32 : 0);
    flash.current = Math.max(0, f - dt * 2.2);
  });
  return <ambientLight ref={amb} color="#cfe0ff" intensity={0} />;
}
