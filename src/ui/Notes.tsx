import { useEffect, useRef } from "react";
import type { Note } from "../engine/world.ts";
import { cam, toScreen } from "./camera.ts";
import { onFrame } from "./clock.ts";
import { SIZE } from "./geometry.ts";
import { Cross } from "./icons.tsx";
import { set, sim, useLab } from "./lab.ts";

const STAY = 45_000;
const COLORS = ["#ffe26a", "#ffc2d4", "#a9e4f5"];

const first = new Map<number, { t: number; times: number }>();
const gone = new Set<number>();

/** one note per device, the newest three. more than that is just wallpaper */
function current(): Note[] {
  const out: Note[] = [];
  const t = performance.now();
  for (let i = sim.world.notes.length - 1; i >= 0 && out.length < 3; i--) {
    const n = sim.world.notes[i];
    const f = first.get(n.id);
    if (!f || f.times !== n.times) {
      first.set(n.id, { t, times: n.times });
      if (f) gone.delete(n.id);
    } else if (t - f.t > STAY) continue;
    if (gone.has(n.id) || out.some((o) => o.dev === n.dev)) continue;
    out.push(n);
  }
  return out.reverse();
}

const upper = (s: string) => s[0].toUpperCase() + s.slice(1);

export function Notes() {
  useLab((s) => s.beat);
  useLab((s) => s.rev);
  const els = useRef(new Map<number, HTMLElement>());
  const list = current().filter((n) => sim.world.devices.has(n.dev));

  useEffect(
    () =>
      onFrame(() => {
        for (const [id, el] of els.current) {
          const n = sim.world.notes.find((x) => x.id === id);
          const at = n && sim.at.get(n.dev);
          const dev = n && sim.world.devices.get(n.dev);
          if (!at || !dev) continue;
          const { w, h } = SIZE[dev.kind];
          const p = toScreen({ x: at.x + w / 2 - 14, y: at.y - h / 2 - 34 });
          el.style.transform = `translate(${p.x}px, ${p.y}px) scale(${Math.min(1.05, Math.max(0.82, cam.z))})`;
        }
      }),
    [],
  );

  return (
    <div className="notes" aria-live="polite">
      {list.map((n) => {
        const dev = sim.world.devices.get(n.dev);
        const frame = n.frame;
        const about = frame && sim.world.seen.findLast((s) => s.frame === frame);
        return (
          <article
            key={n.id}
            className="note"
            ref={(el) => {
              if (el) els.current.set(n.id, el);
              else els.current.delete(n.id);
            }}
          >
            <div className="notein" style={{ background: COLORS[n.id % 3], rotate: `${((n.id * 7) % 5) - 2}deg` }}>
              <h2>
                {dev?.name}
                {n.times > 1 && <span> {n.times} times now</span>}
              </h2>
              <p>{upper(n.why)}.</p>
              {n.tip && <p className="tip">{n.tip}</p>}
              {about && (
                <button
                  type="button"
                  className="notelink"
                  onClick={() => set({ frame: about.id, paper: true, only: null })}
                >
                  look at the packet
                </button>
              )}
              <button
                type="button"
                className="noteclose"
                aria-label="Throw this note away"
                onClick={() => {
                  gone.add(n.id);
                  set((s) => ({ beat: s.beat + 1 }));
                }}
              >
                <Cross />
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
