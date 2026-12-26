import { calm } from "./clock.ts";
import { type Box, boxOf, MAT, type P } from "./geometry.ts";
import { sim } from "./lab.ts";

/** a point on the mat ends up at x + p.x * z on the screen */
export const cam = { x: 0, y: 0, z: 1, moves: 0 };
let goal: { x: number; y: number; z: number } | null = null;

const MIN = 0.28;
const MAX = 2;

export const toMat = (s: P): P => ({ x: (s.x - cam.x) / cam.z, y: (s.y - cam.y) / cam.z });
export const toScreen = (p: P): P => ({ x: cam.x + p.x * cam.z, y: cam.y + p.y * cam.z });

function put(x: number, y: number, z: number) {
  // you can look past the edge of the mat but not lose it
  const [w, h] = [innerWidth, innerHeight];
  const keep = 160;
  cam.z = z;
  cam.x = Math.min(w - keep, Math.max(keep - MAT.w * z, x));
  cam.y = Math.min(h - keep, Math.max(keep - MAT.h * z, y));
  cam.moves++;
}

export function pan(dx: number, dy: number) {
  goal = null;
  put(cam.x + dx, cam.y + dy, cam.z);
}

export function zoomAt(s: P, k: number) {
  goal = null;
  const z = Math.min(MAX, Math.max(MIN, cam.z * k));
  const p = toMat(s);
  put(s.x - p.x * z, s.y - p.y * z, z);
}

export type Free = { left: number; top: number; right: number; bottom: number };

/** the part of the screen that isnt covered by paper, trays and buttons */
export function free(): Free {
  const f = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  for (const el of document.querySelectorAll<HTMLElement>("[data-cover]")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    let side = el.dataset.cover;
    // on phones the things from the sides end up at the bottom
    if ((side === "left" || side === "right") && r.width > innerWidth * 0.6) side = "bottom";
    if (side === "left") f.left = Math.max(f.left, r.right);
    if (side === "right") f.right = Math.min(f.right, r.left);
    if (side === "top") f.top = Math.max(f.top, r.bottom);
    if (side === "bottom") f.bottom = Math.min(f.bottom, r.top);
  }
  return f;
}

export function middle(): P {
  const f = free();
  return toMat({ x: (f.left + f.right) / 2, y: (f.top + f.bottom) / 2 });
}

/** something printed on the mat that should be visible too */
export const print: { box: Box | null } = { box: null };

/** show everything. now = dont glide there */
export function fitAll(now = false) {
  const things = [...sim.world.devices.values()].map((d) => ({
    kind: d.kind,
    ...(sim.at.get(d.id) ?? { x: 0, y: 0 }),
  }));
  const b = boxOf(things) ?? { x0: 700, y0: 500, x1: 1700, y1: 1100 };
  if (print.box) {
    b.x0 = Math.min(b.x0, print.box.x0);
    b.y0 = Math.min(b.y0, print.box.y0);
    b.x1 = Math.max(b.x1, print.box.x1);
    b.y1 = Math.max(b.y1, print.box.y1);
  }
  const f = free();
  const pad = Math.min(56, (f.right - f.left) * 0.06);
  const [w, h] = [f.right - f.left - pad * 2, f.bottom - f.top - pad * 2];
  const z = Math.min(1.15, Math.max(MIN, Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0))));
  const x = (f.left + f.right) / 2 - ((b.x0 + b.x1) / 2) * z;
  const y = (f.top + f.bottom) / 2 - ((b.y0 + b.y1) / 2) * z;
  if (now || calm()) put(x, y, z);
  else goal = { x, y, z };
}

/** if a panel slid over this device, move the mat until you can see it again */
export function reveal(id: string) {
  const at = sim.at.get(id);
  const dev = sim.world.devices.get(id);
  const b = at && dev && boxOf([{ kind: dev.kind, ...at }]);
  if (!at || !b) return;
  const f = free();
  const [a, c] = [toScreen({ x: b.x0, y: b.y0 }), toScreen({ x: b.x1, y: b.y1 })];
  const out = (from: number, to: number, lo: number, hi: number) =>
    to - from > hi - lo ? (lo + hi - from - to) / 2 : from < lo ? lo - from + 14 : to > hi ? hi - to - 14 : 0;
  const [dx, dy] = [out(a.x, c.x, f.left, f.right), out(a.y, c.y, f.top, f.bottom)];
  if (!dx && !dy) return;
  if (calm()) put(cam.x + dx, cam.y + dy, cam.z);
  else goal = { x: cam.x + dx, y: cam.y + dy, z: cam.z };
}

/** the camera glides, called once per frame */
export function glide(dt: number) {
  if (!goal) return;
  const k = 1 - Math.exp(-dt / 90);
  const z = cam.z + (goal.z - cam.z) * k;
  put(cam.x + (goal.x - cam.x) * k, cam.y + (goal.y - cam.y) * k, z);
  if (Math.abs(goal.x - cam.x) + Math.abs(goal.y - cam.y) < 0.4 && Math.abs(goal.z - cam.z) < 0.001) {
    const g = goal;
    goal = null;
    put(g.x, g.y, g.z);
  }
}
