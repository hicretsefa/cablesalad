import { broadcastOf, type Ip, maskOf, netOf, showIp } from "../engine/addr.ts";
import { applyConfig, type Lab, load, save } from "../engine/file.ts";
import { Host } from "../engine/host.ts";
import { Router } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import type { World } from "../engine/world.ts";
import { Bench, type Goal } from "./bench.ts";
import { idsOf, type Ticket } from "./tickets.ts";

// takes a lab that works, breaks one random thing in it and writes a complaint about it

type Break = { does: () => void; what: string };
type Pick = <T>(list: T[]) => T | undefined;

/** every way i know to ruin a network with one small change */
function* ways(w: World, pick: Pick): Generator<Break> {
  const devs = [...w.devices.values()];
  const typed = (h: Host, ip: Ip, bits: number, gw: Ip) =>
    applyConfig(h, `ip ${showIp(ip)}/${bits}${gw ? ` ${showIp(gw)}` : ""}`);
  for (const d of devs) {
    if (d instanceof Host && d.eth.ip && !d.dhcp && d.ports[0].live) {
      const { ip, bits } = d.eth;
      const gw = d.gateway;
      const free = (a: Ip) => !devs.some((x) => (x instanceof Host || x instanceof Router) && x.mine(a));
      if (gw) {
        const wrong = [broadcastOf(ip, bits) - 1, gw + 1, gw + 10].find((a) => a !== ip && free(a));
        if (wrong) yield { does: () => typed(d, ip, bits, wrong), what: `the gateway of ${d.name} was wrong` };
        if (bits > 16)
          yield { does: () => typed(d, ip, 16, gw), what: `the mask of ${d.name} was /16 and not /${bits}` };
      }
      const moved = (ip ^ (4 << 8)) >>> 0;
      if (bits >= 24 && free(moved))
        yield { does: () => typed(d, moved, bits, gw), what: `${d.name} had the wrong IP address` };
    }
    if (d instanceof Switch) {
      const live = d.ports.filter((p) => p.live);
      const desk = pick(live.filter((p) => d.cfg[p.n].mode === "access" && p.other?.dev.kind !== "switch"));
      if (desk) {
        const other = pick([...d.vlans.keys()].filter((v) => v !== d.cfg[desk.n].vlan)) ?? 99;
        yield {
          does: () => applyConfig(d, `interface ${desk.name}\nswitchport access vlan ${other}`),
          what: `${d.name} ${desk.name} was in the wrong VLAN`,
        };
        yield {
          does: () => applyConfig(d, `interface ${desk.name}\nshutdown`),
          what: `${d.name} ${desk.name} was shut down`,
        };
      }
      const trunk = pick(live.filter((p) => d.cfg[p.n].mode === "trunk"));
      if (trunk) {
        yield {
          does: () => applyConfig(d, `interface ${trunk.name}\nswitchport mode access`),
          what: `${d.name} ${trunk.name} wasn't a trunk anymore`,
        };
        const lost = pick([...d.vlans.keys()].filter((v) => v !== 1));
        if (lost) {
          yield {
            does: () => applyConfig(d, `interface ${trunk.name}\nswitchport trunk allowed vlan remove ${lost}`),
            what: `${d.name} ${trunk.name} didn't allow VLAN ${lost}`,
          };
        }
      }
    }
    if (d instanceof Router) {
      const used = pick(d.phys.filter((i) => d.isUp(i)));
      if (used)
        yield {
          does: () => applyConfig(d, `interface ${used.name}\nshutdown`),
          what: `${d.name} ${used.name} was shut down`,
        };
      const r = pick(d.statics);
      if (r) {
        const line = `ip route ${showIp(r.net)} ${showIp(maskOf(r.bits))}`;
        yield { does: () => applyConfig(d, `no ${line}`), what: `${d.name} was missing a route` };
      }
      const wanted = pick(d.phys.filter((i) => d.isUp(i) && i.ip && i.aclIn === undefined));
      const victim = pick(devs.filter((x): x is Host => x instanceof Host && x.eth.ip !== 0));
      if (wanted && victim && !d.acls.has(150)) {
        const cfg = `access-list 150 deny ip any host ${showIp(victim.eth.ip)}\naccess-list 150 permit ip any any\ninterface ${wanted.name}\nip access-group 150 in`;
        yield { does: () => applyConfig(d, cfg), what: `an access list on ${d.name} blocked ${victim.name}` };
      }
      const outside = d.phys.find((i) => i.nat === "outside");
      if (outside)
        yield {
          does: () => applyConfig(d, `interface ${outside.name}\nno ip nat outside`),
          what: `${d.name} forgot which side is outside for NAT`,
        };
      const net = d.rip.on ? pick([...d.rip.networks]) : undefined;
      if (net)
        yield {
          does: () => applyConfig(d, `router rip\nno network ${showIp(net)}`),
          what: `RIP on ${d.name} didn't talk about ${showIp(netOf(net, 8))} anymore`,
        };
    }
  }
  const cable = pick(w.links);
  if (cable) {
    const [a, b] = cable.ends;
    yield { does: () => w.unplug(cable), what: `the cable between ${a.dev.name} and ${b.dev.name} was gone` };
  }
}

type Pair = { from: string; to: string };

function reach(lab: Lab, pairs: Pair[], ids: Record<string, string>): boolean[] {
  const b = new Bench(lab, ids);
  return pairs.map((p) => b.ping(p.from, p.to));
}

const WHO = [
  "Aunt Nermin, front counter",
  "Dilek, accounting",
  "Berk, marketing (sort of)",
  "Murat, night shift",
  "Selin, the new branch",
];
const SAYS = [
  (p: Pair) => `${p.from} can't reach ${p.to} anymore. It worked before lunch. Nobody touched anything, obviously.`,
  (p: Pair) =>
    `hey so ${p.from} doesnt get to ${p.to} since like an hour. did you change something? asking for a friend`,
  (p: Pair) => `${p.to} is gone when I sit at ${p.from}. I already restarted it twice. I also hit it once.`,
  (p: Pair) =>
    `Something is wrong between ${p.from} and ${p.to}. My nephew looked at the network for five minutes and then he left very quickly.`,
];

export type Tossed = { ticket: Ticket; broke: string } | { error: string };

export function toss(lab: Lab, seed: number): Tossed {
  const { world } = load(lab, seed);
  const pick: Pick = (l) => l[world.int(l.length)];
  const ids = idsOf(lab);
  const names = Object.keys(ids);
  const hosts = names.filter((n) => world.devices.get(ids[n]) instanceof Host).slice(0, 7);
  const pairs = hosts.flatMap((from) => hosts.filter((to) => to !== from).map((to) => ({ from, to })));
  const before = reach(lab, pairs, ids);
  const good = pairs.filter((_, i) => before[i]);
  if (new Set(hosts).size !== hosts.length || names.length !== lab.devices.length)
    return { error: "Two things have the same name. Rename one, or the tickets get confusing." };
  if (!good.length) return { error: "Nothing can reach anything here yet. Get at least two computers talking first." };

  for (let tries = 0; tries < 40; tries++) {
    const w = load(lab, seed + tries).world;
    const all = [...ways(w, pick)];
    const b = pick(all);
    if (!b) break;
    b.does();
    const pos = new Map(lab.devices.map((d) => [d.id, d]));
    const broken = save(w, lab, (id) => pos.get(id) ?? { x: 0, y: 0 });
    const after = reach(broken, good, ids);
    const lost = good.filter((_, i) => !after[i]);
    if (!lost.length) continue; // didnt hurt anyone, try something meaner
    const [first] = lost;
    const say = pick(SAYS) ?? SAYS[0];
    const ipOf = (name: string) => {
      const h = world.devices.get(ids[name]);
      return h instanceof Host ? h.eth.ip : 0;
    };
    const goals: Goal[] = lost.slice(0, 3).map((p) => ({
      text: `${p.from} can reach ${p.to}`,
      test: (x) => x.ping(p.from, p.to),
      // a computer that gets its address from dhcp has none in the saved lab, so theres nothing to type
      cmd: ipOf(p.to) ? { on: p.from, type: `ping -n 2 ${showIp(ipOf(p.to))}` } : undefined,
    }));
    goals.push({ text: "Everything else still works", test: (x) => good.every((p) => x.ping(p.from, p.to)) });
    return {
      broke: b.what,
      ticket: {
        id: "tossed",
        from: pick(WHO) ?? WHO[0],
        subject: `${first.from} lost ${first.to}`,
        body: say(first),
        lab: broken,
        goals,
        hints: [
          "Ping it and follow the packet. Where does it stop?",
          "One small thing is different from before. Compare it with a neighbour that still works.",
        ],
        solution: [],
        learned: `This time ${b.what}.`,
      },
    };
  }
  return { error: "I tried to break it 40 times and it kept working. Respect." };
}
