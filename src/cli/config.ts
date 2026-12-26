import { isStandard, showRule } from "../engine/acl.ts";
import { maskOf, showIp } from "../engine/addr.ts";
import { Host } from "../engine/host.ts";
import { Router, type RouterIface } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import type { Device } from "../engine/world.ts";

// the config as text. this is what "show run" prints AND what a lab is saved as,
// so if you can read the cli you can read the save file

export function configOf(dev: Device): string[] {
  const name = `hostname ${dev.name}`;
  if (dev instanceof Host) return [name, ...host(dev)];
  if (dev instanceof Switch) return [name, ...sw(dev)];
  if (dev instanceof Router) return [name, ...router(dev)];
  return [name];
}

export function shortList(n: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < n.length; i++) {
    let j = i;
    while (n[j + 1] === n[j] + 1) j++;
    out.push(j > i + 1 ? `${n[i]}-${n[j]}` : n[i] === n[j] ? `${n[i]}` : `${n[i]},${n[j]}`);
    i = j;
  }
  return out.join(",");
}

function host(h: Host): string[] {
  const out: string[] = [];
  if (h.dhcp) out.push("ip dhcp");
  else if (h.eth.ip) out.push(`ip ${showIp(h.eth.ip)}/${h.eth.bits}${h.gateway ? ` ${showIp(h.gateway)}` : ""}`);
  if (h.dns && !h.dhcp) out.push(`dns ${showIp(h.dns)}`);
  if (h.page !== null) out.push(`service http ${h.page}`);
  if (h.dnsOn) out.push("service dns");
  for (const [name, a] of h.records) out.push(`record ${name} ${showIp(a)}`);
  const p = h.pool;
  if (p) {
    const nums = [p.from ?? 0, p.to ?? 0, maskOf(p.bits), p.router, p.dns];
    out.push(`service dhcp ${nums.map(showIp).join(" ")}`);
  }
  return out;
}

function sw(s: Switch): string[] {
  const out: string[] = [];
  if (!s.stpOn) out.push("no spanning-tree");
  if (s.prio !== 32768) out.push(`spanning-tree priority ${s.prio}`);
  for (const [id, name] of [...s.vlans].sort((a, b) => a[0] - b[0])) {
    if (id !== 1) out.push(`vlan ${id}`, ...(name === vlanName(id) ? [] : [` name ${name}`]));
  }
  for (const p of s.ports) {
    const c = s.cfg[p.n];
    const lines: string[] = [];
    if (c.text) lines.push(` description ${c.text}`);
    if (c.vlan !== 1) lines.push(` switchport access vlan ${c.vlan}`);
    if (c.allowed !== "all") lines.push(` switchport trunk allowed vlan ${shortList(c.allowed)}`);
    if (c.native !== 1) lines.push(` switchport trunk native vlan ${c.native}`);
    if (c.mode === "trunk") lines.push(" switchport mode trunk");
    if (p.shut) lines.push(" shutdown");
    if (lines.length) out.push(`interface ${p.name}`, ...lines);
  }
  return out;
}

export const vlanName = (id: number) => `VLAN${String(id).padStart(4, "0")}`;

function router(r: Router): string[] {
  const out: string[] = [];
  for (const [a, b] of r.excluded) out.push(`ip dhcp excluded-address ${showIp(a)}${a === b ? "" : ` ${showIp(b)}`}`);
  for (const p of r.pools.values()) {
    out.push(`ip dhcp pool ${p.name}`);
    if (p.net) out.push(` network ${showIp(p.net)} ${showIp(maskOf(p.bits))}`);
    if (p.router) out.push(` default-router ${showIp(p.router)}`);
    if (p.dns) out.push(` dns-server ${showIp(p.dns)}`);
  }
  for (const i of r.ifaces) {
    const lines = ifaceLines(i);
    if (lines.length || i.sub) out.push(`interface ${i.name}`, ...lines);
  }
  if (r.rip.on) out.push("router rip", ...[...r.rip.networks].map((n) => ` network ${showIp(n)}`));
  for (const s of r.statics) out.push(`ip route ${showIp(s.net)} ${showIp(maskOf(s.bits))} ${showIp(s.via)}`);
  for (const [n, rules] of [...r.acls].sort((a, b) => a[0] - b[0])) {
    for (const x of rules) out.push(`access-list ${n} ${showRule(x, isStandard(n))}`);
  }
  if (r.natRule) out.push(`ip nat inside source list ${r.natRule.acl} interface ${r.natRule.iface} overload`);
  for (const f of r.forwards) {
    out.push(`ip nat inside source static ${f.proto} ${showIp(f.inIp)} ${f.inPort} interface ${f.iface} ${f.outPort}`);
  }
  return out;
}

function ifaceLines(i: RouterIface): string[] {
  const out: string[] = [];
  if (i.text) out.push(` description ${i.text}`);
  if (i.sub && i.tag !== null && i.tag >= 0) out.push(` encapsulation dot1q ${i.tag}`);
  if (i.native) out.push(` encapsulation dot1q ${i.vlan ?? 1} native`);
  if (i.ip) out.push(` ip address ${showIp(i.ip)} ${showIp(maskOf(i.bits))}`);
  if (i.helper) out.push(` ip helper-address ${showIp(i.helper)}`);
  if (i.aclIn !== undefined) out.push(` ip access-group ${i.aclIn} in`);
  if (i.aclOut !== undefined) out.push(` ip access-group ${i.aclOut} out`);
  if (i.nat) out.push(` ip nat ${i.nat}`);
  if (i.sub && i.shut) out.push(" shutdown");
  if (!i.sub && !i.shut) out.push(" no shutdown");
  return out;
}
