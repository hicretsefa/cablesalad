import { type Ip, ip, parseIp } from "../engine/addr.ts";
import { type Lab, load } from "../engine/file.ts";
import { Host } from "../engine/host.ts";
import { isChatter } from "../engine/packet.ts";
import { openPage, type Page, ping } from "../engine/tools.ts";
import type { Device, World } from "../engine/world.ts";

/** cmd is what you would type to see it for yourself */
export type Goal = { text: string; test: (b: Bench) => boolean; cmd?: { on: string; type: string } };
export type Result = { text: string; ok: boolean; why?: string };

/**
 * plays a copy of the lab at full speed, without drawing anything. thats how a ticket gets checked:
 * nobody looks at your config, only at whether the thing works now
 */
export class Bench {
  readonly world: World;

  constructor(
    lab: Lab,
    private readonly ids: Record<string, string>,
  ) {
    this.world = load(lab).world;
    this.world.run(14_000);
    this.world.notes.length = 0;
  }

  dev(name: string): Device | undefined {
    return this.world.devices.get(this.ids[name]);
  }

  host(name: string): Host | null {
    const d = this.dev(name);
    return d instanceof Host ? d : null;
  }

  ping(from: string, to: string): boolean {
    const h = this.host(from);
    const a = parseIp(to) ?? this.host(to)?.eth.ip;
    if (!h || !a) return false;
    let got = -1;
    ping(
      h,
      a,
      { count: 2, wait: 1500 },
      () => {},
      (n) => {
        got = n;
      },
    );
    this.until(() => got >= 0);
    return got > 0;
  }

  page(from: string, url: string): boolean {
    const h = this.host(from);
    if (!h) return false;
    const box: { page: Page | null } = { page: null };
    openPage(h, url, (p) => {
      box.page = p;
    });
    this.until(() => box.page !== null);
    return box.page?.ok === true && box.page.status === 200;
  }

  /** frames per second when nobody is doing anything. a loop makes this go through the roof */
  noise(): number {
    this.world.run(this.world.now + 500);
    const before = this.world.now;
    this.world.run(before + 200, 20_000);
    return this.world.seen.filter((s) => s.at > before && !isChatter(s.frame)).length * 5;
  }

  cablesBetween(a: string, b: string): number {
    const pair = [this.ids[a], this.ids[b]];
    return this.world.links.filter((l) => pair.includes(l.ends[0].dev.id) && pair.includes(l.ends[1].dev.id)).length;
  }

  /** the last thing that went wrong, thats usually the reason */
  why(): string | undefined {
    const n = this.world.notes.at(-1);
    return n && `${this.world.devices.get(n.dev)?.name ?? "?"}: ${n.why}`;
  }

  private until(done: () => boolean) {
    const end = this.world.now + 60_000;
    while (!done() && this.world.now < end) if (!this.world.run(this.world.now + 100, 20_000)) return;
  }
}

export function check(lab: Lab, ids: Record<string, string>, goals: Goal[]): Result[] {
  const bench = new Bench(lab, ids);
  return goals.map((g) => {
    bench.world.notes.length = 0;
    const ok = g.test(bench);
    return ok ? { text: g.text, ok } : { text: g.text, ok, why: bench.why() };
  });
}

export const opens = (who: string, url: string, text: string): Goal => ({
  text,
  test: (b) => b.page(who, url),
  cmd: { on: who, type: `curl ${url}` },
});
export const reaches = (who: string, to: string, text: string): Goal => ({
  text,
  test: (b) => b.ping(who, to),
  cmd: { on: who, type: `ping -n 2 ${to}` },
});
/** still locked out. it has to exist and have an address, unplugging someone doesnt count as security */
export const cannot = (who: string, to: string, text: string): Goal => ({
  text,
  cmd: { on: who, type: `ping -n 1 ${to}` },
  test: (b) => {
    const h = b.host(who);
    return !!h?.eth.ip && h.ports[0].live && !b.ping(who, to);
  },
});
export const gotDhcp = (who: string, net: string, text: string): Goal => ({
  text,
  cmd: { on: who, type: "ipconfig /renew" },
  test: (b) => {
    const h = b.host(who);
    const [a, bits] = net.split("/");
    const mask: Ip = (0xffffffff << (32 - Number(bits))) >>> 0;
    return !!h?.dhcp && !h.madeUp && h.eth.ip !== 0 && (h.eth.ip & mask) >>> 0 === ip(a);
  },
});
