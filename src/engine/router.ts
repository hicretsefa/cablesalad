import { isStandard, matches, type Rule, showRule } from "./acl.ts";
import { ALL_ONES, EVERYONE, type Ip, type Mac, sameNet, showIp } from "./addr.ts";
import { DhcpServer, type Pool } from "./dhcp.ts";
import { type Iface, IpNode, type Route, type UdpMsg } from "./ipnode.ts";
import { type Forward, Nat } from "./nat.ts";
import { type Frame, type Ipv4, UNREACHABLE } from "./packet.ts";
import { RIP_MAC, Rip } from "./rip.ts";
import type { Port, World } from "./world.ts";

export type RouterIface = Iface & {
  sub: boolean;
  vlan?: number; // only for a native subinterface, the others have it in tag
  native?: boolean;
  text?: string;
  aclIn?: number;
  aclOut?: number;
  nat?: "inside" | "outside";
  helper?: Ip;
};
export type StaticRoute = { net: Ip; bits: number; via: Ip };

const isPrivate = (a: Ip) => a >>> 24 === 10 || a >>> 20 === 0xac1 || a >>> 16 === 0xc0a8;

export class Router extends IpNode {
  readonly phys: RouterIface[];
  subs: RouterIface[] = [];
  statics: StaticRoute[] = [];
  readonly acls = new Map<number, Rule[]>();
  readonly nat = new Nat();
  natRule: { acl: number; iface: string } | null = null;
  forwards: Forward[] = [];
  readonly rip = new Rip(this);
  readonly pools = new Map<string, Pool>();
  excluded: [Ip, Ip][] = [];
  readonly dhcpd = new DhcpServer(
    this,
    () => [...this.pools.values()].filter((p) => p.net !== 0),
    () => this.excluded,
  );

  constructor(world: World, id: string) {
    super(world, id, "router", ["g0/0", "g0/1", "g0/2", "g0/3"]);
    this.phys = this.ports.map((port) => ({
      name: port.name,
      port,
      tag: null,
      ip: 0,
      bits: 24,
      sub: false,
      get shut() {
        return port.shut;
      },
      set shut(v: boolean) {
        world.setShut(port, v);
      },
    }));
    for (const p of this.ports) p.shut = true; // router ports are off until you say no shutdown. everyone forgets this once
    this.udp.set(67, (m) => this.hearDhcp(m));
  }

  get ifaces(): RouterIface[] {
    return this.subs.length ? [...this.phys, ...this.subs] : this.phys;
  }

  iface(name: string): RouterIface | undefined {
    return this.ifaces.find((i) => i.name === name);
  }

  protected wantsGroup(mac: Mac): boolean {
    return this.rip.on && mac === RIP_MAC;
  }

  protected ifaceFor(port: Port, frame: Frame): Iface | null {
    const i =
      this.ifaces.find(
        (x) => x.port === port && x.sub && (x.native ? frame.vlan === undefined : x.tag === frame.vlan),
      ) ?? (frame.vlan === undefined ? this.phys[port.n] : undefined);
    if (i) return i.shut ? null : i;
    const chat = frame.body.is === "ip" && frame.body.body.is === "udp" && frame.body.body.body.is === "rip";
    if (!chat) {
      this.world.died(
        this,
        frame,
        `${port.name} got a frame tagged VLAN ${frame.vlan}, but there is no subinterface for it`,
        `interface ${port.name}.${frame.vlan}, then encapsulation dot1q ${frame.vlan}`,
      );
    }
    return null;
  }

  addSub(port: Port, n: number): RouterIface {
    const name = `${port.name}.${n}`;
    const old = this.subs.find((s) => s.name === name);
    if (old) return old;
    const s: RouterIface = { name, port, tag: -1, ip: 0, bits: 24, shut: false, sub: true };
    this.subs = [...this.subs, s].sort((a, b) => (a.name < b.name ? -1 : 1));
    return s;
  }

  protected moreRoutes(): Route[] {
    const out: Route[] = this.rip.on ? this.rip.routes() : [];
    for (const s of this.statics) {
      const iface = this.ifaceTo(s.via);
      if (iface) out.push({ ...s, iface, from: "static", cost: 0 });
    }
    return out;
  }

  wired(port: Port) {
    super.wired(port);
    if (!this.rip) return; // the constructor isnt done yet
    if (port.live) {
      this.rip.hello();
      this.rip.poke();
    } else this.rip.linkDown(port);
  }

  // ---- passing packets on ----

  protected hearIp(iface: Iface, p: Ipv4, frame: Frame) {
    const i = iface as RouterIface;
    if (!this.passes(i.aclIn, p, frame, `on the way in at ${i.name}`)) return;
    if (i.nat === "outside") {
      const q = this.nat.back(p, this.world.now);
      if (q) {
        this.forward(i, q, frame);
        return;
      }
    }
    super.hearIp(iface, p, frame);
  }

  protected notMine(iface: Iface, p: Ipv4, frame: Frame) {
    if (frame.dst !== EVERYONE) this.forward(iface as RouterIface, p, frame);
  }

  private forward(from: RouterIface, p: Ipv4, frame: Frame) {
    if (p.ttl <= 1) {
      this.world.died(
        this,
        frame,
        "TTL ran out here",
        "Normal for traceroute. Otherwise the packet was going in circles.",
      );
      this.complain(p, 11, 0, frame.trace);
      return;
    }
    const r = this.lookup(p.dst);
    if (!r) {
      const tip = isPrivate(p.dst)
        ? `${showIp(p.dst)} is a private address. If this came back from the internet, it needed NAT before it left home.`
        : "Add a route, or a default route for everything you don't know.";
      this.world.died(this, frame, `no route to ${showIp(p.dst)}`, tip);
      this.complain(p, 3, UNREACHABLE.net, frame.trace);
      return;
    }
    const out = r.iface as RouterIface;
    let q: Ipv4 = { ...p, ttl: p.ttl - 1 };
    if (from.nat === "inside" && out.nat === "outside") q = this.translate(q);
    if (!this.passes(out.aclOut, q, frame, `on the way out at ${out.name}`)) return;
    this.hop(out, r.via ?? q.dst, q, frame.trace, false);
  }

  private translate(p: Ipv4): Ipv4 {
    const fixed = this.nat.table.find(
      (e) => e.fixed && e.inIp === p.src && "sport" in p.body && e.inPort === p.body.sport,
    );
    if (fixed) return this.nat.out(p, fixed.outIp, this.world.now);
    if (!this.natRule) return p;
    const rules = this.acls.get(this.natRule.acl);
    const outIp = this.iface(this.natRule.iface)?.ip;
    if (!rules || !outIp || !rules.find((r) => matches(r, p))?.permit) return p;
    return this.nat.out(p, outIp, this.world.now);
  }

  /** port forwards live in the same table as everything else, they just never go away */
  refreshForwards() {
    for (let i = this.nat.table.length - 1; i >= 0; i--) if (this.nat.table[i].fixed) this.nat.table.splice(i, 1);
    for (const f of this.forwards) {
      const outIp = this.iface(f.iface)?.ip;
      if (!outIp) continue;
      this.nat.table.push({
        proto: f.proto,
        inIp: f.inIp,
        inPort: f.inPort,
        outIp,
        outPort: f.outPort,
        fixed: true,
        used: 0,
      });
    }
  }

  private passes(n: number | undefined, p: Ipv4, frame: Frame, where: string): boolean {
    const rules = n === undefined ? undefined : this.acls.get(n);
    if (n === undefined || !rules?.length) return true; // a list that doesnt exist blocks nothing
    const i = rules.findIndex((r) => matches(r, p));
    if (i >= 0) rules[i].hits++;
    if (i >= 0 && rules[i].permit) return true;
    const why =
      i >= 0
        ? `access list ${n} blocked it ${where}, rule ${i + 1}: ${showRule(rules[i], isStandard(n))}`
        : `access list ${n} blocked it ${where}. No rule matched, and every list ends with an invisible "deny everything"`;
    this.world.died(
      this,
      frame,
      why,
      i >= 0 ? "Rules are read from top to bottom and the first match wins." : undefined,
    );
    this.complain(p, 3, UNREACHABLE.filtered, frame.trace);
    return false;
  }

  // ---- dhcp: answer it, or pass it to someone who can ----

  private hearDhcp(m: UdpMsg) {
    const d = m.udp.body;
    if (d.is !== "dhcp") return;
    if (d.type === "offer" || d.type === "ack" || d.type === "nak") {
      const out = this.ifaces.find((i) => i.ip !== 0 && i.ip === d.relay);
      if (out) this.shout(out, ALL_ONES, EVERYONE, { is: "udp", sport: 67, dport: 68, body: d });
      return;
    }
    const { helper, ip } = m.iface as RouterIface;
    if (this.dhcpd.poolFor(d.relay || ip)) this.dhcpd.hear(m);
    else if (helper && !d.relay && ip) this.sendUdp(helper, 67, 67, { ...d, relay: ip }, ip);
    else if (this.pools.size && !d.relay) this.dhcpd.hear(m); // it will explain what's wrong
  }

  /** two interfaces in the same network confuse everyone, so ios refuses it too */
  overlaps(iface: RouterIface, ip: Ip, bits: number): RouterIface | undefined {
    return this.ifaces.find((i) => i !== iface && i.ip && (sameNet(i.ip, ip, i.bits) || sameNet(i.ip, ip, bits)));
  }
}
