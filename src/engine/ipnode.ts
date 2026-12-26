import {
  ALL_ONES,
  broadcastOf,
  EVERYONE,
  type Ip,
  isMulticast,
  type Mac,
  netOf,
  sameNet,
  showIp,
  showNet,
} from "./addr.ts";
import type { Timer } from "./heap.ts";
import type { Arp, Echo, Frame, Icmp, IcmpError, Ipv4, Udp } from "./packet.ts";
import { UNREACHABLE } from "./packet.ts";
import { TcpStack } from "./tcp.ts";
import { Device, type Kind, type Port, type World } from "./world.ts";

export type Iface = {
  name: string;
  port: Port;
  /** 802.1Q tag, only for router subinterfaces */
  tag: number | null;
  ip: Ip; // 0 = not set
  bits: number;
  shut: boolean;
};

export type RouteFrom = "connected" | "static" | "rip" | "gateway";
export type Route = { net: Ip; bits: number; via: Ip | null; iface: Iface; from: RouteFrom; cost: number };

export type UdpMsg = { p: Ipv4; udp: Udp; iface: Iface; frame: Frame };
type Waiting = { iface: Iface; packets: { p: Ipv4; trace: number; own: boolean }[]; tries: number; timer: Timer };

const ARP_WAIT = 1000;
const ARP_TRIES = 3;
const ARP_KEEP = 240_000;
const TRUST: Record<RouteFrom, number> = { connected: 0, static: 1, gateway: 1, rip: 120 };

/** anything with an ip address: pcs, servers and routers all run this same code */
export abstract class IpNode extends Device {
  readonly arp = new Map<Ip, { mac: Mac; iface: Iface; at: number }>();
  readonly udp = new Map<number, (m: UdpMsg) => void>();
  /** icmp errors about our own udp packets, by source port */
  readonly udpErrors = new Map<number, (from: Ip) => void>();
  readonly pings = new Map<number, (p: Ipv4, m: Icmp, ms: number) => void>();
  readonly tcp: TcpStack;

  private waiting = new Map<Ip, Waiting>();
  private packetId: number;

  constructor(world: World, id: string, kind: Kind, ports: string[]) {
    super(world, id, kind, ports);
    this.tcp = new TcpStack(this);
    this.packetId = world.int(0xffff);
  }

  abstract get ifaces(): Iface[];
  /** routes that dont come from the interfaces themselves */
  protected abstract moreRoutes(): Route[];

  // ---- addresses and routes ----

  isUp(i: Iface): boolean {
    return i.port.live && !i.shut;
  }

  mine(a: Ip): boolean {
    return a !== 0 && this.ifaces.some((i) => i.ip === a);
  }

  routes(): Route[] {
    const direct = this.ifaces
      .filter((i) => i.ip && this.isUp(i))
      .map((iface): Route => {
        return { net: netOf(iface.ip, iface.bits), bits: iface.bits, via: null, iface, from: "connected", cost: 0 };
      });
    return [...direct, ...this.moreRoutes()];
  }

  /** the connected interface that can reach this neighbour */
  ifaceTo(a: Ip): Iface | null {
    return this.ifaces.find((i) => i.ip && this.isUp(i) && sameNet(a, i.ip, i.bits)) ?? null;
  }

  /** most specific route wins, then the most trusted one */
  lookup(dst: Ip): Route | null {
    let best: Route | null = null;
    for (const r of this.routes()) {
      if (!sameNet(dst, r.net, r.bits)) continue;
      const d = best && (r.bits - best.bits || TRUST[best.from] - TRUST[r.from] || best.cost - r.cost);
      if (d === null || d > 0) best = r;
    }
    return best;
  }

  // ---- sending ----

  /** build a packet and send it wherever the routing table says. false = no way to get there */
  sendIp(dst: Ip, body: Ipv4["body"], o: { src?: Ip; ttl?: number; trace?: number } = {}): boolean {
    this.packetId = (this.packetId + 1) & 0xffff;
    const p: Ipv4 = { is: "ip", src: o.src ?? 0, dst, ttl: o.ttl ?? 64, id: this.packetId, body };
    const trace = o.trace ?? this.world.newTrace();
    if (this.mine(dst) || dst >>> 24 === 127) {
      const self = { ...p, src: dst };
      this.world.in(0.05, () => this.local(this.ifaces[0], self, this.wrap(this.ifaces[0], EVERYONE, self, trace)));
      return true;
    }
    const r = this.lookup(dst);
    if (!r) return false;
    p.src ||= r.iface.ip;
    this.hop(r.iface, r.via ?? dst, p, trace, true);
    return true;
  }

  sendUdp(dst: Ip, sport: number, dport: number, body: Udp["body"], src?: Ip): boolean {
    return this.sendIp(dst, { is: "udp", sport, dport, body }, { src });
  }

  /** skip the routing table and shout on one cable. dhcp and rip need this */
  shout(iface: Iface, dst: Ip, mac: Mac, body: Udp, src = iface.ip, ttl = 64) {
    const p: Ipv4 = { is: "ip", src, dst, ttl, id: this.packetId++ & 0xffff, body };
    this.world.send(iface.port, this.wrap(iface, mac, p, this.world.newTrace()));
  }

  protected wrap(iface: Iface, dst: Mac, body: Frame["body"], trace: number): Frame {
    const f: Frame = { trace, src: iface.port.mac, dst, body };
    if (iface.tag !== null) f.vlan = iface.tag;
    return f;
  }

  /** put a packet on the cable, but first find out the mac of whoever is next */
  protected hop(iface: Iface, next: Ip, p: Ipv4, trace: number, own: boolean) {
    if (next === ALL_ONES || (iface.bits < 31 && next === broadcastOf(iface.ip, iface.bits))) {
      this.world.send(iface.port, this.wrap(iface, EVERYONE, p, trace));
      return;
    }
    const known = this.arp.get(next);
    if (known && known.iface.name === iface.name && this.world.now - known.at < ARP_KEEP) {
      this.world.send(iface.port, this.wrap(iface, known.mac, p, trace));
      return;
    }
    const w = this.waiting.get(next);
    if (w) {
      if (w.packets.length < 8) w.packets.push({ p, trace, own });
      return;
    }
    const entry: Waiting = { iface, packets: [{ p, trace, own }], tries: 0, timer: { at: 0, seq: 0, fn: null } };
    this.waiting.set(next, entry);
    this.askWho(next, entry);
  }

  private askWho(next: Ip, w: Waiting) {
    if (w.tries++ === ARP_TRIES) {
      this.waiting.delete(next);
      for (const x of w.packets) this.nobodyHome(next, w.iface, x.p, x.trace, x.own);
      return;
    }
    const { iface } = w;
    const ask: Arp = { is: "arp", op: 1, sha: iface.port.mac, spa: iface.ip, tha: "00:00:00:00:00:00", tpa: next };
    this.world.send(iface.port, this.wrap(iface, EVERYONE, ask, this.world.newTrace()));
    w.timer = this.world.in(ARP_WAIT, () => this.askWho(next, w));
  }

  private nobodyHome(next: Ip, iface: Iface, p: Ipv4, trace: number, own: boolean) {
    const f = this.wrap(iface, EVERYONE, p, trace);
    if (next === p.dst) {
      const net = showNet(iface.ip, iface.bits);
      this.world.died(
        this,
        f,
        `asked ${ARP_TRIES} times who has ${showIp(next)}, nobody answered`,
        `${this.name} thinks ${showIp(next)} is on its own network (${net}), so it asked on the cable and not a router.`,
      );
    } else {
      this.world.died(
        this,
        f,
        `the next router ${showIp(next)} doesn't answer`,
        `Everything for ${showIp(p.dst)} should go through ${showIp(next)}. Is that address right?`,
      );
    }
    this.complain(p, 3, UNREACHABLE.host, own ? undefined : trace, own);
  }

  // ---- receiving ----

  hear(port: Port, frame: Frame) {
    if (frame.dst !== EVERYONE && frame.dst !== port.mac && !this.wantsGroup(frame.dst)) return; // not for me
    const iface = this.ifaceFor(port, frame);
    if (!iface) return;
    if (frame.body.is === "arp") this.hearArp(iface, frame.body);
    else if (frame.body.is === "ip") this.hearIp(iface, frame.body, frame);
  }

  protected wantsGroup(_mac: Mac): boolean {
    return false;
  }

  protected ifaceFor(port: Port, frame: Frame): Iface | null {
    const i = this.ifaces.find((x) => x.port === port && x.tag === (frame.vlan ?? null));
    if (i) return i.shut ? null : i;
    if (frame.vlan !== undefined && frame.dst === port.mac) {
      this.world.died(
        this,
        frame,
        `got a frame with a VLAN ${frame.vlan} tag and has no idea what to do with it`,
        "The switch port on the other end is a trunk. Computers want a normal access port.",
      );
    }
    return null;
  }

  private hearArp(iface: Iface, a: Arp) {
    if (!iface.ip) return;
    const forMe = a.tpa === iface.ip;
    // only listen to neighbours that are really on this network
    if (a.spa && sameNet(a.spa, iface.ip, iface.bits) && (forMe || this.arp.has(a.spa))) this.learnArp(iface, a);
    if (forMe && a.op === 1) {
      if (a.spa && !sameNet(a.spa, iface.ip, iface.bits)) {
        this.world.died(
          this,
          null,
          `ignored a question from ${showIp(a.spa)}, that's not on my network (${showNet(iface.ip, iface.bits)})`,
          "Two neighbours, two different networks. One of the addresses or masks is off.",
        );
        return;
      }
      const tell: Arp = { is: "arp", op: 2, sha: iface.port.mac, spa: iface.ip, tha: a.sha, tpa: a.spa };
      this.world.send(iface.port, this.wrap(iface, a.sha, tell, this.world.newTrace()));
    }
  }

  private learnArp(iface: Iface, a: Arp) {
    this.arp.set(a.spa, { mac: a.sha, iface, at: this.world.now });
    const w = this.waiting.get(a.spa);
    if (!w) return;
    this.waiting.delete(a.spa);
    w.timer.fn = null;
    for (const x of w.packets) this.world.send(w.iface.port, this.wrap(w.iface, a.sha, x.p, x.trace));
  }

  protected hearIp(iface: Iface, p: Ipv4, frame: Frame) {
    const { ip, bits } = iface;
    const everyone = p.dst === ALL_ONES || (ip !== 0 && bits < 31 && p.dst === broadcastOf(ip, bits));
    if (this.mine(p.dst) || everyone || isMulticast(p.dst)) this.local(iface, p, frame);
    else this.notMine(iface, p, frame);
  }

  protected notMine(_iface: Iface, p: Ipv4, frame: Frame) {
    if (frame.dst === EVERYONE) return;
    this.world.died(this, frame, `got a packet for ${showIp(p.dst)}, that's not me`, "Only routers pass packets on.");
  }

  protected local(iface: Iface, p: Ipv4, frame: Frame) {
    const b = p.body;
    if (b.is === "icmp") this.hearIcmp(p, b, frame.trace);
    else if (b.is === "tcp") this.tcp.hear(p, b, frame);
    else {
      const app = this.udp.get(b.dport);
      if (app) app({ p, udp: b, iface, frame });
      else if (this.mine(p.dst) && b.body.is !== "rip") {
        this.world.died(this, frame, `nothing is listening on UDP port ${b.dport} here`);
        this.complain(p, 3, UNREACHABLE.port, frame.trace);
      }
    }
  }

  // ---- icmp ----

  private hearIcmp(p: Ipv4, m: Icmp, trace: number) {
    if (!("about" in m)) {
      if (m.type === 0) this.pings.get(m.id)?.(p, m, this.world.now);
      else this.sendIp(p.src, { ...m, type: 0 }, { src: this.mine(p.dst) ? p.dst : undefined, trace });
      return;
    }
    // somebody on the way had a problem with something we sent
    const old = m.about.body;
    if (old.is === "icmp" && !("about" in old)) this.pings.get(old.id)?.(p, m, this.world.now);
    else if (old.is === "udp") this.udpErrors.get(old.sport)?.(p.src);
    else if (old.is === "tcp") this.tcp.unreachable(m.about.dst, old.sport, old.dport);
  }

  /** send an icmp error back to whoever sent this. never about another error, or they'd argue forever */
  protected complain(about: Ipv4, type: 3 | 11, code: number, trace?: number, own = false) {
    if (about.body.is === "icmp" && "about" in about.body) return;
    if (!about.src || isMulticast(about.dst) || about.dst === ALL_ONES) return;
    const body: IcmpError = { is: "icmp", type, code, about };
    if (own) {
      const from = about.src;
      this.world.in(0, () => this.hearIcmp({ is: "ip", src: from, dst: from, ttl: 64, id: 0, body }, body, 0));
      return;
    }
    this.sendIp(about.src, body, { trace });
  }

  ping(dst: Ip, id: number, seq: number, ttl = 64): boolean {
    const m: Echo = { is: "icmp", type: 8, code: 0, id, seq };
    return this.sendIp(dst, m, { ttl });
  }

  /** the address or cable changed, old knowledge is worthless now */
  forget() {
    this.arp.clear();
    for (const w of this.waiting.values()) w.timer.fn = null;
    this.waiting.clear();
  }

  wired(port: Port) {
    if (port.live) return;
    for (const [a, e] of this.arp) if (e.iface.port === port) this.arp.delete(a);
  }

  /** "why cant i reach this?" from the point of view of this one device */
  whyNoRoute(dst: Ip): string {
    const up = this.ifaces.filter((i) => i.ip && this.isUp(i));
    if (!this.ifaces.some((i) => i.ip)) return "has no IP address yet";
    if (!up.length) return "isn't connected to anything";
    return `has no route to ${showIp(dst)}`;
  }
}
