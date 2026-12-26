import type { Port } from "../engine/world.ts";
import { calm } from "./clock.ts";
import { type Curve, cableEnd, type End, hang, type P, portSpot, type Rail, rail } from "./geometry.ts";
import { sim } from "./lab.ts";

// every cable is a spring with a weight in the middle. enough physics to look like a cable, not enough to be one

export type Rope = { a: End; b: End; sway: P; v: P; curve: Curve; rail: Rail; seen: number };
export const ropes = new Map<number, Rope>();

const STIFF = 170;
const DAMP = 9;

export const endOf = (p: Port): End => cableEnd(sim.at.get(p.dev.id) ?? { x: 0, y: 0 }, portSpot(p.dev.kind, p.n));

let round = 0;

/** moves every cable a bit and tells you which ones look different now */
export function swing(dt: number): Set<number> {
  const changed = new Set<number>();
  const still = calm();
  round++;
  for (const l of sim.world.links) {
    const [a, b] = [endOf(l.ends[0]), endOf(l.ends[1])];
    let r = ropes.get(l.id);
    if (!r) {
      const curve = hang(a, b);
      // new cables drop into place
      r = { a, b, sway: { x: 0, y: still ? 0 : -46 }, v: { x: 0, y: 0 }, curve, rail: rail(curve), seen: 0 };
      ropes.set(l.id, r);
      changed.add(l.id);
    }
    r.seen = round;
    const moved = a.x !== r.a.x || a.y !== r.a.y || b.x !== r.b.x || b.y !== r.b.y;
    if (moved && !still) {
      // the middle of the cable is lazy and stays behind
      r.sway.x -= (a.x - r.a.x + b.x - r.b.x) * 0.35;
      r.sway.y -= (a.y - r.a.y + b.y - r.b.y) * 0.35;
    }
    r.a = a;
    r.b = b;
    const awake = Math.abs(r.sway.x) + Math.abs(r.sway.y) + Math.abs(r.v.x) * 0.02 + Math.abs(r.v.y) * 0.02 > 0.15;
    if (awake) {
      for (let left = Math.min(dt, 48) / 1000; left > 0; left -= 0.008) {
        const h = Math.min(left, 0.008);
        for (const k of ["x", "y"] as const) {
          r.v[k] += (-STIFF * r.sway[k] - DAMP * r.v[k]) * h;
          r.sway[k] += r.v[k] * h;
        }
      }
    } else if (r.sway.x || r.sway.y) {
      r.sway = { x: 0, y: 0 };
      r.v = { x: 0, y: 0 };
      changed.add(l.id);
    }
    if (moved || awake) changed.add(l.id);
    if (changed.has(l.id)) {
      r.curve = hang(a, b, r.sway);
      r.rail = rail(r.curve);
    }
  }
  if (ropes.size > sim.world.links.length) for (const [id, r] of ropes) if (r.seen !== round) ropes.delete(id);
  return changed;
}
