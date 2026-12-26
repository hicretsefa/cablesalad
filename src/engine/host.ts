import { type Ip, sameNet, showIp, showNet } from "./addr.ts";
import { DhcpClient, DhcpServer, type Pool } from "./dhcp.ts";
import { type Iface, IpNode, type Route } from "./ipnode.ts";
import { toBytes, toText } from "./packet.ts";
import type { Port, World } from "./world.ts";

/** pcs and servers. a server is only a pc that never goes home */
export class Host extends IpNode {
  readonly eth: Iface;
  gateway: Ip = 0;
  dns: Ip = 0;
  dhcp = false;
  leasedFrom: Ip = 0;
  madeUp = false; // 169.254.x.x, "i gave up and invented one"
  readonly client = new DhcpClient(this);

  // services
  page: string | null = null;
  dnsOn = false;
  readonly records = new Map<string, Ip>();
  pool: Pool | null = null;
  readonly dhcpd = new DhcpServer(this, () => (this.pool ? [this.pool] : []));
  hits = 0;

  constructor(world: World, id: string, kind: "pc" | "server") {
    super(world, id, kind, ["eth0"]);
    this.eth = { name: "eth0", port: this.ports[0], tag: null, ip: 0, bits: 24, shut: false };
  }

  get ifaces(): Iface[] {
    return [this.eth];
  }

  protected moreRoutes(): Route[] {
    if (!this.gateway || !this.eth.ip || !this.isUp(this.eth)) return [];
    if (!sameNet(this.gateway, this.eth.ip, this.eth.bits)) return [];
    return [{ net: 0, bits: 0, via: this.gateway, iface: this.eth, from: "gateway", cost: 0 }];
  }

  setIp(ip: Ip, bits: number, gateway: Ip) {
    this.client.stop();
    this.dhcp = this.madeUp = false;
    this.leasedFrom = 0;
    this.apply(ip, bits, gateway);
  }

  private apply(ip: Ip, bits: number, gateway: Ip) {
    this.eth.ip = ip;
    this.eth.bits = bits;
    this.gateway = gateway;
    this.forget();
  }

  askDhcp(done?: (ok: boolean) => void) {
    this.dhcp = true;
    this.madeUp = false;
    this.leasedFrom = 0;
    this.dns = 0;
    this.apply(0, 24, 0);
    if (this.ports[0].live) this.client.start(done);
    else done?.(false);
  }

  lease(ip: Ip, bits: number, gateway: Ip, dns: Ip, from: Ip) {
    this.madeUp = false;
    this.leasedFrom = from;
    this.dns = dns;
    this.apply(ip, bits, gateway);
  }

  makeUpAddress() {
    this.madeUp = true;
    this.apply(((169 << 24) | (254 << 16) | ((1 + this.world.int(254)) << 8) | (1 + this.world.int(254))) >>> 0, 16, 0);
  }

  wired(port: Port) {
    super.wired(port);
    if (this.dhcp && port.live && !this.client.busy && !this.leasedFrom) this.askDhcp();
  }

  // ---- services ----

  serveWeb(page: string | null) {
    this.page = page;
    if (page === null) {
      this.tcp.listening.delete(80);
      return;
    }
    this.tcp.listening.set(80, (c) => {
      let got = "";
      c.on = {
        data: (chunk) => {
          got += toText(chunk);
          if (!got.includes("\r\n\r\n")) return;
          this.hits++;
          const path = /^GET (\S+)/.exec(got)?.[1] ?? "/";
          const ok = path === "/" || path === "/index.html";
          const html = ok ? `<h1>${this.page}</h1>` : "<h1>404</h1>";
          const body = toBytes(html);
          const head = `HTTP/1.1 ${ok ? "200 OK" : "404 Not Found"}\r\nServer: ${this.name}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n`;
          c.write(toBytes(head + html), true);
        },
      };
    });
  }

  serveDns(on: boolean) {
    this.dnsOn = on;
    if (!on) {
      this.udp.delete(53);
      return;
    }
    this.udp.set(53, ({ p, udp }) => {
      const q = udp.body;
      if (q.is !== "dns" || q.reply) return;
      const answer = this.records.get(q.name.toLowerCase()) ?? null;
      this.sendUdp(p.src, 53, udp.sport, { ...q, reply: true, answer }, p.dst);
    });
  }

  serveDhcp(pool: Pool | null) {
    this.pool = pool;
    this.dhcpd.leases.clear();
    if (pool) this.udp.set(67, (m) => this.dhcpd.hear(m));
    else this.udp.delete(67);
  }

  whyNoRoute(dst: Ip): string {
    if (!this.eth.ip) return "has no IP address yet";
    if (!this.ports[0].link) return "isn't plugged into anything";
    if (!this.isUp(this.eth)) return "has a cable, but the port on the other end is shut down";
    const { ip, bits } = this.eth;
    if (!this.gateway) return `has no gateway, so it can only talk to ${showNet(ip, bits)}`;
    if (!sameNet(this.gateway, ip, bits)) {
      return `can't reach its own gateway, ${showIp(this.gateway)} is not in ${showNet(ip, bits)}`;
    }
    return super.whyNoRoute(dst);
  }
}
