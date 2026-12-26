"use client";
// Camera-following radial-LOD ocean with Gerstner waves, fresnel sky reflection, sun glint, crest foam and fog.
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BackSide, BufferAttribute, BufferGeometry, Color, Mesh, ShaderMaterial, Vector3, Vector4 } from "three";
import { FADE_FAR, FADE_NEAR, SEA_STATE_AMP, WAVES, fogScale, type Palette } from "./environment";

function radialGrid(rings = 150, segs = 160, first = 2.2, growth = 1.043) {
  const a = first / (growth - 1);
  const radii = [0];
  for (let i = 1; i <= rings; i++) radii.push(a * (Math.pow(growth, i) - 1));
  const pos = new Float32Array((1 + rings * segs) * 3);
  let k = 3;
  for (let i = 1; i <= rings; i++)
    for (let j = 0; j < segs; j++) {
      const th = (j / segs) * Math.PI * 2;
      pos[k++] = Math.cos(th) * radii[i];
      pos[k++] = 0;
      pos[k++] = Math.sin(th) * radii[i];
    }
  const idx: number[] = [];
  for (let j = 0; j < segs; j++) idx.push(0, 1 + ((j + 1) % segs), 1 + j);
  for (let i = 1; i < rings; i++)
    for (let j = 0; j < segs; j++) {
      const a0 = 1 + (i - 1) * segs + j;
      const a1 = 1 + (i - 1) * segs + ((j + 1) % segs);
      const b0 = a0 + segs;
      const b1 = a1 + segs;
      idx.push(a0, a1, b1, a0, b1, b0);
    }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const vert = /* glsl */ `
uniform float uTime; uniform float uAmp; uniform vec4 uWaves[5];
varying vec3 vWorld; varying float vHeight; varying float vFade;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float dist = length(wp.xyz - cameraPosition);
  float fade = 1.0 - smoothstep(${FADE_NEAR.toFixed(1)}, ${FADE_FAR.toFixed(1)}, dist);
  vec3 disp = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    vec4 w = uWaves[i];
    float k = 6.2831853 / w.y;
    vec2 d = vec2(cos(w.x), sin(w.x));
    float th = k * dot(d, wp.xz) - sqrt(9.81 * k) * uTime;
    float A = uAmp * w.z * fade;
    disp.xz += w.w * A * d * cos(th);
    disp.y += A * sin(th);
  }
  wp.xyz += disp;
  vWorld = wp.xyz; vHeight = disp.y; vFade = fade;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const frag = /* glsl */ `
uniform float uTime; uniform float uAmp; uniform vec4 uWaves[5];
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunI;
uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uFog; uniform float uFogDensity;
uniform vec3 uDeep; uniform vec3 uShallow; uniform float uChop;
varying vec3 vWorld; varying float vHeight; varying float vFade;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec2 p = vWorld.xz;
  float dist = length(vWorld - cameraPosition);
  // Gerstner slope, faded by view distance to avoid aliasing from altitude
  float nf = 1.0 - smoothstep(500.0, 4500.0, dist);
  vec2 grad = vec2(0.0);
  for (int i = 0; i < 5; i++) {
    vec4 w = uWaves[i];
    float k = 6.2831853 / w.y; vec2 d = vec2(cos(w.x), sin(w.x));
    float th = k * dot(d, p) - sqrt(9.81 * k) * uTime;
    grad += uAmp * w.z * nf * k * d * cos(th);
  }
  // capillary / wind ripples, faded with distance to avoid aliasing
  float rf = exp(-dist / 700.0) * uChop;
  const int R = 6;
  for (int j = 0; j < R; j++) {
    float fj = float(j);
    float a = fj * 2.39996 + 0.3;
    float l = 9.0 / pow(1.55, fj);
    float k = 6.2831853 / l; vec2 d = vec2(cos(a), sin(a));
    float th = k * dot(d, p) - sqrt(9.81 * k) * uTime + fj * 1.7;
    grad += rf * 0.05 * d * cos(th) * (1.0 - fj * 0.08);
  }
  // large-scale wind streaks
  float n = noise(p * 0.004 + uTime * 0.01) * 0.6 + noise(p * 0.017 - uTime * 0.02) * 0.4;
  grad += (n - 0.5) * 0.035;
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = max(dot(N, V), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R3 = reflect(-V, N); R3.y = abs(R3.y);
  vec3 sky = mix(uHorizon, uZenith, pow(clamp(R3.y, 0.0, 1.0), 0.45));
  float sd = max(dot(R3, uSunDir), 0.0);
  vec3 spec = uSunColor * uSunI * (pow(sd, 900.0) * 9.0 + pow(sd, 90.0) * 0.35) * smoothstep(-0.05, 0.08, uSunDir.y + 0.04);
  float crest = clamp(vHeight / max(uAmp * 1.6, 0.05) + 0.5, 0.0, 1.0);
  float lit = 0.35 + 0.65 * clamp(uSunDir.y * 2.0, 0.0, 1.0);
  vec3 body = mix(uDeep, uShallow, crest * 0.55 + 0.15 * max(dot(N, uSunDir), 0.0)) * lit * (0.6 + 0.4 * uSunI / 2.6);
  vec3 col = mix(body, sky, fres) + spec;
  // whitecaps: only on the steepest crests, broken into wind-aligned streaks, lit by the actual sky light
  vec2 q = vec2(p.x * 0.9 + p.y * 0.45, p.y * 0.9 - p.x * 0.45);
  float streak = noise(q * vec2(0.55, 0.16) + uTime * 0.25) * 0.65 + noise(q * 1.7 - uTime * 0.6) * 0.35;
  float foam = smoothstep(0.86, 1.0, crest) * smoothstep(0.62, 0.85, streak) * clamp((uAmp - 1.0) / 2.0, 0.0, 1.0) * vFade;
  col = mix(col, vec3(0.82, 0.88, 0.92) * lit * (0.25 + 0.75 * min(uSunI / 2.6, 1.0)), foam * 0.6);
  float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFog, fogF);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function Ocean({ pal, seaState, windKn, timeRef }: { pal: Palette; seaState: number; windKn: number; timeRef: { current: number } }) {
  const mesh = useRef<Mesh>(null);
  const geo = useMemo(() => radialGrid(), []);
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: {
          uTime: { value: 0 },
          uAmp: { value: 1 },
          uWaves: { value: WAVES.map((w) => new Vector4(...w)) },
          uSunDir: { value: new Vector3() },
          uSunColor: { value: new Color() },
          uSunI: { value: 1 },
          uZenith: { value: new Color() },
          uHorizon: { value: new Color() },
          uFog: { value: new Color() },
          uFogDensity: { value: 0.0001 },
          uDeep: { value: new Color() },
          uShallow: { value: new Color() },
          uChop: { value: 1 },
        },
      }),
    [],
  );
  const u = mat.uniforms;
  u.uAmp.value = SEA_STATE_AMP[seaState] ?? 1;
  u.uChop.value = 0.5 + seaState * 0.2 + windKn / 40;
  u.uSunDir.value.copy(pal.sunDir);
  u.uSunColor.value.copy(pal.sunColor);
  u.uSunI.value = pal.sunIntensity;
  u.uZenith.value.copy(pal.zenith);
  u.uHorizon.value.copy(pal.horizon);
  u.uFog.value.copy(pal.fog);
  u.uFogDensity.value = pal.fogDensity;
  u.uDeep.value.copy(pal.waterDeep);
  u.uShallow.value.copy(pal.waterShallow);

  useFrame(({ camera }) => {
    u.uTime.value = timeRef.current;
    u.uFogDensity.value = pal.fogDensity * fogScale(camera.position.y);
    // follow camera in 2 m steps so near-field vertices do not swim
    mesh.current?.position.set(Math.round(camera.position.x / 2.2) * 2.2, 0, Math.round(camera.position.z / 2.2) * 2.2);
  });
  return <mesh ref={mesh} geometry={geo} material={mat} frustumCulled={false} renderOrder={-1} />;
}

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() { vDir = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;
const skyFrag = /* glsl */ `
uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunI; uniform float uHaze;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.42));
  float s = max(dot(d, uSunDir), 0.0);
  col += uSunColor * uSunI * (pow(s, 2200.0) * 30.0 * (1.0 - uHaze) + pow(s, 12.0) * 0.18 + pow(s, 3.0) * 0.06);
  col = mix(col, uHorizon, smoothstep(0.08, -0.02, d.y) * uHaze + smoothstep(0.02, -0.04, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function SkyDome({ pal }: { pal: Palette }) {
  const mesh = useRef<Mesh>(null);
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: skyVert,
        fragmentShader: skyFrag,
        side: BackSide,
        depthWrite: false,
        uniforms: { uZenith: { value: new Color() }, uHorizon: { value: new Color() }, uSunDir: { value: new Vector3() }, uSunColor: { value: new Color() }, uSunI: { value: 1 }, uHaze: { value: 0 } },
      }),
    [],
  );
  mat.uniforms.uZenith.value.copy(pal.zenith);
  mat.uniforms.uHorizon.value.copy(pal.horizon);
  mat.uniforms.uSunDir.value.copy(pal.sunDir);
  mat.uniforms.uSunColor.value.copy(pal.sunColor);
  mat.uniforms.uSunI.value = pal.sunIntensity;
  mat.uniforms.uHaze.value = Math.min(1, pal.fogDensity * 4000);
  useFrame(({ camera }) => mesh.current?.position.copy(camera.position));
  return (
    <mesh ref={mesh} material={mat} renderOrder={-2} frustumCulled={false}>
      <sphereGeometry args={[60000, 32, 16]} />
    </mesh>
  );
}
