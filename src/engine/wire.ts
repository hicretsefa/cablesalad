import { type Ip, type Mac, maskOf, showIp } from "./addr.ts";
import type { Arp, Bpdu, Dhcp, Dns, Frame, Icmp, Ipv4, Rip, Tcp, Udp } from "./packet.ts";
import { toBytes, toText } from "./packet.ts";

// turns a frame into the exact bytes that would be on the cable. every byte is written through field(),
// so the inspector knows which bytes belong to which line without a second parser

export type Field = { name: string; value: string; from: number; to: number };
export type Layer = { name: string; from: number; to: number; fields: Field[] };
export type Wire = { bytes: Uint8Array; layers: Layer[] };

class Writer {
  b: number[] = [];
  layers: Layer[] = [];

  layer(name: string) {
    this.layers.push({ name, from: this.b.length, to: this.b.length, fields: [] });
    return this.layers[this.layers.length - 1];
  }

  field(name: string, value: string | number, bytes: number[] | Uint8Array): Field {
    const from = this.b.length;
    for (const x of bytes) this.b.push(x);
    const f = { name, value: String(value), from, to: this.b.length };
    this.layers[this.layers.length - 1].fields.push(f);
    return f;
  }

  /** lengths and checksums are only known at the end, so they get filled in later */
  patch16(f: Field, n: number, value: string) {
    this.b[f.from] = n >> 8;
    this.b[f.from + 1] = n & 255;
    f.value = value;
  }
}

const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const macBytes = (m: Mac) => m.split(":").map((x) => Number.parseInt(x, 16));
const hex = (n: number, len = 4) => `0x${n.toString(16).padStart(len, "0")}`;

export function checksum(b: ArrayLike<number>, from = 0, to = b.length, start = 0): number {
  let sum = start;
  for (let i = from; i < to; i += 2) sum += (b[i] << 8) | (i + 1 < to ? b[i + 1] : 0);
  while (sum > 0xffff) sum = (sum & 0xffff) + Math.floor(sum / 0x10000);
  return ~sum & 0xffff;
}

export function encode(f: Frame): Wire {
  const w = new Writer();
  w.layer("Ethernet");
  w.field("To", f.dst, macBytes(f.dst));
  w.field("From", f.src, macBytes(f.src));
  if (f.vlan !== undefined) {
    w.field("Tagged", "802.1Q", u16(0x8100));
    w.field("VLAN", f.vlan, u16(f.vlan));
  }
  const b = f.body;
  if (b.is === "stp") bpdu(w, b);
  else {
    w.field("Carries", b.is === "arp" ? "ARP" : "IPv4", u16(b.is === "arp" ? 0x0806 : 0x0800));
    if (b.is === "arp") arp(w, b);
    else ipv4(w, b);
  }
  // the smallest legal frame is 60 bytes, short ones get zeros at the end
  while (w.b.length < 60) w.b.push(0);
  for (let i = 0; i < w.layers.length; i++) w.layers[i].to = w.layers[i + 1]?.from ?? w.b.length;
  return { bytes: Uint8Array.from(w.b), layers: w.layers };
}

function arp(w: Writer, a: Arp) {
  w.layer("ARP");
  w.field("Hardware", "Ethernet", u16(1));
  w.field("Protocol", "IPv4", u16(0x0800));
  w.field("Sizes", "6 and 4 bytes", [6, 4]);
  w.field("Type", a.op === 1 ? "question" : "answer", u16(a.op));
  w.field("Asker's MAC", a.sha, macBytes(a.sha));
  w.field("Asker's IP", showIp(a.spa), u32(a.spa));
  w.field("Target MAC", a.op === 1 ? "that's the question" : a.tha, macBytes(a.tha));
  w.field("Target IP", showIp(a.tpa), u32(a.tpa));
}

function bpdu(w: Writer, b: Bpdu) {
  w.field("Length", b.type === "tcn" ? 7 : 38, u16(b.type === "tcn" ? 7 : 38)); // old style frame: a size, not a type
  w.layer("Spanning tree");
  w.field("LLC", "bridge protocol", [0x42, 0x42, 0x03]);
  w.field("Protocol", "STP", [0, 0, 0]);
  if (b.type === "tcn") {
    w.field("Type", "topology change", [0x80]);
    return;
  }
  const id = (x: { prio: number; mac: Mac }) => [...u16(x.prio), ...macBytes(x.mac)];
  w.field("Type", "config", [0]);
  w.field("Flags", b.tc ? "topology change" : "none", [b.tc ? 1 : 0]);
  w.field("Root", `${b.root.prio} / ${b.root.mac}`, id(b.root));
  w.field("Cost to root", b.cost, u32(b.cost));
  w.field("Sender", `${b.bridge.prio} / ${b.bridge.mac}`, id(b.bridge));
  w.field("Sender's port", b.port, u16(0x8000 | b.port));
  w.field("Age", "0 s", u16(0));
  w.field("Max age", "20 s", u16(20 * 256));
  w.field("Hello", "2 s", u16(2 * 256));
  w.field("Forward delay", "15 s", u16(15 * 256));
}

const PROTO = { icmp: 1, tcp: 6, udp: 17 } as const;

function ipv4(w: Writer, p: Ipv4) {
  const at = w.b.length;
  w.layer("IPv4");
  w.field("Version", "4, 20 byte header", [0x45]);
  w.field("Priority", "normal", [0]);
  const len = w.field("Length", "", u16(0));
  w.field("Packet id", p.id, u16(p.id));
  w.field("Fragments", "don't fragment", u16(0x4000));
  w.field("TTL", `${p.ttl} more router${p.ttl === 1 ? "" : "s"}, then it dies`, [p.ttl]);
  w.field("Carries", p.body.is.toUpperCase(), [PROTO[p.body.is]]);
  const sum = w.field("Checksum", "", u16(0));
  w.field("From", showIp(p.src), u32(p.src));
  w.field("To", showIp(p.dst), u32(p.dst));
  const inner = w.b.length;
  if (p.body.is === "icmp") icmp(w, p.body);
  else if (p.body.is === "udp") udp(w, p.body, p);
  else tcp(w, p.body, p);
  const total = w.b.length - at;
  w.patch16(len, total, `${total} bytes`);
  const c = checksum(w.b, at, inner);
  w.patch16(sum, c, hex(c));
}

function icmp(w: Writer, m: Icmp) {
  const at = w.b.length;
  w.layer("ICMP");
  const types: Record<number, string> = { 0: "echo reply", 8: "echo request", 3: "unreachable", 11: "time exceeded" };
  const codes: Record<number, string> = { 0: "network", 1: "host", 3: "port", 13: "filtered" };
  w.field("Type", types[m.type], [m.type]);
  w.field("Code", m.type === 3 ? codes[m.code] : m.code, [m.code]);
  const sum = w.field("Checksum", "", u16(0));
  if (!("about" in m)) {
    w.field("Id", m.id, u16(m.id));
    w.field("Number", m.seq, u16(m.seq));
    w.field("Filler", "cable salad x32", toBytes("cablesaladcablesaladcablesaladca"));
  } else {
    w.field("Unused", "", u32(0));
    // an error brings back the header + 8 bytes of the packet that got in trouble
    const old = encode({ trace: 0, src: "0:0:0:0:0:0", dst: "0:0:0:0:0:0", body: m.about });
    const b = m.about.body;
    const what = `${b.is.toUpperCase()} to ${showIp(m.about.dst)}`;
    w.field("About", what, old.bytes.subarray(14, 14 + 28));
  }
  const c = checksum(w.b, at);
  w.patch16(sum, c, hex(c));
}

/** udp and tcp checksums also cover the addresses, so nobody can swap them on the way */
function pseudo(p: Ipv4, len: number): number {
  const b = [...u32(p.src), ...u32(p.dst), 0, PROTO[p.body.is], ...u16(len)];
  let sum = 0;
  for (let i = 0; i < b.length; i += 2) sum += (b[i] << 8) | b[i + 1];
  return sum;
}

const SERVICES: Record<number, string> = { 53: "dns", 67: "dhcp server", 68: "dhcp client", 80: "http", 520: "rip" };
const port = (n: number) => (SERVICES[n] ? `${n} (${SERVICES[n]})` : `${n}`);

function udp(w: Writer, u: Udp, p: Ipv4) {
  const at = w.b.length;
  w.layer("UDP");
  w.field("From port", port(u.sport), u16(u.sport));
  w.field("To port", port(u.dport), u16(u.dport));
  const len = w.field("Length", "", u16(0));
  const sum = w.field("Checksum", "", u16(0));
  if (u.body.is === "dns") dns(w, u.body);
  else if (u.body.is === "dhcp") dhcp(w, u.body);
  else rip(w, u.body);
  const total = w.b.length - at;
  w.patch16(len, total, `${total} bytes`);
  const c = checksum(w.b, at, w.b.length, pseudo(p, total)) || 0xffff;
  w.patch16(sum, c, hex(c));
}

function tcp(w: Writer, t: Tcp, p: Ipv4) {
  const at = w.b.length;
  const flags = [t.syn && "SYN", t.psh && "PSH", t.acks && "ACK", t.fin && "FIN", t.rst && "RST"].filter(Boolean);
  w.layer("TCP");
  w.field("From port", port(t.sport), u16(t.sport));
  w.field("To port", port(t.dport), u16(t.dport));
  w.field("Sequence", t.seq, u32(t.seq));
  w.field("Next expected", t.acks ? t.ack : "nothing yet", u32(t.ack));
  w.field("Header size", t.syn ? "24 bytes" : "20 bytes", [t.syn ? 0x60 : 0x50]);
  const bits = +t.fin | (+t.syn << 1) | (+t.rst << 2) | (+t.psh << 3) | (+t.acks << 4);
  w.field("Flags", flags.join(", "), [bits]);
  w.field("Window", "64240 bytes", u16(64240));
  const sum = w.field("Checksum", "", u16(0));
  w.field("Urgent", "no", u16(0));
  if (t.syn) w.field("Option", "max segment 1460", [2, 4, ...u16(1460)]);
  if (t.data.length) {
    const text = toText(t.data);
    const http = /^(GET |HTTP\/)/.test(text);
    w.layer(http ? "HTTP" : "Data");
    let rest = text;
    while (http && rest) {
      const cut = rest.indexOf("\r\n");
      if (cut <= 0) break;
      const line = rest.slice(0, cut);
      const colon = line.indexOf(": ");
      w.field(
        colon > 0 ? line.slice(0, colon) : "First line",
        colon > 0 ? line.slice(colon + 2) : line,
        toBytes(`${line}\r\n`),
      );
      rest = rest.slice(cut + 2);
    }
    if (rest.startsWith("\r\n")) {
      w.field("Empty line", "end of headers", [13, 10]);
      rest = rest.slice(2);
    }
    if (http ? rest : true) w.field("Content", http ? rest : `${t.data.length} bytes`, http ? toBytes(rest) : t.data);
  }
  const c = checksum(w.b, at, w.b.length, pseudo(p, w.b.length - at));
  w.patch16(sum, c, hex(c));
}

function name(s: string): number[] {
  const out: number[] = [];
  for (const part of s.split(".").filter(Boolean)) {
    const b = toBytes(part).subarray(0, 63);
    out.push(b.length, ...b);
  }
  return [...out, 0];
}

function dns(w: Writer, d: Dns) {
  w.layer("DNS");
  w.field("Id", d.id, u16(d.id));
  const flags = d.reply ? 0x8580 | (d.answer === null ? 3 : 0) : 0x0100;
  w.field(
    "Flags",
    d.reply ? (d.answer === null ? "answer: no such name" : "answer, no errors") : "question",
    u16(flags),
  );
  w.field("Questions", 1, u16(1));
  w.field("Answers", d.answer === null ? 0 : 1, u16(d.answer === null ? 0 : 1));
  w.field("Other records", 0, u32(0));
  w.field("Question", d.name, name(d.name));
  w.field("Wants", "an IPv4 address", [...u16(1), ...u16(1)]);
  if (d.answer !== null) {
    w.field("Answer for", "same name", u16(0xc00c)); // points back at byte 12 instead of repeating the name
    w.field("Type", "A, valid for 5 min", [...u16(1), ...u16(1), ...u32(300), ...u16(4)]);
    w.field("Address", showIp(d.answer), u32(d.answer));
  }
}

const DHCP_CODES = { discover: 1, offer: 2, request: 3, decline: 4, ack: 5, nak: 6, release: 7 } as const;

function dhcp(w: Writer, d: Dhcp) {
  const reply = d.type === "offer" || d.type === "ack" || d.type === "nak";
  w.layer("DHCP");
  w.field("Direction", reply ? "server to client" : "client to server", [reply ? 2 : 1]);
  w.field("Hardware", "Ethernet", [1, 6, d.relay ? 1 : 0]);
  w.field("Conversation", hex(d.xid, 8), u32(d.xid));
  w.field("Flags", "please broadcast", [...u16(0), ...u16(0x8000)]);
  w.field("Current IP", "0.0.0.0", u32(0));
  w.field("Your IP", showIp(d.yours), u32(d.yours));
  w.field("Next server", "0.0.0.0", u32(0));
  w.field("Relay", showIp(d.relay), u32(d.relay));
  w.field("Client MAC", d.mac, [...macBytes(d.mac), ...new Array(10).fill(0)]);
  w.field("Old BOOTP stuff", "192 empty bytes", new Uint8Array(192));
  w.field("Magic cookie", "DHCP", [99, 130, 83, 99]);
  w.field("Message", d.type, [53, 1, DHCP_CODES[d.type]]);
  if (d.server) w.field("Server", showIp(d.server), [54, 4, ...u32(d.server)]);
  if (d.want) w.field("Wants", showIp(d.want), [50, 4, ...u32(d.want)]);
  if (d.lease) w.field("Lease", `${d.lease / 3600} hours`, [51, 4, ...u32(d.lease)]);
  if (d.bits !== undefined) w.field("Mask", `/${d.bits}`, [1, 4, ...u32(maskOf(d.bits))]);
  if (d.router) w.field("Gateway", showIp(d.router), [3, 4, ...u32(d.router)]);
  if (d.dns) w.field("DNS", showIp(d.dns), [6, 4, ...u32(d.dns)]);
  w.field("End", "", [255]);
}

function rip(w: Writer, r: Rip) {
  w.layer("RIP");
  w.field("Type", r.ask ? "send me everything" : "here's my table", [r.ask ? 1 : 2]);
  w.field("Version", 2, [2, 0, 0]);
  if (r.ask) {
    w.field("Which", "all of them", [...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(16)]);
    return;
  }
  for (const x of r.routes) {
    const cost = x.cost >= 16 ? "gone" : `${x.cost} hop${x.cost === 1 ? "" : "s"}`;
    const b: Ip[] = [x.net, maskOf(x.bits), 0, x.cost];
    w.field(`${showIp(x.net)}/${x.bits}`, cost, [...u16(2), ...u16(0), ...b.flatMap(u32)]);
  }
}
