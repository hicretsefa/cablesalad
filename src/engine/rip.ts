import { classBits, type Ip, netOf, sameNet } from "./addr.ts";
import type { Iface, Route, UdpMsg } from "./ipnode.ts";
import type { RipRoute } from "./packet.ts";
import type { Router } from "./router.ts";
import type { Port } from "./world.ts";

export const RIP_GROUP: Ip = 0xe0000009; // 224.0.0.9
export const RIP_MAC = "01:00:5e:00:00:09";
const EVERY = 10_000; // 30 s in real life
const DEAD = 35_000;
const FORGET = 20_000;
const GONE = 16;

type Known = { net: Ip; bits: number; via: Ip; iface: Iface; cost: number; at: number };

/** rip v2. routers tell their neighbours what they know, every router adds 1 */
export class Rip {
  on = false;
  readonly networks = new Set<Ip>();
  readonly table = new Map<string, Known>();
  private poked = false;

  constructor(private readonly r: Router) {}

  turn(on: boolean) {
    if (this.on === on) return;
    this.on = on;
    if (on) {
      this.r.udp.set(520, (m) => this.hear(m));
      this.tick();
      this.hello();
      return;
    }
    this.r.udp.delete(520);
    this.table.clear();
    this.networks.clear();
  }

  addNetwork(a: Ip) {
    this.networks.add(netOf(a, classBits(a)));
    this.hello();
    this.poke();
  }

  uses(i: Iface): boolean {
    return this.on && i.ip !== 0 && [...this.networks].some((n) => sameNet(i.ip, n, classBits(n)));
  }

  routes(): Route[] {
    return [...this.table.values()]
      .filter((k) => k.cost < GONE && this.r.isUp(k.iface))
      .map((k) => ({ net: k.net, bits: k.bits, via: k.via, iface: k.iface, from: "rip", cost: k.cost }));
  }

  private tick() {
    this.r.world.in(EVERY * (0.9 + this.r.world.random() * 0.2), () => {
      if (!this.on || this.r.gone) return;
      const { now } = this.r.world;
      for (const [key, k] of this.table) {
        if (k.cost < GONE && now - k.at > DEAD) this.kill(k);
        else if (k.cost >= GONE && now - k.at > FORGET) this.table.delete(key);
      }
      this.tellAll();
      this.tick();
    });
  }

  private kill(k: Known) {
    k.cost = GONE;
    k.at = this.r.world.now;
    this.poke();
  }

  linkDown(port: Port) {
    for (const k of this.table.values()) if (k.iface.port === port && k.cost < GONE) this.kill(k);
    this.poke();
  }

  /** ask the neighbours right away instead of waiting for the next round */
  hello() {
    if (!this.on) return;
    for (const i of this.r.ifaces) {
      if (this.uses(i) && this.r.isUp(i)) this.shout(i, { is: "rip", ask: true, routes: [] });
    }
  }

  poke() {
    if (this.poked || !this.on) return;
    this.poked = true;
    this.r.world.in(50 + this.r.world.random() * 100, () => {
      this.poked = false;
      if (this.on && !this.r.gone) this.tellAll();
    });
  }

  private tellAll() {
    for (const i of this.r.ifaces) if (this.uses(i) && this.r.isUp(i)) this.tell(i);
  }

  private tell(i: Iface) {
    const routes: RipRoute[] = [];
    for (const c of this.r.ifaces) {
      if (c !== i && this.uses(c) && this.r.isUp(c)) routes.push({ net: netOf(c.ip, c.bits), bits: c.bits, cost: 1 });
    }
    // dont tell someone about a route you got from them (or say its gone), thats how loops happen
    for (const k of this.table.values()) {
      routes.push({ net: k.net, bits: k.bits, cost: k.iface === i ? GONE : k.cost });
    }
    if (routes.length) this.shout(i, { is: "rip", ask: false, routes: routes.slice(0, 25) });
  }

  private shout(i: Iface, body: { is: "rip"; ask: boolean; routes: RipRoute[] }) {
    this.r.shout(i, RIP_GROUP, RIP_MAC, { is: "udp", sport: 520, dport: 520, body }, i.ip, 1);
  }

  private hear({ p, udp, iface }: UdpMsg) {
    const b = udp.body;
    if (b.is !== "rip" || !this.uses(iface) || !sameNet(p.src, iface.ip, iface.bits)) return;
    if (b.ask) {
      this.tell(iface);
      return;
    }
    const { now } = this.r.world;
    let news = false;
    for (const x of b.routes) {
      const cost = Math.min(x.cost + 1, GONE);
      const key = `${x.net}/${x.bits}`;
      if (this.r.ifaces.some((i) => i.ip && this.r.isUp(i) && i.bits === x.bits && sameNet(i.ip, x.net, x.bits)))
        continue;
      const old = this.table.get(key);
      if (old && old.via === p.src && old.iface === iface) {
        if (cost >= GONE && old.cost >= GONE) continue;
        if (cost !== old.cost) news = true;
        old.cost = cost;
        old.at = now;
      } else if (cost < GONE && (!old || cost < old.cost)) {
        this.table.set(key, { net: x.net, bits: x.bits, via: p.src, iface, cost, at: now });
        news = true;
      }
    }
    if (news) this.poke();
  }
}
