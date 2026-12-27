import { type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { showIp } from "../engine/addr.ts";
import { MATS } from "../engine/file.ts";
import type { Device, Link, Port } from "../engine/world.ts";
import { Air, inAir } from "./Air.tsx";
import { Cables } from "./Cables.tsx";
import { cam, fitAll, glide, pan, print, toMat, toScreen, zoomAt } from "./camera.ts";
import { blinked, onFrame } from "./clock.ts";
import { CABLE } from "./colors.ts";
import { Gear } from "./Gear.tsx";
import { distTo, MAT, type P, PLUG, portSpot, SIZE } from "./geometry.ts";
import { grab as grabCable, hand, hover, letGo, useHand } from "./hand.ts";
import {
  commit,
  isHost,
  isRouter,
  isSwitch,
  light,
  linkOf,
  onMat,
  plug,
  portId,
  portName,
  recolor,
  removeDevice,
  say,
  set,
  sim,
  unplug,
  useLab,
} from "./lab.ts";
import { MatPrint, TITLE } from "./MatPrint.tsx";
import { Notes } from "./Notes.tsx";
import { ropes } from "./ropes.ts";
import { Stickers } from "./Stickers.tsx";
import { play } from "./sound.ts";

type Hit = { is: "port"; port: Port } | { is: "dev"; dev: Device } | { is: "cable"; link: Link } | null;

const at = (d: Device): P => sim.at.get(d.id) ?? { x: 0, y: 0 };

/** what is under this point of the mat? done with math, so its the same for mouse, pen and thumbs */
export function under(p: P, touch = false): Hit {
  const devs = [...sim.world.devices.values()].reverse();
  let best: { port: Port; d: number } | null = null;
  const reach = Math.max(17, (touch ? 24 : 15) / cam.z);
  for (const dev of devs) {
    const a = at(dev);
    for (const port of dev.ports) {
      const s = portSpot(dev.kind, port.n);
      // a plug sticks out of its port, so you can grab it there too
      const y = (p.y - a.y - s.y) * s.out;
      const away = port.link ? Math.max(0, Math.max(-y, y - PLUG)) : Math.abs(y);
      const d = Math.hypot(p.x - a.x - s.x, away);
      if (d < reach && (!best || d < best.d)) best = { port, d };
    }
  }
  if (best) return { is: "port", port: best.port };
  for (const dev of devs) {
    const a = at(dev);
    const { w, h } = SIZE[dev.kind];
    if (Math.abs(p.x - a.x) < w / 2 && Math.abs(p.y - a.y) < h / 2) return { is: "dev", dev };
  }
  let link: Link | null = null;
  let near = (touch ? 16 : 10) / cam.z;
  for (const l of sim.world.links) {
    const r = ropes.get(l.id);
    const d = r ? distTo(r.rail, p) : Infinity;
    if (d < near) [link, near] = [l, d];
  }
  return link && { is: "cable", link };
}

/** when you drop a cable on a device and miss the holes, it takes the first free one */
export function freePort(hit: Hit, from: Port): Port | null {
  if (hit?.is === "port" && !hit.port.link && hit.port.dev !== from.dev) return hit.port;
  if (hit?.is === "dev" && hit.dev !== from.dev) return hit.dev.ports.find((p) => !p.link) ?? null;
  return null;
}

type Tip = { text: string; x: number; y: number } | null;
const useTip = create<{ tip: Tip; cursor: string }>(() => ({ tip: null, cursor: "" }));

function aboutPort(p: Port): string {
  const head = [portName(p)];
  if (isSwitch(p.dev)) {
    const c = p.dev.cfg[p.n];
    head.push(c.mode === "trunk" ? "trunk" : `VLAN ${c.vlan}`);
  }
  if (isRouter(p.dev) && p.dev.phys[p.n].ip) head.push(showIp(p.dev.phys[p.n].ip));
  const far = p.other;
  const how = !far
    ? p.shut
      ? "Empty and shut down."
      : "Empty. Drag from here to plug in a cable."
    : p.shut
      ? "Shut down. It needs: no shutdown"
      : far.shut
        ? `Goes to ${portName(far)}, but that port is shut down.`
        : {
            on: "",
            off: "",
            wait: "Spanning tree is still checking this one. ",
            block: "Spanning tree blocks this one so there's no loop. ",
          }[light(p)].concat(`Goes to ${portName(far)}.`);
  return `${head.join(", ")}\n${how}`;
}

function aboutHit(h: Hit): string | null {
  if (h?.is === "port") return aboutPort(h.port);
  if (h?.is === "cable") return h.link.ends.map(portName).join(" to ");
  return null;
}

type Grab =
  | { is: "pan"; from: P; last: P }
  | { is: "dev"; dev: Device; off: P; from: P; moved: boolean }
  | { is: "wire"; from: P; port: Port; fresh: boolean }
  | { is: "plug"; from: P; port: Port }
  | { is: "cable"; from: P; link: Link }
  | { is: "envelope"; id: number }
  | { is: "pinch"; far: number; mid: P };

const label = (d: Device) => {
  const kind = { pc: "computer", server: "server", switch: "switch", router: "router", hub: "hub" }[d.kind];
  const ip = isHost(d) && d.eth.ip ? `, ${showIp(d.eth.ip)}` : "";
  const cables = d.ports.flatMap((p) => (p.other ? [portName(p.other)] : []));
  return `${d.name}, ${kind}${ip}, ${cables.length ? `plugged into ${cables.join(" and ")}` : "not plugged in"}`;
};

export function Stage({ intro }: { intro: boolean }) {
  const rev = useLab((s) => s.rev);
  const beat = useLab((s) => s.beat);
  const mat = useLab((s) => s.mat);
  const picked = useLab((s) => s.picked);
  const holding = useHand((s) => s.from !== null);
  const over = useHand((s) => s.over);
  const cursor = useTip((s) => s.cursor);
  const root = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, P>());
  const grab = useRef<Grab | null>(null);
  const handled = useRef(false);
  const devs = useRef(new Map<string, HTMLElement>());

  useLayoutEffect(() => {
    print.box = intro ? TITLE : null;
  }, [intro]);

  useLayoutEffect(() => {
    fitAll(true);
  }, []);

  useEffect(() => {
    let moves = -1;
    let n = 0;
    const leds = new Map<string, string>();
    let gen = sim.gen;
    const stop = onFrame((_, dt) => {
      glide(dt);
      if (cam.moves !== moves && world.current) {
        moves = cam.moves;
        world.current.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
      }
      for (const [id, el] of devs.current) {
        const p = sim.at.get(id);
        if (p) el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
      if (gen !== sim.gen) {
        gen = sim.gen;
        leds.clear();
      }
      // 15 times per second is plenty for some lights
      if (n++ % 4 || !world.current) return;
      const t = performance.now();
      for (const el of world.current.querySelectorAll<SVGElement>("[data-led]")) {
        const id = el.dataset.led ?? "";
        const [d, i] = id.split("/");
        const port = sim.world.devices.get(d)?.ports[Number(i)];
        if (!port) continue;
        const seen = blinks(port, t);
        const now = `${light(port)}${seen ? " hot" : ""}`;
        if (leds.get(id) !== now || el.dataset.l !== now) {
          leds.set(id, now);
          el.dataset.l = now;
        }
      }
    });
    return stop;
  }, []);

  // react attaches wheel listeners as passive, and then you cant stop the page from zooming
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = { x: e.clientX, y: e.clientY };
      const pad = !e.ctrlKey && e.deltaMode === 0 && (e.deltaX !== 0 || Math.abs(e.deltaY) < 40);
      if (pad) pan(-e.deltaX, -e.deltaY);
      else zoomAt(s, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016) * (e.deltaMode === 1 ? 30 : 1)));
    };
    // after a tap the browser also clicks on whatever is under the finger by then. a card just slid in there,
    // so opening PC2 pressed its DHCP button too
    const lift = (e: TouchEvent) => {
      if (handled.current && e.cancelable) e.preventDefault();
      handled.current = false;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("touchend", lift);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchend", lift);
    };
  }, []);

  const finishWire = (hit: Hit) => {
    const { from } = hand;
    if (!from) return;
    const to = freePort(hit, from);
    const color = useHand.getState().color ?? "blue";
    letGo();
    if (to) plug(from, to, color);
    else if (hit?.is === "port" && hit.port.link) say(`${portName(hit.port)} already has a cable in it.`);
    else if (hit?.is === "dev" && hit.dev !== from.dev) say(`${hit.dev.name} has no free port left.`);
  };

  const down = (e: PointerEvent) => {
    const s = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, s);
    root.current?.setPointerCapture(e.pointerId);
    useTip.setState({ tip: null });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (grab.current?.is === "wire") letGo();
      grab.current = {
        is: "pinch",
        far: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
      return;
    }
    if (e.button === 1 || e.button === 2) {
      grab.current = { is: "pan", from: s, last: s };
      return;
    }
    const p = toMat(s);
    const hit = under(p, e.pointerType === "touch");
    // second tap of tap, tap
    if (hand.from) {
      if (hit?.is === "port" && hit.port === hand.from) letGo();
      else finishWire(hit);
      grab.current = { is: "pan", from: s, last: s };
      return;
    }
    const letter = inAir.find((x) => Math.hypot(x.x - s.x, x.y - s.y) < 20);
    if (letter) {
      grab.current = { is: "envelope", id: letter.id };
      return;
    }
    if (hit?.is === "port") {
      const { port } = hit;
      if (port.link) grab.current = { is: "plug", from: s, port };
      else {
        grabCable(port, p);
        grab.current = { is: "wire", from: s, port, fresh: true };
      }
    } else if (hit?.is === "dev") {
      const a = at(hit.dev);
      grab.current = { is: "dev", dev: hit.dev, off: { x: p.x - a.x, y: p.y - a.y }, from: s, moved: false };
    } else if (hit?.is === "cable") grab.current = { is: "cable", from: s, link: hit.link };
    else grab.current = { is: "pan", from: s, last: s };
  };

  const move = (e: PointerEvent) => {
    const s = { x: e.clientX, y: e.clientY };
    const g = grab.current;
    const p = toMat(s);
    if (hand.from) {
      hand.at = p;
      hover(freePort(under(p, e.pointerType === "touch"), hand.from));
    }
    if (!pointers.current.has(e.pointerId)) {
      if (hand.from) return;
      const hit = under(p);
      const text = aboutHit(hit);
      const next =
        hit === null ? "" : hit.is === "port" && !hit.port.link ? "crosshair" : hit.is === "cable" ? "pointer" : "grab";
      useTip.setState({ cursor: next, tip: text ? { text, ...s } : null });
      return;
    }
    pointers.current.set(e.pointerId, s);
    if (!g) return;
    const far = "from" in g ? Math.hypot(s.x - g.from.x, s.y - g.from.y) : 0;
    if (g.is === "pinch") {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const wide = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      pan(mid.x - g.mid.x, mid.y - g.mid.y);
      zoomAt(mid, wide / (g.far || 1));
      g.far = wide;
      g.mid = mid;
    } else if (g.is === "pan") {
      pan(s.x - g.last.x, s.y - g.last.y);
      g.last = s;
    } else if (g.is === "dev") {
      if (!g.moved && far < 5) return;
      g.moved = true;
      const { w, h } = SIZE[g.dev.kind];
      sim.at.set(g.dev.id, {
        x: Math.min(MAT.w - w / 2, Math.max(w / 2, p.x - g.off.x)),
        y: Math.min(MAT.h - h / 2, Math.max(h / 2, p.y - g.off.y)),
      });
    } else if (g.is === "plug" && far > 8) {
      // pulled the plug out, now you hold it
      const { link, other } = g.port;
      if (!link || !other) return;
      const { color } = link;
      unplug(link);
      grabCable(other, p, color);
      grab.current = { is: "wire", from: g.from, port: other, fresh: false };
    } else if (g.is === "cable" && far > 6) grab.current = { is: "pan", from: g.from, last: s };
  };

  const up = (e: PointerEvent) => {
    const s = { x: e.clientX, y: e.clientY };
    pointers.current.delete(e.pointerId);
    const g = grab.current;
    handled.current = g !== null;
    if (g?.is === "pinch") {
      const [rest] = pointers.current.values();
      grab.current = rest ? { is: "pan", from: rest, last: rest } : null;
      return;
    }
    grab.current = null;
    if (!g) return;
    const still = "from" in g && Math.hypot(s.x - g.from.x, s.y - g.from.y) < 6;
    if (g.is === "wire") {
      // a click on a port keeps the cable in your hand until the next click
      if (still && g.fresh) return;
      finishWire(under(toMat(s), e.pointerType === "touch"));
    } else if (g.is === "dev") {
      if (g.moved) {
        sim.at.set(g.dev.id, onMat(g.dev.kind, at(g.dev)));
        commit();
      } else pick(g.dev);
    } else if (g.is === "plug" && g.port.link) set({ picked: { is: "cable", id: g.port.link.id } });
    else if (g.is === "cable") set({ picked: { is: "cable", id: g.link.id } });
    else if (g.is === "envelope") set({ frame: g.id, paper: true, only: null });
    else if (g.is === "pan" && still) set({ picked: null });
  };

  const cancel = (e: PointerEvent) => {
    pointers.current.delete(e.pointerId);
    grab.current = null;
    letGo();
  };

  const key = (e: KeyboardEvent, d: Device) => {
    const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
    if (step) {
      e.preventDefault();
      const a = at(d);
      sim.at.set(d.id, onMat(d.kind, { x: a.x + step[0], y: a.y + step[1] }));
      commit();
    } else if (e.key === "Enter" || e.key === " ") e.stopPropagation();
    else if (e.key === "Delete" || e.key === "Backspace") removeDevice(d.id);
  };

  const all = [...sim.world.devices.values()];
  return (
    <main
      ref={root}
      aria-label="The mat"
      className={`stage${holding ? " holding" : ""}`}
      style={{ cursor: holding ? "crosshair" : cursor }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onPointerLeave={() => useTip.setState({ tip: null })}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div ref={world} className="world">
        <MatPrint mat={MATS.includes(mat) ? mat : "green"} intro={intro} />
        <Stickers />
        {all.map((d) => (
          <div
            key={`${sim.gen}/${d.id}`}
            ref={(el) => {
              if (el) {
                devs.current.set(d.id, el);
                const p = at(d);
                el.style.transform = `translate(${p.x}px, ${p.y}px)`;
              } else devs.current.delete(d.id);
            }}
            className={`dev${picked?.is === "dev" && picked.id === d.id ? " picked" : ""}`}
            style={{ width: SIZE[d.kind].w, height: SIZE[d.kind].h }}
            data-over={over?.startsWith(`${d.id}/`) ? over : undefined}
          >
            <Gear dev={d} rev={`${rev}/${isHost(d) || isSwitch(d) ? beat : 0}`} lines={screenLines(d)} />
            <button
              type="button"
              aria-label={label(d)}
              onKeyDown={(e) => key(e, d)}
              // only the keyboard and screen readers click with detail 0, the mouse goes through the stage
              onClick={(e) => e.detail === 0 && pick(d)}
            />
          </div>
        ))}
        <Cables />
        <PortGlow />
      </div>
      <Air />
      <Notes />
      <CableTools />
      <TipBox />
    </main>
  );
}

const screenLines = (d: Device): string[] | undefined => {
  if (d.kind !== "pc") return;
  const lines = sim.consoles.get(d.id)?.lines.filter((l) => l.kind !== "form" && l.text.trim()) ?? [];
  return lines.slice(-3).map((l) => (l.text.length > 27 ? `${l.text.slice(0, 26)}…` : l.text));
};

const HOT = 90;
const blinks = (p: Port, t: number) => t - (blinked.get(p) ?? -1e9) < HOT;

export function pick(d: Device) {
  const { picked, tab } = useLab.getState();
  if (picked?.is === "dev" && picked.id === d.id) {
    set({ picked: null });
    return;
  }
  play("paper");
  const fits = tab === "browser" ? d.kind === "pc" : d.kind !== "hub";
  set({ picked: { is: "dev", id: d.id }, tab: fits ? tab : "setup" });
}

/** shows which ports can take the cable you are holding */
function PortGlow() {
  const from = useHand((s) => s.from);
  const over = useHand((s) => s.over);
  if (!from) return null;
  const [mine] = from.split("/");
  return (
    <svg className="glow" width={1} height={1} aria-hidden="true">
      {[...sim.world.devices.values()]
        .filter((d) => d.id !== mine)
        .flatMap((d) =>
          d.ports
            .filter((p) => !p.link)
            .map((p) => {
              const s = portSpot(d.kind, p.n);
              const a = at(d);
              const id = portId(p);
              return (
                <rect
                  key={id}
                  className={id === over ? "hot" : ""}
                  x={a.x + s.x - 18}
                  y={a.y + s.y - 16}
                  width={36}
                  height={32}
                  rx={6}
                />
              );
            }),
        )}
    </svg>
  );
}

function TipBox() {
  const tip = useTip((s) => s.tip);
  if (!tip) return null;
  const [head, body] = tip.text.split("\n");
  const left = Math.min(tip.x + 16, innerWidth - 250);
  return (
    <div className="tipbox" style={{ left, top: tip.y + 20 }}>
      <b>{head}</b>
      {body && <span>{body}</span>}
    </div>
  );
}

/** the little toolbar that hangs on a cable when you click it */
function CableTools() {
  useLab((s) => s.rev);
  const picked = useLab((s) => s.picked);
  const only = useLab((s) => s.only);
  const ref = useRef<HTMLDivElement>(null);
  const link = picked?.is === "cable" ? linkOf(picked.id) : undefined;
  const id = link?.id;

  useEffect(() => {
    if (id === undefined) return;
    return onFrame(() => {
      const r = ropes.get(id);
      if (!r || !ref.current) return;
      const p = toScreen(r.rail.pts[14]);
      const x = Math.min(innerWidth - 150, Math.max(150, p.x));
      ref.current.style.transform = `translate(${x}px, ${p.y + 22}px) translateX(-50%)`;
    });
  }, [id]);

  if (!link) return null;
  const listening = only === `c${link.id}`;
  return (
    <div ref={ref} className="cabletools" onPointerDown={(e) => e.stopPropagation()}>
      <p>{link.ends.map(portName).join(" to ")}</p>
      <div className="swatches">
        {Object.entries(CABLE).map(([c, { skin, name }]) => (
          <button
            key={c}
            type="button"
            aria-label={`${name} cable`}
            aria-pressed={link.color === c}
            style={{ background: skin }}
            onClick={() => recolor(link, c)}
          />
        ))}
      </div>
      <div className="row">
        <button type="button" onClick={() => set({ only: listening ? null : `c${link.id}`, paper: true })}>
          {listening ? "Stop listening" : "Listen here"}
        </button>
        <button type="button" onClick={() => unplug(link)}>
          Unplug
        </button>
      </div>
    </div>
  );
}
