import { type Frame, isChatter } from "../engine/packet.ts";
import type { Port, Seen } from "../engine/world.ts";
import { beat, set, sim, useLab } from "./lab.ts";
import { play } from "./sound.ts";

// a frame needs 1 ms to get through a cable. nobody can see that, so while something interesting is
// on its way time runs about 260 times slower, and when nothing is going on it runs normally

const HOP = 260;
const HURRY = 7;

type Draw = (t: number, dt: number) => void;
const draws = new Set<Draw>();
export function onFrame(fn: Draw): () => void {
  draws.add(fn);
  return () => {
    draws.delete(fn);
  };
}

export const shown = (f: Frame) => useLab.getState().chatter || !isChatter(f);

export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** last time something went through a port, for the blinking */
export const blinked = new Map<Port, number>();
/** frames we dont show properly, they only leave a little dot */
export const dots: { s: Seen; t: number }[] = [];

/** how many copies of the newest frame are flying around. more than a few dozen means a loop */
export function copies(): number {
  const { seen } = sim.world;
  const trace = seen.at(-1)?.frame.trace;
  let n = 0;
  for (let i = seen.length - 1; i >= 0 && i > seen.length - 600; i--) if (seen[i].frame.trace === trace) n++;
  return n;
}
export const LOOP = 45;

let lastSeen = 0;
let hurry = 1;
let lastNote = 0;
let gen = -1;
let last = 0;
let beatAt = 0;
let dirty = false;
let stopAt: number | null = null;

function busy(): boolean {
  for (const f of sim.world.flights) if (shown(f.frame)) return true;
  return false;
}

function advance(ms: number) {
  const { world } = sim;
  let left = ms;
  for (let guard = 0; left > 0.01 && guard < 4000; guard++) {
    const { speed } = useLab.getState();
    const slow = busy();
    const rate = slow ? (speed * hurry) / HOP : world.waiting ? HURRY : 1;
    const next = world.nextEventAt();
    const wait = next === null ? left : Math.max(0, (next - world.now) / rate);
    const step = Math.min(left, wait);
    // everything that happens at the same moment in one go, but no more. the next bit may need another speed
    world.run(world.now + step * rate + 1e-9, 400);
    left -= Math.max(step, 0.005);
    if (stopAt !== null && world.now >= stopAt) {
      stopAt = null;
      set({ paused: true });
      return;
    }
  }
}

function watch(t: number) {
  const { world } = sim;
  if (gen !== sim.gen) {
    gen = sim.gen;
    lastSeen = world.seen.at(-1)?.id ?? 0;
    lastNote = world.notes.at(-1)?.id ?? 0;
    blinked.clear();
    dots.length = 0;
  }
  for (let i = world.seen.length - 1; i >= 0 && world.seen[i].id > lastSeen; i--) {
    const s = world.seen[i];
    blinked.set(s.from, t);
    blinked.set(s.to, t);
    if (!shown(s.frame)) dots.push({ s, t });
    dirty = true;
  }
  lastSeen = world.seen.at(-1)?.id ?? lastSeen;
  const note = world.notes.at(-1);
  if (note && note.id > lastNote) {
    lastNote = note.id;
    dirty = true;
    play("oops");
  }
  while (dots.length && t - dots[0].t > 420) dots.shift();
  // a loop starts slow and then gets out of hand, same as in real life
  const n = busy() ? copies() : 0;
  hurry = n > LOOP ? Math.min(9, 1 + (n - LOOP) / 45) : 1;
}

function tick(t: number) {
  requestAnimationFrame(tick);
  const dt = Math.min(60, t - last);
  last = t;
  if (!useLab.getState().paused || stopAt !== null) advance(dt);
  watch(t);
  for (const d of draws) d(t, dt);
  if ((dirty && t - beatAt > 140) || t - beatAt > 1000) {
    beatAt = t;
    dirty = false;
    beat();
  }
}

let going = false;
export function start() {
  if (going) return;
  going = true;
  requestAnimationFrame((t) => {
    last = t;
    tick(t);
  });
}

/** play exactly one cable further, then stop again */
export function stepOnce() {
  const { world } = sim;
  let end = Infinity;
  for (const f of world.flights) if (shown(f.frame)) end = Math.min(end, f.t1);
  if (end === Infinity) {
    // nothing in the air, so skip ahead to the next thing that is
    for (let i = 0; i < 3000 && !busy(); i++) {
      const next = world.nextEventAt();
      if (next === null) break;
      world.run(next);
    }
    set({ paused: true });
    return;
  }
  set({ paused: true });
  stopAt = end;
}

export function togglePause() {
  stopAt = null;
  set((s) => ({ paused: !s.paused }));
}
