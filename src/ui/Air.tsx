import { useEffect, useRef } from "react";
import { caption } from "../engine/packet.ts";
import type { Flight } from "../engine/world.ts";
import { cam, toScreen } from "./camera.ts";
import { calm, dots, onFrame, shown } from "./clock.ts";
import { ENVELOPE } from "./colors.ts";
import { along, type P } from "./geometry.ts";
import { sim, useLab } from "./lab.ts";
import { ropes } from "./ropes.ts";

/** envelopes on screen right now, so you can click them */
export const inAir: { id: number; x: number; y: number }[] = [];

const INK = "#16211d";

function envelope(c: CanvasRenderingContext2D, p: P, k: number, color: string, tag: string | null, ring: boolean) {
  const [w, h] = [32 * k, 21 * k];
  const [x, y] = [p.x - w / 2, p.y - h / 2];
  c.fillStyle = "rgba(0,0,0,.25)";
  c.fillRect(x + 3 * k, y + 5 * k, w, h);
  c.fillStyle = color;
  c.strokeStyle = INK;
  c.lineWidth = Math.max(1, 1.5 * k);
  c.lineJoin = "round";
  c.beginPath();
  c.rect(x, y, w, h);
  c.fill();
  c.stroke();
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(p.x, p.y + 2.5 * k);
  c.lineTo(x + w, y);
  c.stroke();
  if (ring) {
    c.strokeStyle = "#fff";
    c.lineWidth = 2.5;
    c.strokeRect(x - 5, y - 5, w + 10, h + 10);
  }
  if (!tag) return;
  c.font = `650 ${Math.max(10, 12.5 * k)}px "Archivo Variable", sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  const tw = c.measureText(tag).width + 9;
  const ty = y + h + 10.5 * k;
  c.fillStyle = INK;
  c.fillRect(p.x - tw / 2, ty - 7.5 * k, tw, 15 * k);
  c.fillStyle = "#fff";
  c.fillText(tag, p.x, ty + 0.5);
}

function where(f: Pick<Flight, "link" | "from">, t: number): P | null {
  const r = ropes.get(f.link.id);
  if (!r) return null;
  const forward = f.from === f.link.ends[0];
  const u = forward ? t : 1 - t;
  const p = along(r.rail, u);
  const q = along(r.rail, Math.min(1, u + 0.02));
  const o = along(r.rail, Math.max(0, u - 0.02));
  const len = Math.hypot(q.x - o.x, q.y - o.y) || 1;
  // traffic keeps to the right, so two packets that meet dont cover each other
  const side = forward ? 9 : -9;
  return toScreen({ x: p.x - ((q.y - o.y) / len) * side, y: p.y + ((q.x - o.x) / len) * side });
}

export function Air() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const c = canvas?.getContext("2d");
    if (!canvas || !c) return;
    let blank = false;
    const still = calm();
    return onFrame((t) => {
      const { world } = sim;
      inAir.length = 0;
      if (!world.flights.size && !dots.length && blank) return;
      const dpr = Math.min(2, devicePixelRatio || 1);
      const [w, h] = [Math.round(innerWidth * dpr), Math.round(innerHeight * dpr)];
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, innerWidth, innerHeight);
      blank = true;

      for (const d of dots) {
        if (still) break;
        const p = where(d.s, (t - d.t) / 420);
        if (!p) continue;
        blank = false;
        c.beginPath();
        c.arc(p.x, p.y, 3.4 * Math.max(0.7, cam.z), 0, Math.PI * 2);
        c.fillStyle = "rgba(233,255,241,.8)";
        c.fill();
      }

      const k = Math.min(1.25, Math.max(0.62, cam.z));
      const many = world.flights.size > 40;
      const { frame } = useLab.getState();
      const trace = frame === null ? null : (world.seen.findLast((s) => s.id === frame)?.frame.trace ?? null);
      for (const f of world.flights) {
        if (!shown(f.frame)) continue;
        const part = (world.now - f.t0) / (f.t1 - f.t0);
        if (part < 0) continue;
        const p = where(f, still ? 0.5 : part);
        if (!p) continue;
        blank = false;
        const { flavour, tag } = caption(f.frame);
        // squeezes out of the plug and back into the next one
        const grow = still ? 1 : Math.min(1, 0.55 + Math.min(part, 1 - part) * 5);
        envelope(c, p, k * grow, ENVELOPE[flavour], many ? null : tag, trace !== null && f.frame.trace === trace);
        inAir.push({ id: f.id, ...p });
      }
    });
  }, []);

  return <canvas ref={ref} className="air" />;
}
