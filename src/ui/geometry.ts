import type { Kind } from "../engine/world.ts";

export type P = { x: number; y: number };
/** a spot on the mat plus the way the cable leaves it: 1 is down, -1 is up */
export type End = P & { out: 1 | -1 };
export type Curve = [P, P, P, P];

export const MAT = { w: 2600, h: 1700 };

export const SIZE: Record<Kind, { w: number; h: number }> = {
  pc: { w: 132, h: 134 },
  server: { w: 118, h: 148 },
  switch: { w: 344, h: 98 },
  router: { w: 276, h: 98 },
  hub: { w: 216, h: 92 },
};

export const PLUG = 30; // middle of the socket to the end of the rubber boot

/** measured from the middle of the device */
export function portSpot(kind: Kind, n: number): End {
  if (kind === "switch") return { x: -92 + n * 32, y: 16, out: 1 };
  if (kind === "router") return { x: -36 + n * 45, y: 16, out: 1 };
  if (kind === "hub") return { x: -30 + n * 38, y: 14, out: 1 };
  return { x: kind === "pc" ? 0 : 22, y: -SIZE[kind].h / 2 + 10, out: -1 };
}

/** where the cable starts to hang, thats behind the plug */
export const cableEnd = (at: P, spot: End): End => ({
  x: at.x + spot.x,
  y: at.y + spot.y + PLUG * spot.out,
  out: spot.out,
});

/** a cable that hangs like a cable. sway is how far it swings right now */
export function hang(a: End, b: End, sway: P = { x: 0, y: 0 }): Curve {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const reach = 26 + Math.min(d, 900) * 0.3;
  // if it has to go back over itself it needs more slack
  const back = (e: End, o: End) => Math.max(0, (e.y - o.y) * e.out) * 0.35;
  const bend = (e: End, o: End): P => ({ x: e.x + sway.x, y: e.y + e.out * (reach + back(e, o)) + 8 + sway.y });
  return [a, bend(a, b), bend(b, a), b];
}

export function pointAt([a, b, c, d]: Curve, t: number): P {
  const u = 1 - t;
  const f = (k: "x" | "y") => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
  return { x: f("x"), y: f("y") };
}

const n = (x: number) => Math.round(x * 10) / 10;
export const pathOf = ([a, b, c, d]: Curve) =>
  `M${n(a.x)} ${n(a.y)}C${n(b.x)} ${n(b.y)} ${n(c.x)} ${n(c.y)} ${n(d.x)} ${n(d.y)}`;

const STEPS = 28;
export type Rail = { pts: P[]; far: number[]; length: number };

/** so packets move at the same speed everywhere and dont rush through the bend */
export function rail(c: Curve): Rail {
  const pts = Array.from({ length: STEPS + 1 }, (_, i) => pointAt(c, i / STEPS));
  const far = [0];
  for (let i = 1; i <= STEPS; i++) far.push(far[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, far, length: far[STEPS] };
}

export function along(r: Rail, t: number): P {
  const want = Math.min(1, Math.max(0, t)) * r.length;
  let i = 1;
  while (i < STEPS && r.far[i] < want) i++;
  const part = (want - r.far[i - 1]) / (r.far[i] - r.far[i - 1] || 1);
  const [p, q] = [r.pts[i - 1], r.pts[i]];
  return { x: p.x + (q.x - p.x) * part, y: p.y + (q.y - p.y) * part };
}

export const distTo = (r: Rail, p: P) => Math.min(...r.pts.map((q) => Math.hypot(q.x - p.x, q.y - p.y)));

export type Box = { x0: number; y0: number; x1: number; y1: number };

export function boxOf(things: { kind: Kind; x: number; y: number }[]): Box | null {
  if (!things.length) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const t of things) {
    const { w, h } = SIZE[t.kind];
    b.x0 = Math.min(b.x0, t.x - w / 2);
    b.x1 = Math.max(b.x1, t.x + w / 2);
    b.y0 = Math.min(b.y0, t.y - h / 2);
    b.y1 = Math.max(b.y1, t.y + h / 2);
  }
  return b;
}
