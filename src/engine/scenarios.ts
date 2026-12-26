import { strait } from "./chart";
import { NM, nextRandom, norm360, velocity } from "./math";
import { SENSOR_PRESETS, defaultSensors } from "./sensors/config";
import type { EncounterType, Environment, Scenario, SensorConfig, SimParams, VesselInit, VesselType } from "./types";

export const DEFAULT_PARAMS: SimParams = {
  safeDcpaNm: 1.0, // Python SAFE_DCPA
  tcpaLimitMin: 20,
  acquisitionS: 60,
  standOnActionMin: 6,
  rotDegPerS: 0.6,
  accelKnPerS: 0.02,
  seed: 1337,
  control: "autonomous",
};

export const DEFAULT_ENV: Environment = { timeOfDay: "day", seaState: 3, visibilityNm: 10, windKn: 12, rain: 0 };

const OWN: VesselInit = { id: "OS", name: "MV ORION", type: "container", x: 0, y: 0, course: 0, speed: 16 };

/** Place a target so that, unaltered, it meets own ship's track at time T (offset = lateral miss distance, m). */
export function onCollision(own: VesselInit, id: string, name: string, type: VesselType, course: number, speed: number, T: number, offset = 0): VesselInit {
  const o = velocity(own.course, own.speed);
  const v = velocity(course, speed);
  const px = own.x + o.vx * T;
  const py = own.y + o.vy * T;
  // lateral offset perpendicular to the target's course
  const ox = Math.cos((course * Math.PI) / 180) * offset;
  const oy = -Math.sin((course * Math.PI) / 180) * offset;
  return { id, name, type, course: norm360(course), speed, x: Math.round(px - v.vx * T + ox), y: Math.round(py - v.vy * T + oy) };
}

const base = (id: string, name: string, encounter: EncounterType, description: string, duration: number, vessels: VesselInit[], env: Partial<Environment> = {}, params: Partial<SimParams> = {}, sensors: SensorConfig = defaultSensors()): Scenario => ({
  id,
  name,
  encounter,
  description,
  duration,
  vessels,
  params: { ...DEFAULT_PARAMS, ...params },
  env: { ...DEFAULT_ENV, ...env },
  sensors,
});

export const PRESETS: Record<Exclude<EncounterType, "custom" | "sensor">, () => Scenario> = {
  baseline: () =>
    base("baseline", "Reference — Multi-Vessel Transit", "baseline", "The original Python scenario: own ship northbound at 16 kn with a crossing target from starboard and a slower vessel ahead being overtaken.", 1500, [
      OWN,
      { id: "T1", name: "MV KESTREL", type: "bulk", x: 4200, y: 5500, course: 270, speed: 12 },
      { id: "T2", name: "FV SEAGULL", type: "fishing", x: 0, y: 3000, course: 10, speed: 7 },
    ]),
  crossing: () =>
    base("crossing", "Crossing — Give-way", "crossing", "A bulk carrier crosses from the starboard bow on a collision course. Own ship is the give-way vessel (Rule 15/16).", 1800, [
      OWN,
      onCollision(OWN, "T1", "MV BALTIC TRADER", "bulk", 285, 13, 960),
    ]),
  "crossing-stand-on": () =>
    base("crossing-stand-on", "Crossing — Stand-on", "crossing-stand-on", "A tanker approaches from the port bow and does not give way. Own ship stands on (Rule 17(a)(i)) until independent action becomes permissible (17(a)(ii)).", 1800, [
      OWN,
      onCollision(OWN, "T1", "MT AEGEAN SPIRIT", "tanker", 65, 12, 960),
    ]),
  "head-on": () =>
    base("head-on", "Head-on Encounter", "head-on", "A ro-pax ferry approaches on a nearly reciprocal course. Both vessels must alter to starboard (Rule 14).", 1500, [
      OWN,
      onCollision(OWN, "T1", "MV NORDLYS", "ferry", 182, 18, 840, 120),
    ]),
  overtaking: () =>
    base("overtaking", "Overtaking", "overtaking", "Own ship comes up on a slower fishing vessel from more than 22.5° abaft her beam. Own ship keeps out of the way until finally past and clear (Rule 13).", 1800, [
      OWN,
      onCollision(OWN, "T1", "FV MORNING STAR", "fishing", 4, 7, 900),
    ]),
  multi: () =>
    base("multi", "Multi-Vessel Encounter", "multi", "Four targets in a congested approach: a crossing container ship, a head-on ferry, a slow vessel ahead and a tug crossing from port.", 2100, [
      OWN,
      onCollision(OWN, "T1", "MV HANSA CARRIER", "container", 300, 15, 1020),
      onCollision(OWN, "T2", "MV PRIDE OF KENT", "ferry", 179, 19, 1500, -250),
      onCollision(OWN, "T3", "FV ARGO", "fishing", 2, 6, 780),
      onCollision(OWN, "T4", "TUG HERCULES", "tug", 75, 10, 1320, 300),
    ]),
  strait: () => {
    const own: VesselInit = { ...OWN, course: 40, speed: 16 };
    const at = (id: string, name: string, type: VesselType, along: number, across: number, course: number, speed: number): VesselInit => ({ id, name, type, ...strait(along, across), course, speed });
    // all vessel names are fictional
    return {
      ...base("strait", "Dover Strait — TSS Transit", "strait", "North-east-bound transit of a busy traffic separation scheme: slower traffic ahead, a faster ship astern, the opposing lane to port and cross-channel ferries cutting across both lanes.", 2400, [
        own,
        at("T1", "MV NORDIC BREEZE", "bulk", 1.6, 0.1, 40, 10),
        at("T2", "MT BALTIC PRIDE", "tanker", 6.5, -0.5, 40, 12.5),
        at("T3", "MV NORTHERN AURORA", "container", -3.5, -0.6, 40, 21),
        at("T4", "MV CAPE HORIZON", "container", 5, -3.4, 220, 18),
        at("T5", "MT ATLANTIC DAWN", "tanker", 9, -3.6, 220, 13),
        at("T6", "MV IRON KESTREL", "bulk", 1, -3.2, 220, 12),
        at("T7", "MV SKAGEN TRADER", "bulk", 14, -3.0, 220, 11),
        onCollision(own, "T8", "MV CHANNEL SPIRIT", "ferry", 310, 20, 1300),
        onCollision(own, "T9", "MV ALBION STAR", "ferry", 130, 19, 1900, 150),
        at("T10", "PV VIGILANT", "patrol", 12, -1.75, 220, 14),
        at("T11", "FV SEA HARVEST", "fishing", 8, 3, 100, 4),
        at("T12", "TUG FORELAND", "tug", -2, -7, 310, 9),
      ], { windKn: 14 }),
      chart: "dover",
    };
  },
  restricted: () =>
    base("restricted", "Restricted Visibility", "restricted", "Fog, 0.8 NM visibility. Targets detected by radar only: Rule 19 applies — no stand-on vessel; avoid altering to port for a vessel forward of the beam.", 1800, [
      OWN,
      onCollision(OWN, "T1", "MV POLAR WIND", "container", 250, 14, 960),
      onCollision(OWN, "T2", "PV SENTINEL", "patrol", 120, 12, 1260, 400),
    ], { visibilityNm: 0.8, timeOfDay: "dusk", seaState: 2, rain: 0.3, windKn: 14 }),
};

export const ENCOUNTER_LABEL: Record<EncounterType, string> = {
  baseline: "Reference (Python)",
  crossing: "Crossing — give-way",
  "crossing-stand-on": "Crossing — stand-on",
  "head-on": "Head-on",
  overtaking: "Overtaking",
  multi: "Multi-vessel",
  restricted: "Restricted visibility",
  strait: "Dover Strait TSS",
  sensor: "Sensor degradation",
  custom: "Custom",
};

const NAMES = ["MV ALDEBARAN", "MV CORAL SEA", "MT BRAVO", "MV TIDEWATER", "FV NORTHERN LIGHT", "MV CASTOR", "MV VEGA", "MT HELIOS", "MV OCEAN PEARL", "TUG TITAN", "MV MERIDIAN", "PV GUARDIAN"];
const TYPES: VesselType[] = ["container", "bulk", "tanker", "ferry", "fishing", "tug", "patrol"];

/** Generate `count` targets of a chosen encounter type on (near-)collision courses with own ship. */
export function generateTargets(own: VesselInit, kind: "crossing" | "crossing-stand-on" | "head-on" | "overtaking" | "mixed", count: number, seed: number): VesselInit[] {
  let s = seed >>> 0;
  const rnd = () => {
    const [r, n] = nextRandom(s);
    s = n;
    return r;
  };
  const out: VesselInit[] = [];
  const kinds = ["crossing", "head-on", "overtaking", "crossing-stand-on"] as const;
  for (let i = 0; i < count; i++) {
    const k = kind === "mixed" ? kinds[i % kinds.length] : kind;
    const T = 780 + i * 240 + Math.round(rnd() * 120);
    const type = k === "overtaking" ? "fishing" : TYPES[Math.floor(rnd() * TYPES.length)];
    const name = NAMES[(i + Math.floor(rnd() * NAMES.length)) % NAMES.length];
    const id = `T${i + 1}`;
    const offset = Math.round((rnd() - 0.5) * 300);
    const rel = (d: number) => norm360(own.course + d);
    if (k === "crossing") out.push(onCollision(own, id, name, type, rel(250 + rnd() * 70), 11 + rnd() * 6, T, offset));
    else if (k === "crossing-stand-on") out.push(onCollision(own, id, name, type, rel(40 + rnd() * 70), 10 + rnd() * 6, T, offset));
    else if (k === "head-on") out.push(onCollision(own, id, name, type, rel(177 + rnd() * 6), 14 + rnd() * 6, T, offset));
    else out.push(onCollision(own, id, name, type, rel(-8 + rnd() * 16), Math.max(3, own.speed * (0.35 + rnd() * 0.25)), T, offset));
    out[i].speed = Math.round(out[i].speed * 10) / 10;
  }
  return out;
}

export const rangeBearing = (own: VesselInit, v: VesselInit) => ({
  rangeNm: Math.hypot(v.x - own.x, v.y - own.y) / NM,
  bearing: norm360((Math.atan2(v.x - own.x, v.y - own.y) * 180) / Math.PI),
});

// ── Sensor-degradation training exercises ────────────────────────────────────
type Ex = { label: string; blurb: string; build: () => Scenario };
const withSensors = (sc: Scenario, id: string, name: string, cfg: SensorConfig, briefing: NonNullable<Scenario["briefing"]>, env: Partial<Environment> = {}): Scenario => ({
  ...sc,
  id,
  name,
  encounter: "sensor",
  sensors: cfg,
  briefing,
  env: { ...sc.env, ...env },
});
const tweak = (cfg: SensorConfig, f: (c: SensorConfig) => void) => (f(cfg), cfg);

export const SENSOR_EXERCISES: Record<string, Ex> = {
  "gnss-1nm": {
    label: "1 NM GNSS error",
    blurb: "Crossing with radar + AIS fused while GNSS wanders up to 1 NM",
    build: () =>
      withSensors(PRESETS.crossing(), "gnss-1nm", "Crossing — 1 NM GNSS Error", tweak(SENSOR_PRESETS.moderate.config(), (c) => ((c.positionProfile = "severe"), (c.channels.gnss = { on: true, level: 1 }))), {
        sensors: "GNSS position error up to 1 NM (bias, drift, jumps) on own ship and on the target's AIS. Radar nominal-to-moderate.",
        observe: "Own-ship estimated vs actual position, the radar/AIS disagreement on the target, and the DCPA uncertainty band.",
        unreliable: "Absolute positions (own and AIS). Radar range/bearing are relative and largely unaffected.",
        effect: "Fusing AIS positions that carry both ships' GNSS errors pulls the track away from the radar picture, widening DCPA uncertainty.",
      }),
  },
  "gnss-3nm": {
    label: "3 NM position uncertainty",
    blurb: "AIS-only target tracking with extreme GNSS error",
    build: () =>
      withSensors(PRESETS.crossing(), "gnss-3nm", "Crossing — 3 NM Position Uncertainty (AIS only)", tweak(SENSOR_PRESETS.moderate.config(), (c) => ((c.positionProfile = "extreme"), (c.targetTracking = "ais"), (c.channels.gnss = { on: true, level: 1 }))), {
        sensors: "Extreme GNSS profile (≤ 3 NM) on all vessels; targets tracked from AIS reports only.",
        observe: "Estimated target position jumping relative to the actual ship; DCPA and TCPA changing erratically.",
        unreliable: "Every AIS-derived position and own GNSS position. CPA built from two independently wrong positions.",
        effect: "Relative geometry inherits both GNSS errors — expect false or missed collision alerts. Compare with radar tracking.",
      }),
  },
  "radar-clutter": {
    label: "Radar clutter crossing",
    blurb: "Small crossing target hidden in sea and rain clutter",
    build: () =>
      withSensors(
        base("radar-clutter", "Crossing in Clutter", "sensor", "A small fishing vessel crosses from starboard in rough sea and rain; radar is the only target sensor.", 1800, [OWN, onCollision(OWN, "T1", "FV KITTIWAKE", "fishing", 280, 9, 900)]),
        "radar-clutter",
        "Radar Clutter — Crossing Encounter",
        tweak(SENSOR_PRESETS["radar-degradation"].config(), (c) => (c.targetTracking = "radar")),
        {
          sensors: "Heavy sea and rain clutter, poor radar processing, frequent missed detections; tracking from radar only.",
          observe: "Clutter returns around own ship, the target track coasting and possibly lost, late acquisition.",
          unreliable: "Detection of small targets inside the clutter zone; track vectors after each gap.",
          effect: "Missed detections delay acquisition and threat detection; each reacquisition restarts the ARPA acquisition period.",
        },
        { seaState: 5, windKn: 32, rain: 0.7, visibilityNm: 3 },
      ),
  },
  "gnss-loss": {
    label: "GNSS signal loss",
    blurb: "Simulated jamming: dead reckoning and radar only",
    build: () =>
      withSensors(PRESETS.baseline(), "gnss-loss", "GNSS Signal Loss — Reference Transit", SENSOR_PRESETS["gnss-outage"].config(), {
        sensors: "Simulated regional jamming: no GNSS fix for own ship, no AIS positions from targets.",
        observe: "GNSS status LOST, own position estimate drifting on dead reckoning, AIS receiver LOST.",
        unreliable: "Own absolute position (grows with time), AIS. Radar relative tracking still works.",
        effect: "Collision avoidance continues on radar; absolute position error grows with gyro/log errors.",
      }),
  },
  "heading-drift": {
    label: "Heading sensor drift",
    blurb: "Failing gyro rotates the radar picture and the ship's track",
    build: () =>
      withSensors(PRESETS["head-on"](), "heading-drift", "Head-on — Gyrocompass Drift", tweak(SENSOR_PRESETS.normal.config(), (c) => ((c.intensity = 1.5), (c.channels.gyroDrift = { on: true, level: 1 }), (c.channels.compassDeviation = { on: true, level: 0.6 }))), {
        sensors: "Gyrocompass drifting ~12°/h with bias and ballistic error; magnetic compass with deviation for cross-check.",
        observe: "Gyro–magnetic disagreement, own ship's actual track bending away from the ordered course, target bearings rotated.",
        unreliable: "Heading — and therefore radar true bearings, target courses and aspect.",
        effect: "Rotated bearings change the apparent aspect and can shift a head-on situation toward a crossing classification.",
      }),
  },
  "multi-failure": {
    label: "Multiple sensor failures",
    blurb: "Gyro, log, GNSS spoofing and radar dropouts together",
    build: () =>
      withSensors(PRESETS.multi(), "multi-failure", "Multi-Vessel — Multiple Sensor Failures", SENSOR_PRESETS["multi-failure"].config(), {
        sensors: "Intermittent gyro, log, ROT and radar failures; GNSS offset by simulated spoofing while reporting healthy quality.",
        observe: "Heading source switching, tracks coasting during radar dropouts, own position estimate diverging from truth while GNSS looks NOMINAL.",
        unreliable: "Almost everything at some point — cross-check sensors against each other.",
        effect: "Coasting tracks extrapolate stale vectors; CPA predictions degrade until sensors recover.",
      }),
  },
  "heavy-weather": {
    label: "Heavy weather & motion",
    blurb: "Overtaking a small vessel in sea state 6",
    build: () =>
      withSensors(PRESETS.overtaking(), "heavy-weather", "Overtaking — Heavy Weather", SENSOR_PRESETS["heavy-weather"].config(), {
        sensors: "Sea state 6, 45 kn wind, heavy rain: large roll/pitch, strong clutter, GNSS antenna motion and masking.",
        observe: "Own-ship roll/pitch, clutter around own ship, the small target fading in and out.",
        unreliable: "Radar detection of the small target, bearing accuracy (antenna tilt), GNSS (lever arm), compass (swing), log.",
        effect: "Motion inflates measurement noise; the small target may be lost exactly when its CPA matters.",
      }, SENSOR_PRESETS["heavy-weather"].env),
  },
  "false-target": {
    label: "False radar targets",
    blurb: "Clutter echoes forming tracks in open water",
    build: () =>
      withSensors(
        base("false-target", "False Radar Targets", "sensor", "Own ship on passage in rough sea with one genuine target far off; clutter echoes may form tracks.", 1800, [OWN, onCollision(OWN, "T1", "MV SKAGEN", "container", 220, 15, 1500, 3000)]),
        "false-target",
        "False Radar Target Detection",
        tweak(SENSOR_PRESETS["radar-degradation"].config(), (c) => ((c.channels.falseTargets = { on: true, level: 1 }), (c.channels.seaClutter = { on: true, level: 1 }))),
        {
          sensors: "Strong sea clutter with persistent clutter echoes; radar-only tracking.",
          observe: "Tracks appearing close to own ship with no vessel visible in the 3D view (instructor view marks them).",
          unreliable: "Any track initiated inside the clutter zone without visual or AIS confirmation.",
          effect: "Clutter-born tracks receive real CPA calculations and may trigger false collision alerts and unnecessary manoeuvres.",
        },
        { seaState: 5, windKn: 30, rain: 0.4 },
      ),
  },
};
