import { describe, expect, it } from "vitest";
import { applyConfig, type Lab, load, make, read, save } from "../src/engine/file.ts";
import { World } from "../src/engine/world.ts";
import { check } from "../src/tickets/bench.ts";
import { RECIPES } from "../src/tickets/recipes.ts";
import { idsOf, TICKETS, type Ticket } from "../src/tickets/tickets.ts";
import { toss } from "../src/tickets/toss.ts";

function solve(t: Ticket): Lab {
  const { world } = load(t.lab);
  const ids = idsOf(t.lab);
  for (const s of t.solution) {
    if (s.dev) {
      const dev = world.devices.get(ids[s.dev]);
      if (!dev) throw new Error(`no ${s.dev}`);
      expect(applyConfig(dev, s.lines.join("\n"))).toEqual([]);
      continue;
    }
    for (const line of s.lines) {
      const [a, b] = line.split(" ").map((e) => {
        const [name, port] = e.split(":");
        const dev = world.devices.get(ids[name]);
        return port ? dev?.ports.find((p) => p.name === port) : dev?.ports[0];
      });
      if (!a || !b || !world.plug(a, b)) throw new Error(`cant plug ${line}`);
    }
  }
  return save(world, t.lab, () => ({ x: 0, y: 0 }));
}

describe.each(TICKETS.map((t) => [t.id, t] as const))("ticket %s", (_, t) => {
  it("is really broken at the start", () => {
    const r = check(t.lab, idsOf(t.lab), t.goals);
    expect(r.some((g) => !g.ok)).toBe(true);
  });

  it("is fixed by the solution we show", () => {
    expect(check(solve(t), idsOf(t.lab), t.goals).filter((g) => !g.ok)).toEqual([]);
  });

  it("starts without config errors and fits on the mat", () => {
    expect(load(t.lab).errors).toEqual([]);
    expect(read(JSON.parse(JSON.stringify(t.lab)))).toEqual(t.lab);
  });
});

describe("recipes", () => {
  it.each(RECIPES.map((r) => [r.id, r.lab] as const))("%s loads clean", (_, l) => {
    const { world, errors } = load(l);
    world.run(20_000);
    expect(errors).toEqual([]);
    expect(world.notes.map((n) => n.why)).toEqual([]);
  });
});

describe("toss", () => {
  it.each(RECIPES.filter((r) => r.id !== "empty").map((r) => [r.id, r.lab] as const))(
    "breaks %s in a way that can be checked",
    (_, l) => {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 12; seed++) {
        const t = toss(l, seed);
        if ("error" in t) throw new Error(t.error);
        seen.add(t.broke);
        expect(check(t.ticket.lab, idsOf(l), t.ticket.goals).some((g) => !g.ok)).toBe(true);
        expect(check(l, idsOf(l), t.ticket.goals).every((g) => g.ok)).toBe(true); // the healthy version passes
      }
      expect(seen.size).toBeGreaterThan(3);
    },
  );

  it("refuses to break what doesn't work", () => {
    expect(toss(RECIPES[RECIPES.length - 1].lab, 1)).toHaveProperty("error");
  });
});

describe("files from strangers", () => {
  const good = () => JSON.parse(JSON.stringify(TICKETS[0].lab));

  it("a saved lab comes back the same", () => {
    const { world } = load(TICKETS[10].lab);
    const at = new Map(TICKETS[10].lab.devices.map((d) => [d.id, d]));
    const once = save(world, TICKETS[10].lab, (id) => at.get(id) ?? { x: 0, y: 0 });
    const twice = save(load(once).world, once, (id) => at.get(id) ?? { x: 0, y: 0 });
    expect(twice).toEqual(once);
  });

  it("says no to nonsense", () => {
    const bad: ((l: ReturnType<typeof good>) => unknown)[] = [
      () => null,
      () => "hi",
      () => [],
      (l) => ({ ...l, v: 2 }),
      (l) => ({ ...l, devices: [{ ...l.devices[0], kind: "constructor" }] }),
      (l) => ({ ...l, devices: [{ ...l.devices[0], id: "<img>" }] }),
      (l) => ({ ...l, devices: [l.devices[0], l.devices[0]] }),
      (l) => ({ ...l, cables: [{ ...l.cables[0], bp: 99 }] }),
      (l) => ({ ...l, cables: [l.cables[0], l.cables[0]] }),
      (l) => ({ ...l, cables: [{ ...l.cables[0], a: "d77" }] }),
      (l) => ({ ...l, cables: [null] }),
    ];
    for (const b of bad) expect(read(b(good()))).toBe(null);
  });

  it("trims what's too big and never runs what it shouldn't", () => {
    const l = good();
    l.title = "x".repeat(500);
    l.devices[0].x = 1e9;
    l.devices[0].cfg = `hostname X\nping 1.2.3.4\n${"z".repeat(90_000)}`;
    const r = read(l);
    expect(r?.title).toHaveLength(60);
    expect(r?.devices[0].x).toBe(2600);
    expect(r?.devices[0].cfg.length).toBeLessThanOrEqual(6000);
    expect(make(new World(), "pc", "d1").ports).toHaveLength(1);
    if (r) expect(load(r).world.waiting).toBe(0);
  });
});
