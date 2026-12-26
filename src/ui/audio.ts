// Synthesised bridge alarm tones and thunder (Web Audio, no assets). Browsers start audio only after a user gesture.
let ctx: AudioContext | null = null;
let muted = false;
const listeners = new Set<() => void>();

function ac() {
  if (typeof window === "undefined") return null;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(freq: number, start: number, dur: number, gain = 0.12, type: OscillatorType = "square") {
  const c = ac();
  if (!c || muted) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.01);
  g.gain.setValueAtTime(gain, c.currentTime + start + dur - 0.03);
  g.gain.linearRampToValueAtTime(0, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start);
  o.stop(c.currentTime + start + dur + 0.02);
}

export const audio = {
  get muted() {
    return muted;
  },
  setMuted(m: boolean) {
    muted = m;
    listeners.forEach((f) => f());
  },
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
  /** Collision / close-quarters alarm: urgent two-tone. */
  collision() {
    for (let i = 0; i < 3; i++) {
      tone(1046, i * 0.36, 0.16);
      tone(784, i * 0.36 + 0.18, 0.16);
    }
  },
  /** Navigation warning (risk of collision): triple beep. */
  warning() {
    for (let i = 0; i < 3; i++) tone(880, i * 0.2, 0.11, 0.09);
  },
  /** Sensor failure / interference: falling chirp. */
  sensor() {
    tone(660, 0, 0.18, 0.08, "sawtooth");
    tone(440, 0.2, 0.28, 0.08, "sawtooth");
  },
  thunder(volume = 1) {
    const c = ac();
    if (!c || muted) return;
    const len = 2.4;
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      last = last * 0.985 + (Math.random() * 2 - 1) * 0.015; // brown-ish noise (decorative)
      d[i] = last * 8 * Math.exp((-3 * i) / d.length);
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 220;
    const g = c.createGain();
    g.gain.value = 0.6 * volume;
    src.connect(f).connect(g).connect(c.destination);
    src.start();
  },
};
