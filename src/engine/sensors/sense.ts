// One fixed step of the sensor layer: truth → raw observations (noise models) → filtered estimates
// (Kalman fusion + track management) → diagnostics. Noise generation and filtering are separate stages;
// only `Observations` crosses from the first to the second.
import { KN, NM, ORIGIN, VESSEL_SPECS, bearingOf, clamp, norm180, norm360, rad, velocity } from "../math";
import type { Environment, SimParams, VesselState } from "../types";
import { lvl, positionLimitM } from "./config";
import { P0, polarCov, posSigma, predict, update, velSigma } from "./kalman";
import { WAVE_FROM, shipMotion } from "./motion";
import { Stream, gaussMarkov, newGnssError, stepGnssError, streamSeed } from "./noise";
import type { AisReport, FalseEcho, Motion, Observations, OwnEstimate, RadarPlot, SensorConfig, SensorDiag, SensorState, SensorStatus, TrackState } from "./types";

export interface SenseEvent {
  kind: "sensor" | "acquire" | "warning";
  title: string;
  detail?: string;
  targetId?: string;
}

export interface SenseResult {
  sensors: SensorState;
  obs: Observations;
  own: OwnEstimate;
  tracks: Record<string, TrackState>;
  diag: SensorDiag[];
  motion: Motion;
  events: SenseEvent[];
}

const Q_OWN = 0.02;
const Q_TGT = 0.01;
const GATE = 13.8; // χ²(2) 99.9 %
const LOST_S = 45;
const COAST_S = 12;
const AIS_PERIOD = 10;

const fixed = (v: number, dp = 1) => (Number.isFinite(v) ? v.toFixed(dp) : "—");

export function initSensors(seed: number, vessels: VesselState[]): SensorState {
  const rng: Record<string, number> = {};
  for (const n of ["gnss", "gyro", "compass", "log", "rot", "radar", "clutter"]) rng[n] = streamSeed(seed, n);
  for (const v of vessels.slice(1)) rng[`ais:${v.id}`] = streamSeed(seed, `ais:${v.id}`);
  const c = new Stream(streamSeed(seed, "compass-coef"));
  const scale = [0.5, 2.5, 2, 1, 0.5];
  return {
    rng,
    ownGnss: newGnssError(),
    aisGnss: Object.fromEntries(vessels.slice(1).map((v) => [v.id, newGnssError()])),
    gyro: { bias: 0, drift: 0, ballistic: 0, failedUntil: -1, lastOk: 0 },
    compass: { coef: scale.map((s) => (c.u() * 2 - 1) * s) as [number, number, number, number, number], lastOk: 0 },
    log: { bias: 0, value: vessels[0].speed, failedUntil: -1, lastOk: 0 },
    rot: { bias: 0, value: 0, failedUntil: -1, lastOk: 0 },
    radar: { failedUntil: -1, lastOk: 0 },
    echoes: [],
    fade: {},
    echoSeq: 0,
    gnssRejects: 0,
  };
}

/** Magnetic deviation (deg) — classic five-coefficient curve δ = A + B sinH + C cosH + D sin2H + E cos2H. */
export const deviation = (coef: number[], h: number, level: number) => {
  const r = rad(h);
  return level * (coef[0] + coef[1] * Math.sin(r) + coef[2] * Math.cos(r) + coef[3] * Math.sin(2 * r) + coef[4] * Math.cos(2 * r));
};

export interface SenseInput {
  t: number;
  dt: number;
  seed: number;
  vessels: VesselState[];
  prevVessels: VesselState[] | null;
  cfg: SensorConfig;
  env: Environment;
  params: SimParams;
  prev: { sensors: SensorState; own: OwnEstimate; tracks: Record<string, TrackState>; obs: Observations } | null;
}

export function sense(inp: SenseInput): SenseResult {
  const { t, dt, cfg, env, vessels } = inp;
  const os = vessels[0];
  const prevOs = inp.prevVessels?.[0] ?? null;
  const S: SensorState = inp.prev ? structuredClone(inp.prev.sensors) : initSensors(inp.seed, vessels);
  const stream = (name: string) => new Stream(S.rng[name] ?? streamSeed(inp.seed, name));
  const save = (name: string, s: Stream) => (S.rng[name] = s.s);
  const events: SenseEvent[] = [];
  const spec = VESSEL_SPECS[os.type];
  const D = lvl(cfg, "dropouts");
  const motionLvl = lvl(cfg, "vesselMotion");
  const motion = shipMotion(t, os, prevOs, env, motionLvl, dt);
  const tilt = Math.hypot(motion.roll, motion.pitch);
  const H = os.heading;

  // ── GNSS (own ship) ─────────────────────────────────────────────────────────
  const maxM = positionLimitM(cfg);
  const gs = stream("gnss");
  const jam = lvl(cfg, "jamming");
  const g = stepGnssError(S.ownGnss, { t, dt, level: lvl(cfg, "gnss"), maxM, jamming: jam, spoofing: lvl(cfg, "spoofing"), dropouts: D, obstruction: cfg.gnssObstruction * (cfg.channels.gnss.on ? 1 : 0) * (1 + Math.abs(motion.roll) / 10) }, gs);
  save("gnss", gs);
  S.ownGnss = g.state;
  // uncompensated antenna lever arm: mast-top displacement from roll/pitch
  const lx = spec.mast * Math.sin(rad(motion.roll));
  const ly = -spec.mast * Math.sin(rad(motion.pitch));
  let ex = g.ex + lx * Math.cos(rad(H)) + ly * Math.sin(rad(H));
  let ey = g.ey - lx * Math.sin(rad(H)) + ly * Math.cos(rad(H));
  const em = Math.hypot(ex, ey);
  if (em > maxM && em > 0) {
    ex *= maxM / em;
    ey *= maxM / em;
  }
  const gnss = g.state.outage ? null : { x: os.x + ex, y: os.y + ey, sigma: g.reported };

  // ── AIS (targets report their own GNSS positions) ───────────────────────────
  const ais: AisReport[] = [];
  for (const v of vessels.slice(1)) {
    const key = `ais:${v.id}`;
    const as = stream(key);
    if (!S.aisGnss[v.id]) S.aisGnss[v.id] = newGnssError();
    const a = stepGnssError(S.aisGnss[v.id], { t, dt, level: lvl(cfg, "gnss"), maxM, jamming: jam, spoofing: 0, dropouts: D, obstruction: 0.2 * (cfg.channels.gnss.on ? 1 : 0) }, as);
    S.aisGnss[v.id] = a.state;
    const n1 = as.n(), n2 = as.n(), u = as.u();
    save(key, as);
    const slot = [...v.id].reduce((h, c) => h + c.charCodeAt(0), 0) % AIS_PERIOD;
    if (!v.aisOff && t % AIS_PERIOD === slot && !a.state.outage && u > 0.05 * D) {
      ais.push({ id: v.id, x: v.x + a.ex, y: v.y + a.ey, sog: Math.max(0, v.speed + 0.1 * lvl(cfg, "gnss") * n1), cog: norm360(v.heading + 0.5 * lvl(cfg, "gnss") * n2), sigma: a.reported });
    }
  }

  // ── Gyrocompass ─────────────────────────────────────────────────────────────
  const G = lvl(cfg, "gyroDrift");
  const gy = stream("gyro");
  const gn = gy.n(), gu = gy.u(), gu2 = gy.u();
  const driftSign = streamSeed(inp.seed, "gyro-sign") & 1 ? 1 : -1;
  S.gyro.bias = gaussMarkov(S.gyro.bias, 0.4 * G, 1800, dt, gy.n());
  S.gyro.drift = clamp(S.gyro.drift + (driftSign * G * 8 * dt) / 3600, -15, 15); // 8°/h at level 1 = failing gyro
  S.gyro.ballistic += (G * (motion.accel * 6 + motion.rot * 1.5) - S.gyro.ballistic) * Math.min(1, dt / 40);
  const speedErr = (G * 0.3 * os.speed * Math.cos(rad(H))) / (5 * Math.PI * Math.cos(rad(ORIGIN.lat)));
  const unstable = Math.abs(motion.rot) > 0.3 ? 2 : 1;
  if (t >= S.gyro.failedUntil && gu < 0.0002 * D) {
    S.gyro.failedUntil = t + 120 + 180 * gu2;
    events.push({ kind: "sensor", title: "Gyrocompass failure", detail: "Heading reference switched to magnetic compass." });
  }
  const gyroUp = t >= S.gyro.failedUntil && !cfg.failures.gyro;
  if (inp.prev && cfg.failures.gyro && inp.prev.obs.gyro !== null) events.push({ kind: "sensor", title: "Gyrocompass failure", detail: "Heading reference switched to magnetic compass." });
  if (inp.prev && gyroUp && inp.prev.obs.gyro === null) events.push({ kind: "sensor", title: "Gyrocompass restored" });
  const gyroMeas = gyroUp ? norm360(H + S.gyro.bias + S.gyro.drift + S.gyro.ballistic + speedErr + (0.03 + 0.15 * G) * unstable * gn * (G > 0 ? 1 : 0)) : null;
  if (gyroUp) S.gyro.lastOk = t;
  save("gyro", gy);

  // ── Magnetic compass ────────────────────────────────────────────────────────
  const C = lvl(cfg, "compassDeviation");
  const cs = stream("compass");
  const swing = (0.2 * C + 0.08 * motion.rollAmp) * cs.n();
  save("compass", cs);
  const magnetic = norm360(H + deviation(S.compass.coef, H, C) + swing + C * motion.rot * 2);
  S.compass.lastOk = t;

  const heading = gyroMeas ?? magnetic;
  const headingSource: Observations["headingSource"] = gyroMeas !== null ? "gyro" : "magnetic";
  if (inp.prev && inp.prev.obs.headingSource !== headingSource) events.push({ kind: "sensor", title: `Heading source: ${headingSource.toUpperCase()}` });

  // ── Speed log ───────────────────────────────────────────────────────────────
  const SL = lvl(cfg, "speedLog");
  const ls = stream("log");
  const ln = ls.n(), lu = ls.u(), lu2 = ls.u();
  S.log.bias = gaussMarkov(S.log.bias, 0.04 * SL, 3600, dt, ls.n());
  save("log", ls);
  const fluct = SL * 0.25 * motion.hs * Math.sin((2 * Math.PI * t) / 9);
  const target = os.speed * (1 + S.log.bias) + fluct;
  S.log.value += SL > 0 ? (target - S.log.value) * Math.min(1, dt / (8 * SL)) : target - S.log.value;
  if (t >= S.log.failedUntil && lu < 0.0003 * D) S.log.failedUntil = t + 60 + 240 * lu2;
  const logUp = t >= S.log.failedUntil && !cfg.failures.log;
  if (inp.prev && !logUp && inp.prev.obs.log !== null) events.push({ kind: "sensor", title: "Speed log failure", detail: "Dead reckoning continues on the last velocity estimate." });
  if (logUp) S.log.lastOk = t;
  const logMeas = logUp ? Math.max(0, S.log.value + (0.05 + 0.15 * SL) * ln * (SL > 0 ? 1 : 0)) : null;

  // ── Rate-of-turn sensor ─────────────────────────────────────────────────────
  const RT = lvl(cfg, "rotSensor");
  const rs = stream("rot");
  const rn = rs.n(), ru = rs.u(), ru2 = rs.u();
  S.rot.bias = gaussMarkov(S.rot.bias, 0.05 * RT, 1200, dt, rs.n());
  save("rot", rs);
  S.rot.value += RT > 0 ? (motion.rot - S.rot.value) * Math.min(1, dt / (4 * RT)) : motion.rot - S.rot.value;
  if (t >= S.rot.failedUntil && ru < 0.0003 * D) S.rot.failedUntil = t + 30 + 120 * ru2;
  const rotUp = t >= S.rot.failedUntil;
  if (rotUp) S.rot.lastOk = t;
  const rotMeas = rotUp ? S.rot.value + S.rot.bias + 0.08 * RT * rn : null;

  // ── Radar ───────────────────────────────────────────────────────────────────
  const Q = cfg.radarQuality;
  const N = lvl(cfg, "radarNoise");
  const SC = lvl(cfg, "seaClutter");
  const RC = lvl(cfg, "rainClutter");
  const FT = lvl(cfg, "falseTargets");
  const MD = lvl(cfg, "missedDetections");
  const rr = stream("radar");
  const radarFailRoll = rr.u(), radarFailLen = rr.u(), sweepRoll = rr.u();
  if (t >= S.radar.failedUntil && radarFailRoll < 0.0003 * D) {
    S.radar.failedUntil = t + 30 + 60 * radarFailLen;
    events.push({ kind: "sensor", title: "Radar failure", detail: "No radar video — targets coast on last estimates." });
  }
  const radarUp = t >= S.radar.failedUntil && sweepRoll >= 0.03 * D && !cfg.failures.radar;
  if (inp.prev && cfg.failures.radar && inp.prev.obs.radarUp) events.push({ kind: "sensor", title: "Radar failure", detail: "No radar video — targets coast on last estimates." });
  if (inp.prev && !inp.prev.obs.radarUp && radarUp && t - S.radar.lastOk > 5) events.push({ kind: "sensor", title: "Radar video restored" });
  if (radarUp) S.radar.lastOk = t;
  const seaIndex = SC * (env.seaState / 6 + env.windKn / 60);
  const rainIndex = RC * env.rain;
  const suppression = 1 - 0.5 * Q;
  const clutterDb = (R: number) => (25 * seaIndex * Math.exp(-R / (1.2 * NM)) + 15 * rainIndex * (R < 8 * NM ? 1 : 0.3)) * suppression;
  const sr = (R: number) => (N > 0 ? (8 + 0.0015 * R) * (1 + 3 * N) * (1 + clutterDb(R) / 40) : 0);
  const sb = (N > 0 ? 0.2 * (1 + 2.5 * N) * (1.3 - 0.6 * Q) : 0) + 0.08 * tilt;
  const hA = spec.mast;
  const plots: RadarPlot[] = [];
  const pd: Record<string, number> = {};
  const measure = (src: string, x: number, y: number, rcs: number, hT: number) => {
    const dx = x - os.x;
    const dy = y - os.y;
    const R = Math.hypot(dx, dy);
    const horizon = 2.23 * (Math.sqrt(hA) + Math.sqrt(hT)) * NM;
    // Swerling-like fluctuation: temporally correlated fading (τ 20 s) so misses come in runs
    S.fade[src] = gaussMarkov(S.fade[src] ?? 0, 5 * Math.min(1, MD), 20, dt, rr.n());
    const snr = rcs - 40 * Math.log10(Math.max(R, 50) / NM) + 22 + 8 * Q - rainIndex * 0.6 * (R / NM) - clutterDb(R) + S.fade[src];
    const pModel = 1 / (1 + Math.exp(-(snr - 8) / 2.5));
    const p = R > horizon ? 0 : 1 - Math.min(1, MD) * (1 - pModel);
    pd[src] = p;
    const u = rr.u(), n1 = rr.n(), n2 = rr.n();
    if (!radarUp || u >= p) return;
    const s = sr(R);
    const range = Math.max(30, R + s * n1);
    // bearing measured relative to the ship's head, converted to true with the heading in use
    const rel = norm180(bearingOf(dx, dy) - H) + sb * n2;
    plots.push({ src, x: 0, y: 0, range, bearing: norm360(rel + heading), sr: s, sb });
  };
  for (const v of vessels.slice(1)) measure(v.id, v.x, v.y, VESSEL_SPECS[v.type].rcs, VESSEL_SPECS[v.type].mast * 0.8);

  // persistent false echoes (sea spikes, rain cells): physical clutter features that may form tracks
  const cl = stream("clutter");
  const spawnRoll = cl.u(), kindRoll = cl.u(), rRoll = cl.u(), bRoll = cl.u(), lifeRoll = cl.u(), vRoll = cl.u();
  for (const k of Object.keys(S.fade)) if (k.startsWith("F") && !S.echoes.some((e) => e.id === k)) delete S.fade[k];
  S.echoes = S.echoes.filter((e) => e.until > t).map((e) => ({ ...e, x: e.x + e.vx * dt, y: e.y + e.vy * dt }));
  if (FT > 0 && spawnRoll < FT * (seaIndex + rainIndex) * 0.004 * dt && S.echoes.length < 12) {
    const rain = rainIndex > 0 && (seaIndex === 0 || kindRoll < rainIndex / (seaIndex + rainIndex));
    const R = (rain ? 1 + 5 * rRoll : 0.4 + 1.8 * rRoll) * NM;
    const b = rad(bRoll * 360);
    const drift = rain ? velocity(WAVE_FROM + 180, env.windKn * 0.4) : velocity(vRoll * 360, vRoll * 1.5);
    S.echoSeq += 1;
    const echo: FalseEcho = { id: `F${S.echoSeq}`, x: os.x + Math.sin(b) * R, y: os.y + Math.cos(b) * R, vx: drift.vx, vy: drift.vy, until: t + 90 + 210 * lifeRoll, kind: rain ? "rain" : "sea" };
    S.echoes.push(echo);
  }
  for (const e of S.echoes) measure(e.id, e.x, e.y, e.kind === "rain" ? 16 : 12, 3);
  // transient clutter returns (displayed; rejected by the M-of-N track initiation filter)
  const clutter: [number, number][] = [];
  const nSea = radarUp ? cl.poisson(seaIndex * 25, 80) : 0;
  const nRain = radarUp ? cl.poisson(rainIndex * 20, 80) : 0;
  for (let i = 0; i < nSea + nRain; i++) {
    const R = (i < nSea ? 0.15 + 1.85 * cl.u() ** 2 : 1 + 5 * cl.u()) * NM;
    const b = rad(cl.u() * 360);
    clutter.push([Math.sin(b) * R, Math.cos(b) * R]);
  }
  save("radar", rr);
  save("clutter", cl);

  // ── Own-ship estimation (Kalman) ────────────────────────────────────────────
  const mode = cfg.ownPositioning;
  const prevOwn = inp.prev?.own;
  let x: number[];
  let P: number[];
  if (!prevOwn) {
    // departure fix: GNSS if available, else the known starting position
    const v0 = velocity(heading, logMeas ?? os.speed);
    x = [gnss?.x ?? os.x, gnss?.y ?? os.y, v0.vx, v0.vy];
    P = P0((gnss?.sigma ?? 10) ** 2, 0.25);
  } else {
    // rotate the velocity by the measured turn rate (ROT sensor, else heading change)
    const turn = rad((rotMeas ?? norm180(heading - prevOwn.heading) / dt) * dt);
    const vx = prevOwn.vx * Math.cos(turn) + prevOwn.vy * Math.sin(turn);
    const vy = -prevOwn.vx * Math.sin(turn) + prevOwn.vy * Math.cos(turn);
    ({ x, P } = predict([prevOwn.x, prevOwn.y, vx, vy], prevOwn.P, dt, mode === "gnss" ? 0.05 : Q_OWN));
    if (mode !== "gnss" && logMeas !== null) {
      const v = velocity(heading, logMeas);
      const sAlong = (0.1 + 0.03 * logMeas + 0.3 * SL) * KN;
      const sCross = Math.max(0.05, logMeas * KN * rad(headingSource === "gyro" ? 0.5 + 2 * G : 2 + 3 * C));
      // along/cross-track velocity uncertainty, rotated like a unit-range polar measurement
      const R = polarCov(1, heading, sAlong, deg(sCross));
      ({ x, P } = update(x, P, 2, [v.vx, v.vy], R));
    }
    if (mode !== "dr" && gnss) {
      const r2 = gnss.sigma ** 2;
      const u = update(x, P, 0, [gnss.x, gnss.y], [r2, 0, r2]);
      if (u.d2 < GATE) {
        ({ x, P } = u);
        S.gnssRejects = 0;
      } else if (++S.gnssRejects >= 20) {
        x = [gnss.x, gnss.y, x[2], x[3]];
        P = P0(r2, P[10]);
        S.gnssRejects = 0;
        events.push({ kind: "sensor", title: "GNSS position step accepted", detail: "Persistent disagreement with dead reckoning — estimate reset to the GNSS fix." });
      }
    }
  }
  if (inp.prev) {
    if (inp.prev.obs.gnss && !gnss) events.push({ kind: "sensor", title: "GNSS fix lost", detail: jam > 0 ? "Loss of signal (simulated jamming) — dead reckoning on gyro and log." : "Loss of fix — dead reckoning on gyro and log." });
    if (!inp.prev.obs.gnss && gnss) events.push({ kind: "sensor", title: "GNSS fix restored", detail: "Receiver reacquiring — accuracy reduced for 30 s." });
  }
  const own: OwnEstimate = { x: x[0], y: x[1], vx: x[2], vy: x[3], P, heading, speed: Math.hypot(x[2], x[3]) / KN, rot: rotMeas, posSigma: posSigma(P), mode };

  // ── Target tracking ─────────────────────────────────────────────────────────
  for (const p of plots) {
    p.x = own.x + p.range * Math.sin(rad(p.bearing));
    p.y = own.y + p.range * Math.cos(rad(p.bearing));
  }
  // Targets are filtered ARPA-style in own-ship-relative position with absolute (true) velocity:
  // rel' = rel + (v_target − v_own)·dt, own velocity being a known input. Radar tracks therefore do not
  // depend on the GNSS position; AIS (absolute) reports are converted with the own position estimate.
  const tracks: Record<string, TrackState> = {};
  for (const [id, tr] of Object.entries(inp.prev?.tracks ?? {})) {
    if (tr.status === "lost") {
      if (t - tr.lastSeen < 120) tracks[id] = { ...tr };
      continue;
    }
    const pr = predict([tr.rx, tr.ry, tr.vx, tr.vy], tr.P, dt, Q_TGT);
    tracks[id] = { ...tr, rx: pr.x[0] - own.vx * dt, ry: pr.x[1] - own.vy * dt, vx: pr.x[2], vy: pr.x[3], P: pr.P, age: tr.age + dt };
  }
  const vesselIds = new Set(vessels.map((v) => v.id));
  const touch = (src: string, z: [number, number], R: [number, number, number], vel?: [number, number]) => {
    let tr = tracks[src];
    if (!tr || tr.status === "lost") {
      const vv = vel ?? [0, 0];
      tr = { x: 0, y: 0, rx: z[0], ry: z[1], vx: vv[0], vy: vv[1], age: 0, P: P0(R[0] + R[2], vel ? 1 : 25), status: "tentative", hits: 0, firstSeen: t, lastSeen: t, vesselId: vesselIds.has(src) ? src : null, posSigma: 0, velSigma: 0, confidence: 0 };
    } else {
      const u = update([tr.rx, tr.ry, tr.vx, tr.vy], tr.P, 0, z, R);
      let xs = u.x;
      let Ps = u.P;
      if (vel) ({ x: xs, P: Ps } = update(xs, Ps, 2, vel, [0.02, 0, 0.02]));
      tr = { ...tr, rx: xs[0], ry: xs[1], vx: xs[2], vy: xs[3], P: Ps };
    }
    tr.hits += 1;
    tr.lastSeen = t;
    tracks[src] = tr;
  };
  const useRadar = cfg.targetTracking !== "ais";
  const useAis = cfg.targetTracking !== "radar";
  if (useRadar) for (const p of plots) touch(p.src, [p.x - own.x, p.y - own.y], polarCov(p.range, p.bearing, Math.max(p.sr, 3), Math.max(p.sb, 0.05)));
  if (useAis)
    for (const a of ais) {
      const v = velocity(a.cog, a.sog);
      // own position uncertainty enters the relative AIS measurement
      const r2 = a.sigma ** 2 + own.posSigma ** 2;
      touch(a.id, [a.x - own.x, a.y - own.y], [r2, 0, r2], [v.vx, v.vy]);
    }
  for (const [id, tr] of Object.entries(tracks)) {
    if (tr.status === "lost") continue;
    const since = t - tr.lastSeen;
    if (tr.status === "tentative" && tr.hits < 3) {
      if (since > 25) delete tracks[id];
      continue;
    }
    if (since > LOST_S) {
      tr.status = "lost";
      events.push({ kind: "warning", targetId: id, title: `Target track LOST — ${id}`, detail: `No ${useRadar ? "radar echo" : "AIS report"} for ${LOST_S} s; last estimated position retained.` });
      continue;
    }
    const was = tr.status;
    tr.status = since > COAST_S ? "coasting" : tr.age >= inp.params.acquisitionS ? "tracking" : "acquiring";
    if (was === "tentative" && t > 10) events.push({ kind: "acquire", targetId: id, title: `Track established — ${id}`, detail: "Track initiated after 3 detections; vector unreliable until the acquisition period elapses." });
  }
  for (const tr of Object.values(tracks)) {
    if (tr.status !== "lost") {
      tr.x = own.x + tr.rx;
      tr.y = own.y + tr.ry;
    }
    tr.posSigma = posSigma(tr.P);
    tr.velSigma = velSigma(tr.P);
    const k = { tentative: 0.25, acquiring: 0.5, tracking: 1, coasting: 0.55, lost: 0 }[tr.status];
    tr.confidence = clamp(k * (1 - tr.posSigma / 1500) * (1 - tr.velSigma / 6), 0, 1);
  }

  const obs: Observations = {
    gnss,
    gnssErr: gnss ? { x: gnss.x - os.x, y: gnss.y - os.y } : { x: ex, y: ey },
    gyro: gyroMeas,
    magnetic,
    heading,
    headingSource,
    headingErr: norm180(heading - H),
    log: logMeas,
    rot: rotMeas,
    radarUp,
    plots,
    clutter,
    ais,
    pd,
  };
  const diag = diagnostics({ t, cfg, S, obs, own, os, motion, tracks, seaIndex, rainIndex, jam, gnssReported: g.reported, ownErr: Math.hypot(own.x - os.x, own.y - os.y) });
  return { sensors: S, obs, own, tracks, diag, motion, events };
}

const deg = (r: number) => (r * 180) / Math.PI;

function status(bad: number, warn: number, v: number): SensorStatus {
  return v >= bad ? "UNRELIABLE" : v >= warn ? "DEGRADED" : "NOMINAL";
}

function diagnostics(d: {
  t: number;
  cfg: SensorConfig;
  S: SensorState;
  obs: Observations;
  own: OwnEstimate;
  os: VesselState;
  motion: Motion;
  tracks: Record<string, TrackState>;
  seaIndex: number;
  rainIndex: number;
  jam: number;
  gnssReported: number;
  ownErr: number;
}): SensorDiag[] {
  const { t, cfg, S, obs, os, motion } = d;
  const src = (pairs: [boolean, string][]) => pairs.filter(([b]) => b).map(([, s]) => s).join(", ") || "—";
  const gErr = Math.hypot(obs.gnssErr.x, obs.gnssErr.y);
  const gnssStatus: SensorStatus = !obs.gnss ? "LOST" : S.gnssRejects > 0 ? "UNRELIABLE" : t < S.ownGnss.reacqUntil || S.ownGnss.degraded || d.gnssReported > 25 ? "DEGRADED" : "NOMINAL";
  const gyroErr = obs.gyro === null ? NaN : norm180(obs.gyro - os.heading);
  const cross = obs.gyro === null ? 0 : Math.abs(norm180(obs.gyro - obs.magnetic));
  const logErr = obs.log === null ? NaN : obs.log - os.speed;
  const sogEst = d.own.speed;
  const rotErr = obs.rot === null ? NaN : obs.rot - motion.rot;
  const live = Object.values(d.tracks).filter((tr) => tr.status !== "tentative" && tr.status !== "lost");
  const lost = Object.values(d.tracks).filter((tr) => tr.status === "lost").length;
  const meanPd = Object.values(obs.pd).length ? Object.values(obs.pd).reduce((a, b) => a + b, 0) / Object.values(obs.pd).length : 1;
  const plotErr = obs.plots.filter((p) => !p.src.startsWith("F")).map((p) => p.sr);
  const aisRecent = obs.ais.length > 0 || Object.values(d.S.aisGnss).some((e) => t - e.lastFix < 15);
  return [
    {
      key: "gnss",
      name: "GNSS receiver",
      status: gnssStatus,
      accuracy: obs.gnss ? `±${fixed(obs.gnss.sigma, 0)} m` : "no fix",
      actualError: `${fixed(gErr, 0)} m (${fixed(gErr / NM, 3)} NM)`,
      bias: `${fixed(Math.hypot(S.ownGnss.bx + S.ownGnss.wx, S.ownGnss.by + S.ownGnss.wy), 0)} m`,
      noise: `${fixed(d.gnssReported, 0)} m`,
      quality: obs.gnss ? clamp(1 - d.gnssReported / 120, 0, 1) * (1 - 0.6 * d.jam) : 0,
      confidence: obs.gnss ? clamp(1 - S.gnssRejects / 10, 0, 1) : 0,
      lastObs: S.ownGnss.lastFix,
      source: src([[d.jam > 0, "jamming"], [lvl(cfg, "spoofing") > 0, "spoofing"], [S.ownGnss.degraded, "multipath/masking"], [Math.hypot(S.ownGnss.jx, S.ownGnss.jy) > 5, "position jump"], [t < S.ownGnss.reacqUntil, "reacquiring"], [motion.rollAmp > 3, "antenna motion"]]),
    },
    {
      key: "gyro",
      name: "Gyrocompass",
      status: obs.gyro === null ? "LOST" : status(5, 1.5, cross),
      accuracy: obs.gyro === null ? "—" : `±${fixed(0.1 + 0.6 * lvl(cfg, "gyroDrift"), 1)}°`,
      actualError: `${fixed(gyroErr, 2)}°`,
      bias: `${fixed(S.gyro.bias + S.gyro.drift, 2)}°`,
      noise: `${fixed(0.03 + 0.15 * lvl(cfg, "gyroDrift"), 2)}°`,
      quality: obs.gyro === null ? 0 : clamp(1 - cross / 10, 0, 1),
      confidence: obs.gyro === null ? 0 : clamp(1 - cross / 8, 0, 1),
      lastObs: S.gyro.lastOk,
      source: src([[obs.gyro === null, "failure"], [Math.abs(S.gyro.drift) > 0.5, "drift"], [Math.abs(S.gyro.ballistic) > 0.2, "ballistic/turn error"], [Math.abs(motion.rot) > 0.3, "turning"]]),
    },
    {
      key: "compass",
      name: "Magnetic compass",
      status: obs.gyro === null ? "DEGRADED" : status(6, 2, cross),
      accuracy: `±${fixed(1 + 3 * lvl(cfg, "compassDeviation") + 0.1 * motion.rollAmp, 1)}°`,
      actualError: `${fixed(norm180(obs.magnetic - os.heading), 2)}°`,
      bias: `${fixed(deviation(S.compass.coef, os.heading, lvl(cfg, "compassDeviation")), 2)}° dev`,
      noise: `${fixed(0.2 * lvl(cfg, "compassDeviation") + 0.08 * motion.rollAmp, 2)}°`,
      quality: clamp(1 - motion.rollAmp / 25, 0, 1),
      confidence: clamp(1 - cross / 10, 0, 1),
      lastObs: S.compass.lastOk,
      source: src([[lvl(cfg, "compassDeviation") > 0, "deviation"], [motion.rollAmp > 3, "compass swing"], [Math.abs(motion.rot) > 0.3, "turning error"]]),
    },
    {
      key: "log",
      name: "Speed log",
      status: obs.log === null ? "LOST" : status(1.5, 0.5, Math.abs((obs.log ?? 0) - sogEst)),
      accuracy: `±${fixed(0.1 + 0.3 * lvl(cfg, "speedLog"), 2)} kn`,
      actualError: `${fixed(logErr, 2)} kn`,
      bias: `${fixed(S.log.bias * 100, 1)} %`,
      noise: `${fixed(0.05 + 0.15 * lvl(cfg, "speedLog"), 2)} kn`,
      quality: obs.log === null ? 0 : clamp(1 - Math.abs((obs.log ?? 0) - sogEst) / 3, 0, 1),
      confidence: obs.log === null ? 0 : 0.9,
      lastObs: S.log.lastOk,
      source: src([[obs.log === null, "failure"], [Math.abs(S.log.bias) > 0.01, "calibration bias"], [motion.hs > 1, "pitch/heave fluctuation"]]),
    },
    {
      key: "rot",
      name: "Rate-of-turn",
      status: obs.rot === null ? "LOST" : status(0.3, 0.08, Math.abs(rotErr)),
      accuracy: `±${fixed(0.02 + 0.08 * lvl(cfg, "rotSensor"), 2)} °/s`,
      actualError: `${fixed(rotErr, 3)} °/s`,
      bias: `${fixed(S.rot.bias, 3)} °/s`,
      noise: `${fixed(0.08 * lvl(cfg, "rotSensor"), 3)} °/s`,
      quality: obs.rot === null ? 0 : clamp(1 - Math.abs(rotErr) / 0.5, 0, 1),
      confidence: obs.rot === null ? 0 : 0.9,
      lastObs: S.rot.lastOk,
      source: src([[obs.rot === null, "dropout"], [Math.abs(S.rot.bias) > 0.01, "bias"], [lvl(cfg, "rotSensor") > 0, "lag"]]),
    },
    {
      key: "radar",
      name: "X-band radar / ARPA",
      status: !obs.radarUp ? "LOST" : meanPd < 0.5 || lost > 0 ? "UNRELIABLE" : meanPd < 0.85 || d.seaIndex + d.rainIndex > 0.6 ? "DEGRADED" : "NOMINAL",
      accuracy: plotErr.length ? `±${fixed(plotErr.reduce((a, b) => a + b, 0) / plotErr.length, 0)} m` : "—",
      actualError: `${live.length} tracks · ${lost} lost`,
      bias: `${fixed(obs.headingErr, 2)}° via heading`,
      noise: `${obs.clutter.length} clutter returns`,
      quality: obs.radarUp ? clamp(1 - (d.seaIndex + d.rainIndex) / 2, 0, 1) : 0,
      confidence: obs.radarUp ? meanPd : 0,
      lastObs: S.radar.lastOk,
      source: src([[!obs.radarUp, "radar failure / sweep loss"], [d.seaIndex > 0.2, "sea clutter"], [d.rainIndex > 0.1, "rain clutter"], [meanPd < 0.85, "weak echoes"], [S.echoes.length > 0, "persistent clutter echoes"]]),
    },
    {
      key: "ais",
      name: "AIS receiver",
      status: !aisRecent ? "LOST" : d.jam > 0 ? "DEGRADED" : "NOMINAL",
      accuracy: cfg.targetTracking === "radar" ? "not used" : "targets' GNSS",
      actualError: `${obs.ais.length} reports this step`,
      bias: "—",
      noise: "—",
      quality: aisRecent ? 1 - 0.6 * d.jam : 0,
      confidence: aisRecent ? 0.9 : 0,
      lastObs: Math.max(-1, ...Object.values(S.aisGnss).map((e) => e.lastFix)),
      source: src([[d.jam > 0, "targets' GNSS jammed"], [lvl(cfg, "gnss") > 0, "targets' GNSS error"]]),
    },
  ];
}
