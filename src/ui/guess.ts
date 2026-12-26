import { type Ip, ip, netOf, showIp, usable } from "../engine/addr.ts";
import { Host } from "../engine/host.ts";
import { Router } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import type { Device, Port, World } from "../engine/world.ts";

/** everything you can shout to from here, so through switches and hubs but not past a router */
export function neighbours(dev: Device): Port[] {
  const out: Port[] = [];
  const seen = new Set<Device>([dev]);
  const walk = (p: Port, vlan: number | null) => {
    const far = p.other;
    if (!far || seen.has(far.dev)) return;
    const d = far.dev;
    if (d instanceof Switch) {
      const c = d.cfg[far.n];
      const mine = c.mode === "access" ? c.vlan : (vlan ?? c.native);
      seen.add(d);
      for (const q of d.ports) if (q !== far && d.carries(q, mine)) walk(q, mine);
      return;
    }
    if (d.kind === "hub") {
      seen.add(d);
      for (const q of d.ports) if (q !== far) walk(q, vlan);
      return;
    }
    seen.add(d);
    out.push(far);
  };
  for (const p of dev.ports) walk(p, null);
  return out;
}

export type Guess = { ip: Ip; bits: number; gateway: Ip; dns: Ip };

/** looks at the neighbours and picks an address that would work, like a nice coworker */
export function guess(world: World, dev: Host): Guess {
  const near = neighbours(dev).map((p) => p.dev);
  const all = [...world.devices.values()];
  const taken = new Set<Ip>(
    all.flatMap((d) => (d === dev || !("ifaces" in d) ? [] : (d as Host).ifaces.map((i) => i.ip))),
  );
  const router = near.find((d): d is Router => d instanceof Router);
  const door = router?.phys.find((i) => i.ip && i.port.other && neighbours(dev).includes(i.port));
  const mate = near.find((d): d is Host => d instanceof Host && d.eth.ip !== 0 && !d.madeUp);
  const base = door ?? mate?.eth ?? { ip: ip("10.0.1.1"), bits: 24 };
  const net = netOf(base.ip, base.bits);
  let a = net;
  for (let n = 10; n < 2 ** (32 - base.bits); n++) {
    a = (net + n) >>> 0;
    if (!taken.has(a) && usable(a, base.bits)) break;
  }
  if (!usable(a, base.bits)) for (a = net + 1; taken.has(a) || !usable(a, base.bits); a++) if (a > net + 4096) break;
  const names = all.find((d): d is Host => d instanceof Host && d.dnsOn && d.eth.ip !== 0);
  return { ip: a, bits: base.bits, gateway: door?.ip ?? mate?.gateway ?? 0, dns: mate?.dns || names?.eth.ip || 0 };
}

export const guessLines = (g: Guess) => [
  `ip ${showIp(g.ip)}/${g.bits}${g.gateway ? ` ${showIp(g.gateway)}` : ""}`,
  ...(g.dns ? [`dns ${showIp(g.dns)}`] : []),
];
