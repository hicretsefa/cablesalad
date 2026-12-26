import { ALL_ONES, broadcastOf, EVERYONE, type Ip, type Mac, netOf, sameNet, showIp, showNet } from "./addr.ts";
import type { Host } from "./host.ts";
import type { IpNode, UdpMsg } from "./ipnode.ts";
import type { Dhcp } from "./packet.ts";

export type Pool = { name: string; net: Ip; bits: number; from?: Ip; to?: Ip; router: Ip; dns: Ip };

const LEASE = 86_400;

export class DhcpServer {
  readonly leases = new Map<Mac, { ip: Ip; pool: string }>();

  constructor(
    private readonly node: IpNode,
    readonly pools: () => Pool[],
    private readonly excluded: () => [Ip, Ip][] = () => [],
  ) {}

  poolFor(a: Ip): Pool | null {
    return this.pools().find((p) => a !== 0 && sameNet(a, p.net, p.bits)) ?? null;
  }

  hear({ udp, iface, frame }: UdpMsg) {
    const d = udp.body;
    if (d.is !== "dhcp") return;
    const where = d.relay || iface.ip;
    const pool = this.poolFor(where);
    if (!pool) {
      if (d.type !== "discover") return;
      const nets = this.pools()
        .map((p) => showNet(p.net, p.bits))
        .join(", ");
      this.node.world.died(
        this.node,
        frame,
        `someone near ${showIp(where)} wants an address, but my pool is for ${nets}`,
      );
      return;
    }
    if (d.type === "release") {
      this.leases.delete(d.mac);
      return;
    }
    const mine = this.leases.get(d.mac);
    if (d.type === "discover") {
      const free = mine?.pool === pool.name ? mine.ip : this.free(pool);
      if (!free) {
        this.node.world.died(this.node, frame, `the DHCP pool ${pool.name} is empty, no address left to give`);
        return;
      }
      this.leases.set(d.mac, { ip: free, pool: pool.name });
      this.answer(d, iface.name, pool, "offer", free);
    } else if (d.type === "request" && d.server === this.idFor(iface.name)) {
      const ok = mine && mine.ip === d.want && mine.pool === pool.name;
      this.answer(d, iface.name, pool, ok ? "ack" : "nak", ok ? mine.ip : 0);
    }
  }

  private idFor(iface: string): Ip {
    return this.node.ifaces.find((i) => i.name === iface)?.ip ?? 0;
  }

  private free(p: Pool): Ip | null {
    const taken = new Set([...this.leases.values()].map((l) => l.ip));
    const last = p.to ?? broadcastOf(p.net, p.bits) - 1;
    for (let a = p.from ?? netOf(p.net, p.bits) + 1; a <= last; a++) {
      if (a === p.router || taken.has(a) || this.node.mine(a)) continue;
      if (this.excluded().some(([from, to]) => a >= from && a <= to)) continue;
      return a;
    }
    return null;
  }

  private answer(d: Dhcp, ifaceName: string, pool: Pool, type: "offer" | "ack" | "nak", yours: Ip) {
    const iface = this.node.ifaces.find((i) => i.name === ifaceName);
    if (!iface) return;
    const body: Dhcp = { is: "dhcp", type, xid: d.xid, mac: d.mac, yours, relay: d.relay, server: iface.ip };
    if (type !== "nak") Object.assign(body, { bits: pool.bits, router: pool.router, dns: pool.dns, lease: LEASE });
    if (d.relay) this.node.sendUdp(d.relay, 67, 67, body);
    else this.node.shout(iface, ALL_ONES, EVERYONE, { is: "udp", sport: 67, dport: 68, body });
  }
}

const WAIT = 2000;
const TRIES = 3;

export class DhcpClient {
  busy = false;
  private xid = 0;
  private round = 0;

  constructor(private readonly host: Host) {}

  /** discover, offer, request, ack. calls back with true once we have an address */
  start(done?: (ok: boolean) => void) {
    const { host } = this;
    const { world } = host;
    const round = ++this.round;
    this.xid = world.int(2 ** 32 - 1) + 1;
    this.busy = true;
    let tries = 0;
    let taken: Dhcp | null = null;

    const finish = (ok: boolean) => {
      this.busy = false;
      this.round++;
      host.udp.delete(68);
      done?.(ok);
    };
    const say = (more: Partial<Dhcp> & { type: Dhcp["type"] }) => {
      const body: Dhcp = { is: "dhcp", xid: this.xid, mac: host.ports[0].mac, yours: 0, relay: 0, ...more };
      host.shout(host.eth, ALL_ONES, EVERYONE, { is: "udp", sport: 68, dport: 67, body }, 0);
    };
    const next = () => {
      if (round !== this.round || host.gone) return;
      if (tries++ === TRIES || !host.ports[0].live) {
        if (host.ports[0].live) {
          world.died(
            host,
            null,
            `asked for an address ${TRIES} times, no DHCP server answered`,
            "DHCP is a broadcast and routers don't pass those on. If the server is behind a router, that router needs ip helper-address.",
          );
        }
        host.makeUpAddress();
        finish(false);
        return;
      }
      taken = null;
      say({ type: "discover" });
      world.in(WAIT, next);
    };

    host.udp.set(68, ({ udp }) => {
      const d = udp.body;
      if (d.is !== "dhcp" || d.xid !== this.xid || d.mac !== host.ports[0].mac || round !== this.round) return;
      if (d.type === "offer" && !taken) {
        taken = d;
        say({ type: "request", want: d.yours, server: d.server });
      } else if (d.type === "ack" && taken) {
        host.lease(d.yours, d.bits ?? 24, d.router ?? 0, d.dns ?? 0, d.server ?? 0);
        finish(true);
      }
    });
    next();
  }

  stop() {
    this.round++;
    this.busy = false;
    this.host.udp.delete(68);
  }
}
