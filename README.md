# Maritime Command — 3D Navigation & Collision Avoidance Simulator

Browser-based 3D COLREG training platform built from `maritime_simulator.py`.
Next.js 16 · React 19 · Three.js / React Three Fiber / Drei · Zustand · Tailwind 4 · Recharts · jsPDF.

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # engine + report tests (vitest)
npm run build
```

Tabs: Command · Sensors · Training · Scenario Editor · Analytics.

Keys: `Space` play/pause · `←/→` step 1 s (`Shift` = 30 s) · `1–4` camera (Tactical, Follow, Bridge, Free).

## Presenting it (live demo)

| Control | What it does |
|---|---|
| **▶ DEMO** (top bar) or `D` | Opens a ~4-minute cinematic guided showcase of the Dover Strait scenario. It runs as 10 beats: opening, traffic picture, threat assessment, autonomous decision, night operations, GNSS spoofing, radar failure, storm, dark contact and mission debrief. Captions are computed from the live engine. |
| `PageDown` / `N`, `PageUp` / `B`, beat dots | Next or previous beat. Each beat sets an absolute state (camera, weather, sensors), so you can jump around while you talk. |
| **PRESENT** or `P` | Full-bleed 3D, with no panels. |
| `F` | Fullscreen. |
| `Esc` | Exit the demo or presentation mode. |
| **⚠ THREATS** or `T` | Live threat-injection console: GNSS spoofing, GNSS jamming, radar failure, gyro failure, a *dark contact* (fast craft, AIS off, collision course), storm, night, and restore. Every button changes the running engine from the current time. |
| `M` | Mute or unmute the alarm tones. Tones are synthesised; the browser needs one click on the page before audio plays. |

### Notes for the presenter

- **Dover Strait chart:** coastlines with chalk cliffs, ECDIS-style TSS lanes, buoys, two lighthouses and town lights. It is a visual layer only; the engine does not model land, grounding or Rule 10.
- **Visual effects:** bloom on navigation lights, lit bridge windows, lighthouse beams and town lights; a moonlit night palette; a storm with wind-streaked whitecaps, rain and lightning with thunder.
- **Tested demo run:** the scripted demo is checked headlessly through the same presenter code path. It must finish collision-free, with the dark contact passed clear.
- **Rehearse on the presenting machine:** before showing it, run the demo once full-screen on that machine to check its frame rate.

## Architecture

| Layer | Files | Notes |
|---|---|---|
| Simulation engine | `src/engine/simulation.ts` | Deterministic fixed 1 s step; every snapshot stored → exact replay, scrubbing, step back. Commands (helm, control mode, trainee decisions) truncate history and replay deterministically. |
| Vessel motion | `simulation.ts` (`advance`) | Rate-of-turn and acceleration limits, mid-step integration. |
| Sensors & fusion | `sensors/*` | Noise models → raw observations → Kalman own-ship estimate and ARPA tracks → diagnostics (see below). |
| Collision detection | `colreg.ts` (`assess`), `simulation.ts` | CPA/TCPA with uncertainty from estimated tracks; true-position hull-contact detection for evaluation. |
| COLREG evaluation | `colreg.ts` | Rules 13, 14, 15, 17, 19 classification, risk grading, side constraints, trainee grading. |
| Manoeuvre planning | `planner.ts` | Trial-manoeuvre forward simulation (incl. own-ship turn rate) against all tracked targets. |
| Scenarios | `scenarios.ts` | Presets (incl. the original Python scenario) + encounter generator. |
| 3D rendering | `src/three/*` | Gerstner-wave ocean shader (radial LOD), sky dome, procedural ships (7 types), wakes, nav lights, trails, vectors, CPA markers, 4 camera modes. Renderer interpolates between engine steps. |
| UI | `src/ui/*`, `src/sim/store.ts` | Engine and clock live outside React; the store only publishes the integer step so panels re-render ≤ once per simulated second. |
| Analytics & report | `src/report/*`, `src/ui/Analytics.tsx` | All charts derived from engine history; vector PDF export. |

## Sensor degradation & electronic interference

Three layers are kept strictly separate in every snapshot (`src/engine/sensors/`):

1. **Ground truth** — `snapshot.vessels` (physics). Used only for rendering the real world and post-run evaluation (`snapshot.truth`).
2. **Raw observations** — `snapshot.obs`: GNSS fix, gyro, magnetic compass, speed log, ROT, radar plots + clutter returns, AIS reports.
3. **Filtered estimates** — `snapshot.own` (own ship) and `snapshot.tracks` (targets). COLREG assessment, the planner, the autopilot and every bridge display use only these.

Noise generation (`noise.ts` and the models in `sense.ts`) is separate from filtering (`kalman.ts` and the fusion in `sense.ts`). Each sensor has its own deterministic PRNG stream (seed × sensor name × scenario id), stored in the snapshot and drawing a fixed number of samples per step. Toggling one sensor never reshuffles another, and timeline scrubbing replays exactly.

### Models

| Sensor | Implemented effects | Driven by |
|---|---|---|
| **GNSS** (own + every AIS target) | white noise, Gauss–Markov bias (τ 15 min), random-walk drift, AR(1) multipath (τ 25 s), sudden decaying jumps, intermittent degradation (Markov), outages with 30 s reacquisition, simulated jamming (loss of fix), simulated spoofing (synthetic slow offset while reported quality stays healthy), uncompensated antenna lever arm from roll/pitch | position profile, GNSS level, jamming/spoofing, dropouts, antenna obstruction, roll |
| **Radar / ARPA** | SNR detection model (RCS by vessel type, R⁴, radar horizon from antenna/target heights), sea clutter (sea state + wind, near range), rain clutter + attenuation, correlated target fading (misses come in runs), range/bearing errors, bearing error from antenna tilt, sweep loss and radar failure, persistent clutter echoes that can form **false tracks**, transient clutter returns | radar noise, clutter levels, radar quality, sea state, wind, rain, roll/pitch |
| **Gyrocompass** | Gauss–Markov bias, accumulating drift (8°/h at level 1), noise, ballistic/turn error, uncorrected speed error, failure → switch to magnetic | gyro level, acceleration, ROT, speed, heading, dropouts |
| **Magnetic compass** | 5-coefficient deviation curve (A + B sinH + C cosH + D sin2H + E cos2H), compass swing, turning error | deviation level, roll amplitude, ROT |
| **Speed log** | calibration bias (%), noise, pitch/heave fluctuation, first-order lag, failure | log level, sea state, dropouts |
| **Rate of turn** | bias, noise, lag, dropouts | ROT level, dropouts |
| **Vessel motion** | roll/pitch/heave from Douglas sea state (+ wind sea), wave encounter angle (waves from 030°), ship beam/length, heel in turns | sea state, wind, heading, motion intensity |

### Estimation

- **Own ship:** constant-velocity Kalman filter.
  - Prediction rotates the velocity by the measured rate of turn.
  - It updates with dead reckoning (log speed + heading) and with GNSS fixes, weighted by the receiver-reported σ.
  - A χ² gate rejects inconsistent fixes; after 20 consecutive rejections the estimate resets to the GNSS fix.
  - Modes: `fused`, `gnss` (GNSS only), `dr` (dead reckoning from the departure fix).
- **Targets:** ARPA-style Kalman tracks.
  - State is position relative to own ship plus true target velocity; own velocity is a known input. Radar tracks therefore do not depend on the GNSS position.
  - AIS reports are absolute positions, converted with the own-position estimate, so they inherit both ships' GNSS errors.
  - Modes: `fused`, `radar`, `ais`.
  - Track life cycle: tentative → acquiring (60 s) → tracking → coasting (> 12 s without updates) → **lost** (> 45 s). Reacquisition restarts the acquisition period.
- **The autopilot steers on the heading reference in use**, so a drifting gyro physically turns the real ship off its ordered course.
- Each assessment carries `dcpaSigma` (from the track covariance), track confidence and track status.

### Configuration (Sensors tab → Sensor & Environment Control)

- **Overall intensity:** 0–200 %.
- **Position error profile:** Normal 0.05, Moderate 0.25, High 0.5, Severe 1.0, Extreme 3.0 NM, or Custom ≤ 3 NM. This is a hard radial bound, and it is tested.
- **Per-channel toggle and level:** radar noise, sea clutter, rain clutter, false targets, missed detections, GNSS, jamming, spoofing, gyro drift, magnetic deviation, speed log, ROT, dropouts, vessel motion.
- **Equipment:** radar quality, GNSS antenna obstruction, target-tracking mode, own-positioning mode.
- **Environment:** sea state, wind speed, rain (0–25 mm/h), visibility.
- **Presets:** Clear, Normal Operations (scenario default), Moderate, Heavy Weather, Severe, GNSS Outage, Radar Degradation, Multi-Sensor Failure. Any manual change switches to Custom.

Every change applies from the current simulation time and recomputes forward deterministically.

### Visualisation & diagnostics

- **3D view:**
  - estimated track markers with 2σ uncertainty rings
  - coasting colour and lost-target crosses
  - own-ship estimate with its uncertainty
  - raw radar plots and clutter returns
  - rain
  - an **Instructor** layer showing truth-vs-estimate error lines and true clutter-echo locations
- **Sensor Diagnostics panel**, per sensor:
  - status: NOMINAL / DEGRADED / UNRELIABLE / LOST
  - reported accuracy, noise and bias
  - actual error (instructor only)
  - signal quality and confidence
  - last good observation and degradation source
- **Live charts:** position error, heading error, radar error, GNSS drift, confidence, tracking continuity.

Statuses come only from what the bridge can observe: no fix, innovation rejections, gyro–magnetic cross-check, log vs SOG. So a spoofed GNSS can show NOMINAL while it is wrong — which is the point of that exercise.

### Training exercises (Training → Sensor degradation)

- 1 NM GNSS error
- 3 NM position uncertainty (AIS only)
- radar clutter in a crossing
- GNSS signal loss
- heading sensor drift
- multiple sensor failures
- heavy weather and vessel motion
- false radar targets

Each exercise briefs the initial sensor conditions, what the trainee can observe, which measurements are unreliable, and how the uncertainty affects collision prediction. The debrief compares the outcome with ground truth: false/missed collision alerts, clutter-born tracks, lost tracks, and own-position and heading errors.

### Assumptions & limitations of the sensor models

- **Data association:** radar plots from real echoes are associated with their source (perfect association). Transient clutter returns are rejected by the initiation filter; persistent clutter echoes form their own tracks. Mis-association between close targets is not modelled.
- **Identity:** vessel names on tracks assume AIS or visual identification. Clutter-born tracks appear as "Radar target F#".
- **Environment:** waves and wind come from a fixed 030°. There is no current or leeway, and the log is treated as SOG.
- **Motion:** an analytic response model, not seakeeping. The 3D ship motion is a separate visual model.
- **Radar:** no multipath, side lobes, shadow sectors or blind arcs.
- **GNSS:** no constellation or DOP geometry.
- **Jamming and spoofing:** synthetic error injections for training only. They do not represent any real interference technique.
- **Error charts:** these use ground truth for evaluation and are never fed back into the navigation engine.

## Bugs found in the original Python and how they are fixed

1. **Unseeded per-step sensor noise drove decisions directly** — non-deterministic runs and DCPA jitter of ±80 m every second. → Seeded PRNG stored in each snapshot + alpha–beta ARPA tracker; decisions use tracks.
2. **Single global `action_taken` flag** — after the first manoeuvre no other vessel was ever evaluated. → Per-target encounter locks, re-evaluation every 30 s and on any new threat.
3. **Resume course hard-coded at `t > 900`** regardless of the traffic picture. → Resume only when all threats are past and clear *and* a trial check shows the planned course is safe.
4. **Overtaking detected as "target within ±20° of our bow and we are faster"** — misclassifies slow crossing vessels fine on the bow. → Rule 13: own ship more than 22.5° abaft the target's beam (aspect 112.5°–247.5°) and closing.
5. **No head-on (Rule 14), no stand-on duties (Rule 17), no restricted visibility (Rule 19)**; port-side targets were simply ignored. → Implemented.
6. **Fixed 30°/45° alterations never checked for effectiveness** (Rule 8(d)). → Smallest compliant alteration ≥ 30° that keeps every target beyond the safe CPA over 30 min, then speed reduction.
7. **Instant heading jumps** (45° in one second). → Rate-of-turn limit (default 0.6°/s), heel in turns.
8. **Only the most critical vessel considered** — the chosen alteration could steer into another vessel. → Planner checks the candidate against all tracked targets.

The original scenario (own ship 000°/16 kn, crossing target at (4200, 5500) m 270°/12 kn, overtaken target at (0, 3000) m 010°/7 kn, safe DCPA 1 NM, 80 m noise, 1500 s) is preserved as the *Reference* preset.

## Assumptions & limitations (training model — not for navigation)

- Targets hold course and speed; they never take avoiding action (this is why stand-on scenarios reach Rule 17(a)(ii)).
- Head-on sector ±10° (Rule 14(c) doubt margin); risk = DCPA < safe CPA with TCPA inside the horizon (default 20 min); ARPA vectors valid after 60 s.
- Not modelled: TSS/narrow channels (Rules 9–10), vessel categories (Rule 18), signals, wind/current/shallow water, hydrodynamic manoeuvring.
- Vessels are drawn up to 4× larger at long range in the 3D view for legibility; physics and metrics use real dimensions.
- Positions are a local flat plane (metres E/N); lat/lon readouts use a display-only reference origin.
