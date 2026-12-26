import { type Ip, showIp } from "./addr.ts";
import type { Ipv4 } from "./packet.ts";

export type Net = { ip: Ip; wild: Ip };
export type PortMatch = { op: "eq" | "neq" | "gt" | "lt" | "range"; a: number; b?: number };
export type Rule = {
  permit: boolean;
  proto: "ip" | "tcp" | "udp" | "icmp";
  src: Net;
  dst: Net;
  sport?: PortMatch;
  dport?: PortMatch;
  established?: boolean;
  icmp?: "echo" | "echo-reply";
  hits: number;
};

export const ANY: Net = { ip: 0, wild: 0xffffffff };
export const isStandard = (n: number) => n < 100;

const inside = (a: Ip, n: Net) => ((a ^ n.ip) & ~n.wild) === 0;

function port(n: number, m?: PortMatch): boolean {
  if (!m) return true;
  if (m.op === "eq") return n === m.a;
  if (m.op === "neq") return n !== m.a;
  if (m.op === "gt") return n > m.a;
  if (m.op === "lt") return n < m.a;
  return n >= m.a && n <= (m.b ?? m.a);
}

export function matches(r: Rule, p: Ipv4): boolean {
  if (r.proto !== "ip" && r.proto !== p.body.is) return false;
  if (!inside(p.src, r.src) || !inside(p.dst, r.dst)) return false;
  const b = p.body;
  if (b.is === "icmp") return !r.icmp || b.type === (r.icmp === "echo" ? 8 : 0);
  if (!port(b.sport, r.sport) || !port(b.dport, r.dport)) return false;
  return !r.established || (b.is === "tcp" && (b.acks || b.rst));
}

const NAMES: Record<number, string> = { 80: "www", 53: "domain", 67: "bootps", 68: "bootpc" };
export const PORT_NAMES: Record<string, number> = { www: 80, http: 80, domain: 53, dns: 53, bootps: 67, bootpc: 68 };

const showNetMatch = (n: Net) => {
  if (n.wild === 0xffffffff) return "any";
  return n.wild === 0 ? `host ${showIp(n.ip)}` : `${showIp(n.ip)} ${showIp(n.wild)}`;
};
const showPort = (m?: PortMatch) =>
  m ? ` ${m.op} ${m.op === "eq" ? (NAMES[m.a] ?? m.a) : m.a}${m.op === "range" ? ` ${m.b}` : ""}` : "";

export function showRule(r: Rule, standard: boolean): string {
  const word = r.permit ? "permit" : "deny";
  if (standard) return `${word} ${showNetMatch(r.src)}`;
  const tail = r.established ? " established" : r.icmp ? ` ${r.icmp}` : "";
  return `${word} ${r.proto} ${showNetMatch(r.src)}${showPort(r.sport)} ${showNetMatch(r.dst)}${showPort(r.dport)}${tail}`;
}
