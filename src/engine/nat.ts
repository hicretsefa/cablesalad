import type { Ip } from "./addr.ts";
import type { Ipv4 } from "./packet.ts";

type Proto = "tcp" | "udp" | "icmp";
export type Entry = {
  proto: Proto;
  inIp: Ip;
  inPort: number;
  outIp: Ip;
  outPort: number;
  fixed: boolean;
  used: number;
};
export type Forward = { proto: "tcp" | "udp"; inIp: Ip; inPort: number; iface: string; outPort: number };

/** many private addresses behind one public one. ping has no ports, so its id gets used as one */
export class Nat {
  readonly table: Entry[] = [];

  out(p: Ipv4, outIp: Ip, now: number): Ipv4 {
    const own = side(p, "src");
    if (!own) return p;
    let e = this.table.find(
      (x) => x.proto === own.proto && x.inIp === p.src && x.inPort === own.port && x.outIp === outIp,
    );
    if (!e) {
      e = { proto: own.proto, inIp: p.src, inPort: own.port, outIp, outPort: 0, fixed: false, used: now };
      e.outPort = this.freePort(own.proto, own.port);
      this.table.push(e);
    }
    e.used = now;
    return swap(p, "src", e.outIp, e.outPort);
  }

  /** null = nobody inside asked for this */
  back(p: Ipv4, now: number): Ipv4 | null {
    const b = p.body;
    if (b.is === "icmp" && "about" in b) {
      // an error about one of our packets: fix the outside and the copy inside of it
      const inner = side(b.about, "src");
      const e = inner && this.find(inner.proto, b.about.src, inner.port);
      return e ? { ...p, dst: e.inIp, body: { ...b, about: swap(b.about, "src", e.inIp, e.inPort) } } : null;
    }
    const to = side(p, "dst");
    const e = to && this.find(to.proto, p.dst, to.port);
    if (!e) return null;
    e.used = now;
    return swap(p, "dst", e.inIp, e.inPort);
  }

  private find(proto: Proto, outIp: Ip, outPort: number) {
    return this.table.find((x) => x.proto === proto && x.outIp === outIp && x.outPort === outPort);
  }

  private freePort(proto: Proto, want: number): number {
    const taken = new Set(this.table.filter((e) => e.proto === proto).map((e) => e.outPort));
    let port = want;
    while (taken.has(port)) port = port >= 65535 ? 1024 : port + 1;
    return port;
  }
}

function side(p: Ipv4, which: "src" | "dst"): { proto: Proto; port: number } | null {
  const b = p.body;
  if (b.is === "icmp") return "about" in b ? null : { proto: "icmp", port: b.id };
  return { proto: b.is, port: which === "src" ? b.sport : b.dport };
}

function swap(p: Ipv4, which: "src" | "dst", a: Ip, port: number): Ipv4 {
  const b = p.body;
  const body =
    b.is === "icmp" ? ("about" in b ? b : { ...b, id: port }) : { ...b, [which === "src" ? "sport" : "dport"]: port };
  return { ...p, [which]: a, body } as Ipv4;
}
