import { type Ip, type Mac, showIp } from "./addr.ts";

export type Arp = { is: "arp"; op: 1 | 2; sha: Mac; spa: Ip; tha: Mac; tpa: Ip };

export type BridgeId = { prio: number; mac: Mac };
export type Bpdu =
  | { is: "stp"; type: "config"; root: BridgeId; cost: number; bridge: BridgeId; port: number; tc: boolean }
  | { is: "stp"; type: "tcn" };

export type Echo = { is: "icmp"; type: 8 | 0; code: 0; id: number; seq: number };
export type IcmpError = { is: "icmp"; type: 3 | 11; code: number; about: Ipv4 };
export type Icmp = Echo | IcmpError;

export type Dns = { is: "dns"; id: number; reply: boolean; name: string; answer: Ip | null };

export type DhcpType = "discover" | "offer" | "request" | "decline" | "ack" | "nak" | "release";
export type Dhcp = {
  is: "dhcp";
  type: DhcpType;
  xid: number;
  mac: Mac;
  yours: Ip;
  relay: Ip;
  want?: Ip;
  server?: Ip;
  bits?: number;
  router?: Ip;
  dns?: Ip;
  lease?: number;
};

export type RipRoute = { net: Ip; bits: number; cost: number };
export type Rip = { is: "rip"; ask: boolean; routes: RipRoute[] };

export type Udp = { is: "udp"; sport: number; dport: number; body: Dns | Dhcp | Rip };

export type Tcp = {
  is: "tcp";
  sport: number;
  dport: number;
  seq: number;
  ack: number;
  syn: boolean;
  fin: boolean;
  rst: boolean;
  psh: boolean;
  acks: boolean; // the ACK flag. "ack" was taken
  data: Uint8Array;
};

export type Ipv4 = { is: "ip"; src: Ip; dst: Ip; ttl: number; id: number; body: Icmp | Udp | Tcp };

/** trace stays the same while a packet hops through routers, so you can follow it around */
export type Frame = { trace: number; src: Mac; dst: Mac; vlan?: number; body: Arp | Ipv4 | Bpdu };

export const UNREACHABLE = { net: 0, host: 1, port: 3, filtered: 13 } as const;

const utf8 = new TextDecoder();
const enc = new TextEncoder();
export const toBytes = (s: string) => enc.encode(s);
export const toText = (b: Uint8Array) => utf8.decode(b);

/** background noise: switches and routers talking to each other */
export const isChatter = (f: Frame) =>
  f.body.is === "stp" || (f.body.is === "ip" && f.body.body.is === "udp" && f.body.body.body.is === "rip");

export type Flavour = "arp" | "icmp" | "error" | "tcp" | "http" | "dns" | "dhcp" | "rip" | "stp";

/** the 2 or 3 words that go on the little envelope, plus a longer version for the list */
export function describe(f: Frame): { flavour: Flavour; tag: string; says: string } {
  const b = f.body;
  if (b.is === "arp") {
    return b.op === 1
      ? { flavour: "arp", tag: "who has?", says: `who has ${showIp(b.tpa)}? tell ${showIp(b.spa)}` }
      : { flavour: "arp", tag: "that's me", says: `${showIp(b.spa)} is at ${b.sha}` };
  }
  if (b.is === "stp") {
    return b.type === "tcn"
      ? { flavour: "stp", tag: "change!", says: "topology change, forget what you learned" }
      : { flavour: "stp", tag: "bpdu", says: `root is ${b.root.prio}/${b.root.mac.slice(-5)}, i'm ${b.cost} away` };
  }
  return describeIp(b);
}

function describeIp(p: Ipv4): { flavour: Flavour; tag: string; says: string } {
  const b = p.body;
  if (b.is === "icmp") {
    if (b.type === 8) return { flavour: "icmp", tag: "ping", says: `echo request ${b.seq}` };
    if (b.type === 0) return { flavour: "icmp", tag: "pong", says: `echo reply ${b.seq}` };
    if (b.type === 11) return { flavour: "error", tag: "ttl died", says: "time exceeded, ttl hit 0 on the way" };
    const what: Record<number, string> = { 0: "network", 1: "host", 3: "port", 13: "blocked by a filter, so" };
    return { flavour: "error", tag: "no way", says: `${what[b.code] ?? "destination"} unreachable` };
  }
  if (b.is === "tcp") {
    const ports = `${b.sport} > ${b.dport}`;
    if (b.rst) return { flavour: "error", tag: "rst", says: `${ports} reset, go away` };
    if (b.syn)
      return { flavour: "tcp", tag: b.acks ? "syn ack" : "syn", says: `${ports} ${b.acks ? "SYN, ACK" : "SYN"}` };
    if (b.data.length) {
      const line = toText(b.data.subarray(0, 60)).split("\r\n")[0];
      const http = /^(GET|HTTP)/.test(line);
      const short = line.startsWith("GET") ? "get" : line.replace(/^HTTP\/1\.1 (\d+).*/, "$1");
      return { flavour: "http", tag: http ? short : "data", says: http ? line : `${ports} ${b.data.length} bytes` };
    }
    return { flavour: "tcp", tag: b.fin ? "fin" : "ack", says: `${ports} ${b.fin ? "FIN, ACK" : "ACK"} ` };
  }
  const u = b.body;
  if (u.is === "rip") {
    return { flavour: "rip", tag: "rip", says: u.ask ? "send me your routes" : `i know ${u.routes.length} networks` };
  }
  if (u.is === "dhcp") {
    const says: Record<DhcpType, string> = {
      discover: "any dhcp server here?",
      offer: `you can have ${showIp(u.yours)}`,
      request: `ok i'll take ${showIp(u.want ?? 0)}`,
      ack: `${showIp(u.yours)} is yours`,
      nak: "nope, start over",
      decline: "someone already uses that",
      release: "done with my address",
    };
    return { flavour: "dhcp", tag: u.type, says: says[u.type] };
  }
  if (!u.reply) return { flavour: "dns", tag: "dns?", says: `what's the ip of ${u.name}?` };
  return u.answer === null
    ? { flavour: "dns", tag: "no idea", says: `${u.name} doesn't exist` }
    : { flavour: "dns", tag: "dns", says: `${u.name} is ${showIp(u.answer)}` };
}
