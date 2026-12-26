import { type Mac, macFor } from "./addr.ts";
import { Heap, type Timer } from "./heap.ts";
import type { Frame } from "./packet.ts";

export type Kind = "pc" | "server" | "switch" | "router" | "hub";

export class Port {
  link: Link | null = null;
  shut = false;
  /** a cable carries one frame at a time per direction, the next one waits for this */
  freeAt = 0;

  constructor(
    readonly dev: Device,
    readonly n: number,
    readonly name: string,
    readonly mac: Mac,
  ) {}

  get other(): Port | null {
    return this.link ? this.link.ends[this.link.ends[0] === this ? 1 : 0] : null;
  }

  get live(): boolean {
    const far = this.other;
    return !!far && !this.shut && !far.shut;
  }
}

export type Link = { id: number; ends: [Port, Port]; color: string };

/** a frame that is on a cable right now */
export type Flight = { id: number; link: Link; from: Port; to: Port; t0: number; t1: number; frame: Frame };

/** every frame on every cable, this is what the sniffer shows */
export type Seen = { id: number; at: number; from: Port; to: Port; link: Link; frame: Frame; died?: string };

/** the sticky note a packet leaves when it dies */
export type Note = {
  id: number;
  at: number;
  dev: string;
  why: string;
  tip?: string;
  frame: Frame | null;
  times: number;
};

const DELAY = 1; // ms to get to the other end
const GAP = 0.3; // ms between two frames on the same cable
const STORM = 260; // this many frames in the air means somebody made a loop
const KEEP = 3000;

export class World {
  now = 0;
  readonly devices = new Map<string, Device>();
  readonly links: Link[] = [];
  readonly flights = new Set<Flight>();
  readonly seen: Seen[] = [];
  readonly notes: Note[] = [];
  storm = false;
  /** pings, page loads etc. that are waiting for something */
  waiting = 0;
  /** total frames ever, so the ui knows when something happened */
  frames = 0;

  private queue = new Heap();
  private seq = 0;
  private ids = 0;
  private traces = 0;
  private rand: number;

  constructor(seed = 1) {
    this.rand = seed >>> 0 || 1;
  }

  /** same seed, same numbers. tests would be a mess otherwise */
  random(): number {
    this.rand = (this.rand + 0x6d2b79f5) >>> 0;
    let t = this.rand;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(max: number): number {
    return Math.floor(this.random() * max);
  }

  newTrace(): number {
    return ++this.traces;
  }

  in(ms: number, fn: () => void): Timer {
    const t: Timer = { at: this.now + ms, seq: this.seq++, fn };
    this.queue.push(t);
    return t;
  }

  /** plays everything up to `until`. returns false if it had to stop early because of a storm */
  run(until: number, limit = 50_000): boolean {
    for (let n = 0; ; n++) {
      const next = this.queue.peek();
      if (!next || next.at > until) break;
      if (n >= limit) return false;
      this.queue.pop();
      this.now = Math.max(this.now, next.at);
      next.fn?.();
    }
    this.now = Math.max(this.now, until);
    return true;
  }

  nextEventAt(): number | null {
    return this.queue.peek()?.at ?? null;
  }

  add(dev: Device) {
    this.devices.set(dev.id, dev);
    dev.start();
  }

  remove(id: string) {
    const dev = this.devices.get(id);
    if (!dev) return;
    for (const p of dev.ports) if (p.link) this.unplug(p.link);
    this.devices.delete(id);
    dev.gone = true;
  }

  plug(a: Port, b: Port, color = "blue"): Link | null {
    if (a.link || b.link || a.dev === b.dev) return null;
    const link: Link = { id: ++this.ids, ends: [a, b], color };
    a.link = b.link = link;
    this.links.push(link);
    a.dev.wired(a);
    b.dev.wired(b);
    return link;
  }

  unplug(link: Link) {
    const i = this.links.indexOf(link);
    if (i < 0) return;
    this.links.splice(i, 1);
    const [a, b] = link.ends;
    a.link = b.link = null;
    for (const f of this.flights) if (f.link === link) this.flights.delete(f);
    a.dev.wired(a);
    b.dev.wired(b);
  }

  setShut(p: Port, shut: boolean) {
    if (p.shut === shut) return;
    p.shut = shut;
    const far = p.other;
    if (shut && p.link) for (const f of this.flights) if (f.link === p.link) this.flights.delete(f);
    p.dev.wired(p);
    far?.dev.wired(far);
  }

  send(from: Port, frame: Frame) {
    const { link, other: to } = from;
    if (!link || !to || !from.live) return;
    if (this.flights.size >= STORM) {
      this.storm = true; // the cable is full, real switches drop stuff here too
      return;
    }
    const t0 = Math.max(this.now, from.freeAt);
    from.freeAt = t0 + GAP;
    const f: Flight = { id: ++this.ids, link, from, to, t0, t1: t0 + DELAY, frame };
    this.flights.add(f);
    this.frames++;
    this.seen.push({ id: f.id, at: t0, from, to, link, frame });
    if (this.seen.length > KEEP) this.seen.splice(0, KEEP / 10);
    this.in(f.t1 - this.now, () => {
      if (!this.flights.delete(f)) return; // cable got pulled while it was on the way
      if (this.storm && this.flights.size < STORM / 4) this.storm = false;
      to.dev.hear(to, frame);
    });
  }

  /** a packet died at this device. says why, and the same thing twice in a row only counts up */
  died(dev: Device, frame: Frame | null, why: string, tip?: string) {
    if (frame) {
      for (let i = this.seen.length - 1; i >= 0 && i > this.seen.length - 200; i--) {
        const s = this.seen[i];
        if (s.frame === frame && s.to.dev === dev) {
          s.died = `${dev.name}: ${why}`;
          break;
        }
      }
    }
    const old = this.notes.findLast((n) => n.dev === dev.id);
    if (old && old.why === why && this.now - old.at < 60_000) {
      old.times++;
      old.at = this.now;
      old.frame = frame;
      return;
    }
    this.notes.push({ id: ++this.ids, at: this.now, dev: dev.id, why, tip, frame, times: 1 });
    if (this.notes.length > 200) this.notes.splice(0, 50);
  }
}

export abstract class Device {
  readonly ports: Port[];
  gone = false;
  name: string;

  constructor(
    readonly world: World,
    readonly id: string,
    readonly kind: Kind,
    portNames: string[],
  ) {
    this.name = id;
    const n = Number(id.replace(/\D/g, "")) & 255;
    this.ports = portNames.map((name, i) => new Port(this, i, name, macFor(n, i + 1)));
  }

  /** a frame came in */
  abstract hear(port: Port, frame: Frame): void;

  /** a cable was plugged in, pulled out, or somebody shut down the other end */
  wired(_port: Port) {}

  start() {}
}

/** repeats everything to everyone. thats the whole device */
export class Hub extends Device {
  constructor(world: World, id: string) {
    super(world, id, "hub", ["1", "2", "3", "4"]);
  }

  hear(port: Port, frame: Frame) {
    for (const p of this.ports) if (p !== port) this.world.send(p, frame);
  }
}
