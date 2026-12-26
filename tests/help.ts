import { expect } from "vitest";
import { IosShell } from "../src/cli/ios.ts";
import { ip } from "../src/engine/addr.ts";
import { load, shellFor } from "../src/engine/file.ts";
import type { Host } from "../src/engine/host.ts";
import type { Router } from "../src/engine/router.ts";
import type { Switch } from "../src/engine/switch.ts";
import { openPage, type Page, ping } from "../src/engine/tools.ts";
import type { Device, World } from "../src/engine/world.ts";
import { lab } from "../src/tickets/build.ts";

export function net(...args: [Parameters<typeof lab>[1], string[]]) {
  const { world, errors } = load(lab("test", ...args));
  expect(errors).toEqual([]);
  world.run(9000); // lets spanning tree, dhcp and rip calm down
  world.notes.length = world.seen.length = 0;
  const by = (name: string): Device => {
    const d = [...world.devices.values()].find((x) => x.name === name);
    if (!d) throw new Error(`no ${name}`);
    return d;
  };
  return {
    world,
    by,
    host: (n: string) => by(n) as Host,
    router: (n: string) => by(n) as Router,
    sw: (n: string) => by(n) as Switch,
    ping: (from: string, to: string, count = 2) => pings(world, by(from) as Host, to, count),
    page: (from: string, url: string) => page(world, by(from) as Host, url),
    /** type config commands into something */
    type: (name: string, text: string) => type(by(name), text),
    whys: () => world.notes.map((n) => `${by_(world, n.dev)}: ${n.why}`),
  };
}

const by_ = (w: World, id: string) => w.devices.get(id)?.name;

/** how many came back */
export function pings(world: World, from: Host | Router, to: string, count = 2): number {
  let back = -1;
  ping(
    from,
    ip(to),
    { count },
    () => {},
    (got) => {
      back = got;
    },
  );
  until(world, () => back >= 0);
  return back;
}

export function page(world: World, from: Host, url: string): Page {
  let got: Page | null = null;
  openPage(from, url, (p) => {
    got = p;
  });
  until(world, () => got !== null);
  if (!got) throw new Error("page never finished");
  return got;
}

export function until(world: World, done: () => boolean, max = 90_000) {
  const end = world.now + max;
  while (!done() && world.now < end) world.run(world.now + 50);
}

export function type(dev: Device, text: string): string {
  const out: string[] = [];
  const shell = shellFor(dev, (t) => out.push(t));
  if (shell instanceof IosShell) shell.mode = "config";
  for (const l of text.split("\n")) if (l.trim()) shell?.exec(l.trim());
  return out.join("\n");
}
