import { type PointerEvent, useEffect, useRef, useState } from "react";
import { LIMIT, make } from "../engine/file.ts";
import { type Kind, World } from "../engine/world.ts";
import { cam, middle, print, toMat } from "./camera.ts";
import { Gear } from "./Gear.tsx";
import { boxOf, type P, SIZE } from "./geometry.ts";
import { addDevice, say, set, sim, useLab } from "./lab.ts";
import { TossButton } from "./Receipt.tsx";
import { ropes } from "./ropes.ts";

const PARTS: { kind: Kind; name: string; label: string }[] = [
  { kind: "pc", name: "Computer", label: "PC" },
  { kind: "server", name: "Server", label: "SRV" },
  { kind: "switch", name: "Switch", label: "SW" },
  { kind: "router", name: "Router", label: "R" },
  { kind: "hub", name: "Hub", label: "HUB" },
];

// one of each that nobody ever plugs in, only to look at
const scrap = new World();
const samples = PARTS.map((p, i) => {
  const d = make(scrap, p.kind, `d${i + 1}`);
  d.name = p.label;
  return d;
});

const TAPE = { w: 150, h: 44 };

/** a spot where nothing is yet, as close to the middle as possible */
function spot(kind: Carry["kind"]): P {
  const m = middle();
  const { w, h } = kind === "tape" ? TAPE : SIZE[kind];
  const taken = [...sim.world.devices.values()].flatMap(
    (d) => boxOf([{ kind: d.kind, ...(sim.at.get(d.id) ?? m) }]) ?? [],
  );
  for (const s of useLab.getState().stickers) taken.push({ x0: s.x, y0: s.y, x1: s.x + TAPE.w, y1: s.y + TAPE.h });
  if (print.box) taken.push(print.box);
  // tape goes under the cables, then you cant read it
  const wires = kind === "tape" ? [...ropes.values()].flatMap((r) => r.rail.pts) : [];
  for (let r = 0; r < 900; r += 60) {
    for (let a = 0; a < 12; a++) {
      const p = { x: m.x + Math.cos((a * Math.PI) / 6) * r, y: m.y + Math.sin((a * Math.PI) / 6) * r };
      const near = (x0: number, y0: number, x1: number, y1: number, gap: number) =>
        p.x - w / 2 - gap < x1 && p.x + w / 2 + gap > x0 && p.y - h / 2 - gap < y1 && p.y + h / 2 + gap > y0;
      if (taken.some((b) => near(b.x0, b.y0, b.x1, b.y1, 24))) continue;
      if (wires.some((q) => near(q.x, q.y, q.x, q.y, 14))) continue;
      return p;
    }
  }
  return m;
}

function addTape(p: P) {
  const { stickers } = useLab.getState();
  if (stickers.length >= LIMIT.stickers) {
    say("That's enough tape for one mat.");
    return;
  }
  // a single space means: open it so i can type
  set({ stickers: [...stickers, { x: Math.round(p.x - 70), y: Math.round(p.y - 16), text: " " }] });
}

type Carry = { kind: Kind | "tape"; x: number; y: number };

export function Tray() {
  const [carry, setCarry] = useState<Carry | null>(null);
  const from = useRef<{ kind: Kind | "tape"; x: number; y: number } | null>(null);
  const tray = useRef<HTMLElement>(null);
  const dropped = useRef(false);

  useEffect(() => {
    if (!carry) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      from.current = null;
      setCarry(null);
    };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [carry]);

  const put = (kind: Kind | "tape", p: P) => (kind === "tape" ? addTape(p) : addDevice(kind, p));

  const handlers = (kind: Kind | "tape") => ({
    onPointerDown: (e: PointerEvent) => {
      if (e.button) return;
      from.current = { kind, x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent) => {
      const f = from.current;
      if (!f) return;
      if (!carry && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 7) return;
      setCarry({ kind, x: e.clientX, y: e.clientY });
    },
    onPointerUp: (e: PointerEvent) => {
      const dragged = carry;
      from.current = null;
      setCarry(null);
      if (!dragged) return;
      // the browser still sends a click after this, and that one would put a second device
      dropped.current = true;
      setTimeout(() => {
        dropped.current = false;
      });
      const r = tray.current?.getBoundingClientRect();
      const back = r && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
      if (!back) put(kind, toMat({ x: e.clientX, y: e.clientY }));
    },
    onPointerCancel: () => {
      from.current = null;
      setCarry(null);
    },
    // a normal click or enter puts it somewhere in the middle
    onClick: () => {
      if (dropped.current) return;
      put(kind, spot(kind));
    },
  });

  return (
    <>
      <nav className="tray" ref={tray} data-cover="left" aria-label="Parts">
        {PARTS.map((p, i) => (
          <button
            key={p.kind}
            type="button"
            className="part"
            {...handlers(p.kind)}
            title={`Drag a ${p.name.toLowerCase()} onto the mat`}
          >
            <span className="cutout">
              <span style={{ scale: String(Math.min(76 / SIZE[p.kind].w, 50 / SIZE[p.kind].h)) }}>
                <Gear dev={samples[i]} rev="" />
              </span>
            </span>
            {p.name}
          </button>
        ))}
        <button type="button" className="part" {...handlers("tape")} title="Tape to write on">
          <span className="cutout">
            <span className="tapepart">note</span>
          </span>
          Tape
        </button>
        <TossButton />
      </nav>
      {carry && (
        <div className="carry" style={{ left: carry.x, top: carry.y, scale: String(cam.z) }}>
          {carry.kind === "tape" ? (
            <span className="tapepart">note</span>
          ) : (
            <Gear dev={samples[PARTS.findIndex((p) => p.kind === carry.kind)]} rev="" />
          )}
        </div>
      )}
    </>
  );
}
