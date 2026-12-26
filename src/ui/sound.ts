import { drawer } from "./drawer.ts";

// every sound is made on the spot, there are no audio files in here

let ctx: AudioContext | null = null;
let on = drawer.get<boolean>("sound") ?? true;
const listeners = new Set<() => void>();

export const sound = {
  get on() {
    return on;
  },
  toggle() {
    on = !on;
    drawer.put("sound", on);
    for (const l of listeners) l();
    if (on) play("plug");
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

let hiss: AudioBuffer | null = null;

function noise(c: AudioContext): AudioBuffer {
  if (hiss) return hiss;
  hiss = c.createBuffer(1, c.sampleRate / 2, c.sampleRate);
  const d = hiss.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return hiss;
}

/** a short piece of noise through a filter. with the right numbers almost everything on a desk sounds like this */
function tick(at: number, freq: number, q: number, len: number, loud: number, type: BiquadFilterType = "bandpass") {
  if (!ctx) return;
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(loud, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t, Math.random() * 0.2, len + 0.05);
}

function thump(at: number, from: number, to: number, len: number, loud: number) {
  if (!ctx) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(loud, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + len + 0.02);
}

const SOUNDS = {
  // the little plastic clip of an rj45 plug: in, then click
  plug: () => {
    tick(0, 1400, 2, 0.03, 0.25);
    tick(0.045, 3600, 6, 0.025, 0.7);
    thump(0.045, 240, 120, 0.05, 0.12);
  },
  unplug: () => {
    tick(0, 2600, 5, 0.02, 0.45);
    tick(0.03, 900, 1.5, 0.07, 0.2);
  },
  put: () => {
    thump(0, 150, 60, 0.09, 0.3);
    tick(0, 500, 1, 0.05, 0.18);
  },
  paper: () => {
    tick(0, 4200, 0.7, 0.05, 0.12);
    tick(0.04, 5200, 0.7, 0.09, 0.08);
  },
  oops: () => {
    thump(0, 190, 90, 0.14, 0.16);
    tick(0, 700, 1, 0.04, 0.1);
  },
  stamp: () => {
    thump(0.02, 120, 42, 0.2, 0.7);
    tick(0.02, 300, 0.8, 0.09, 0.5, "lowpass");
    tick(0.16, 1800, 2, 0.03, 0.12);
  },
  toss: () => {
    for (let i = 0; i < 7; i++) tick(i * 0.07, 800 + Math.random() * 2600, 3, 0.05, 0.22);
    thump(0.52, 160, 70, 0.1, 0.25);
  },
};

export function play(name: keyof typeof SOUNDS) {
  if (!on) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") {
      // no sound before the first click, thats a browser rule
      if (!navigator.userActivation?.hasBeenActive) return;
      ctx.resume();
    }
    SOUNDS[name]();
  } catch {
    // no speakers, no problem
  }
}
