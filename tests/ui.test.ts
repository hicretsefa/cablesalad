import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ip, showIp } from "../src/engine/addr.ts";
import { load } from "../src/engine/file.ts";
import { Host } from "../src/engine/host.ts";
import { POCKET, RECIPES, WELCOME } from "../src/tickets/recipes.ts";
import { idsOf, TICKETS } from "../src/tickets/tickets.ts";
import { toss } from "../src/tickets/toss.ts";
import { along, boxOf, cableEnd, distTo, hang, pointAt, portSpot, rail, SIZE } from "../src/ui/geometry.ts";
import { guess, guessLines, neighbours } from "../src/ui/guess.ts";
import { fromLink, pack, shareLink, ticketLink, unpack } from "../src/ui/share.ts";

const named = (lab: typeof WELCOME, name: string) => {
  const { world } = load(lab);
  world.run(14_000);
  const dev = world.devices.get(idsOf(lab)[name]);
  if (!dev) throw new Error(`no ${name}`);
  return { world, dev };
};

describe("cables on the mat", () => {
  const a = cableEnd({ x: 0, y: 0 }, portSpot("switch", 0));
  const b = cableEnd({ x: 500, y: 300 }, portSpot("pc", 0));
  const r = rail(hang(a, b));

  it("start and end at the plugs", () => {
    expect(along(r, 0)).toEqual({ x: a.x, y: a.y });
    expect(along(r, 1).x).toBeCloseTo(b.x);
    expect(along(r, 1).y).toBeCloseTo(b.y);
  });

  it("hang below both ends when both ports look down", () => {
    const c = cableEnd({ x: 600, y: 0 }, portSpot("router", 1));
    expect(pointAt(hang(a, c), 0.5).y).toBeGreaterThan(Math.max(a.y, c.y) + 40);
  });

  it("packets move at the same speed the whole way", () => {
    const steps = Array.from({ length: 20 }, (_, i) => {
      const [p, q] = [along(r, i / 20), along(r, (i + 1) / 20)];
      return Math.hypot(p.x - q.x, p.y - q.y);
    });
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.15);
  });

  it("can be found with the mouse", () => {
    expect(distTo(r, along(r, 0.4))).toBeLessThan(12);
    expect(distTo(r, { x: 0, y: 900 })).toBeGreaterThan(200);
  });

  it("every port sits on its device", () => {
    for (const [kind, n] of [
      ["pc", 1],
      ["server", 1],
      ["switch", 8],
      ["router", 4],
      ["hub", 4],
    ] as const) {
      for (let i = 0; i < n; i++) {
        const p = portSpot(kind, i);
        expect(Math.abs(p.x)).toBeLessThan(SIZE[kind].w / 2);
        expect(Math.abs(p.y)).toBeLessThan(SIZE[kind].h / 2);
      }
    }
  });

  it("no lab starts with devices on top of each other", () => {
    for (const lab of [...[...TICKETS, ...RECIPES].map((x) => x.lab), POCKET]) {
      const boxes = lab.devices.map((d) => boxOf([d]));
      boxes.forEach((p, i) => {
        for (const q of boxes.slice(i + 1)) {
          if (!p || !q) continue;
          const apart = p.x1 <= q.x0 || q.x1 <= p.x0 || p.y1 <= q.y0 || q.y1 <= p.y0;
          expect(apart).toBe(true);
        }
      });
    }
  });
});

describe("pick one for me", () => {
  it("sees through switches but not past the router", () => {
    const { dev } = named(WELCOME, "PC1");
    expect(neighbours(dev).map((p) => p.dev.name)).toEqual(expect.arrayContaining(["PC2", "R1"]));
    expect(neighbours(dev).map((p) => p.dev.name)).not.toContain("SRV");
  });

  it("finds a free address in the right network, with the router as gateway", () => {
    const { world, dev } = named(WELCOME, "PC1");
    if (!(dev instanceof Host)) throw new Error("PC1 is not a computer?");
    const g = guess(world, dev);
    expect(guessLines(g)).toEqual(["ip 10.0.1.10/24 10.0.1.1", "dns 10.0.2.5"]);
    dev.eth.ip = ip("10.0.1.77");
    const other = named(WELCOME, "PC2");
    if (other.dev instanceof Host) expect(showIp(guess(other.world, other.dev).ip)).not.toBe("10.0.1.10");
  });
});

describe("links", () => {
  beforeEach(() => {
    vi.stubGlobal("location", { origin: "https://cablesalad.vercel.app" });
    vi.stubGlobal("fetch", () => Promise.reject(new Error("database is asleep")));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a whole lab fits into a link", async () => {
    const boss = TICKETS[TICKETS.length - 1].lab;
    const s = await pack(boss);
    expect(s).toMatch(/^[\w-]+$/);
    expect(s.length).toBeLessThan(2000);
    expect(await unpack(s)).toEqual(boss);
  });

  it("still work when the database is asleep", async () => {
    const { url, short } = await shareLink(WELCOME);
    expect(short).toBe(false);
    expect(await fromLink(new URL(url).hash)).toEqual({ lab: WELCOME });
  });

  it("a dare breaks the lab the same way for everybody", async () => {
    const { url } = await shareLink(WELCOME, 4821);
    // some chat apps escape the ~
    for (const hash of [new URL(url).hash, new URL(url).hash.replace("~", "%7E")]) {
      const got = await fromLink(hash);
      if (!got || got === "gone" || !("lab" in got)) throw new Error("no lab in there");
      expect(got.seed).toBe(4821);
      const [mine, yours] = [toss(WELCOME, 4821), toss(got.lab, 4821)];
      if ("error" in mine || "error" in yours) throw new Error("nothing broke");
      expect(yours.broke).toBe(mine.broke);
      expect(yours.ticket.lab).toEqual(mine.ticket.lab);
      expect(yours.ticket.body).toBe(mine.ticket.body);
    }
  });

  it("a ticket has a link too", async () => {
    expect(await fromLink(new URL(ticketLink("loop")).hash)).toEqual({ ticket: "loop" });
  });

  it("broken ones say so and empty ones dont", async () => {
    expect(await fromLink("#lab=hello")).toBe("gone");
    expect(await fromLink("#abc1234")).toBe("gone");
    expect(await fromLink("")).toBe(null);
    expect(await fromLink("#?!")).toBe(null);
    const { url } = await shareLink(WELCOME);
    expect(await fromLink(`${new URL(url).hash}~drop table`)).toEqual({ lab: WELCOME });
  });

  it("a tiny link cant unpack to something huge", async () => {
    const bomb = new Blob([`{"v":1,"title":"${"a".repeat(5_000_000)}"}`]).stream();
    const small = new Uint8Array(
      await new Response(bomb.pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer(),
    );
    const s = Buffer.from(small).toString("base64url");
    expect(s.length).toBeLessThan(8000);
    expect(await unpack(s)).toBe(null);
  });
});
