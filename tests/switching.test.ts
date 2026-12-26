import { describe, expect, it } from "vitest";
import { net } from "./help.ts";

const TWO = { PC1: ["pc", 0, 0, "ip 10.0.0.1/24"], PC2: ["pc", 0, 0, "ip 10.0.0.2/24"] } as const;
const pcs = structuredClone(TWO) as unknown as Parameters<typeof net>[0];

describe("switch", () => {
  it("floods the first frame, then learns who is where", () => {
    const n = net({ ...pcs, PC3: ["pc", 0, 0, "ip 10.0.0.3/24"], SW1: ["switch", 0, 0] }, [
      "PC1 SW1:f0/1",
      "PC2 SW1:f0/2",
      "PC3 SW1:f0/3",
    ]);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
    const toPc3 = n.world.seen.filter((s) => s.to.dev.name === "PC3" && s.frame.body.is !== "stp");
    expect(toPc3.map((s) => s.frame.body.is)).toEqual(["arp"]); // only the broadcast, none of the pings
    expect(n.sw("SW1").macs.size).toBe(2);
  });

  it("a hub has no idea and sends everything everywhere", () => {
    const n = net({ ...pcs, PC3: ["pc", 0, 0], HUB: ["hub", 0, 0] }, ["PC1 HUB:1", "PC2 HUB:2", "PC3 HUB:3"]);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
    expect(n.world.seen.filter((s) => s.to.dev.name === "PC3" && s.frame.body.is === "ip")).toHaveLength(4);
  });

  it("vlans cant see each other, not even in the same ip network", () => {
    const n = net({ ...pcs, SW1: ["switch", 0, 0, "vlan 10\ninterface f0/2\nswitchport access vlan 10"] }, [
      "PC1 SW1:f0/1",
      "PC2 SW1:f0/2",
    ]);
    expect(n.ping("PC1", "10.0.0.2")).toBe(0);
    n.type("SW1", "interface f0/1\nswitchport access vlan 10");
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
  });

  const trunked = (far: string) => {
    const sw = "vlan 10,20\ninterface f0/1\nswitchport access vlan 10\ninterface f0/8\nswitchport mode trunk";
    return net({ ...pcs, SW1: ["switch", 0, 0, sw], SW2: ["switch", 0, 0, `${sw}\n${far}`] }, [
      "PC1 SW1:f0/1",
      "PC2 SW2:f0/1",
      "SW1:f0/8 SW2:f0/8",
    ]);
  };

  it("carries vlans over a trunk with a tag", () => {
    const n = trunked("");
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
    const between = n.world.seen.filter((s) => s.from.dev.kind === "switch" && s.to.dev.kind === "switch");
    expect(between.filter((s) => s.frame.body.is === "ip").every((s) => s.frame.vlan === 10)).toBe(true);
    const toPc = n.world.seen.filter((s) => s.to.dev.kind === "pc");
    expect(toPc.every((s) => s.frame.vlan === undefined)).toBe(true);
  });

  it("says why when a trunk doesnt allow the vlan", () => {
    const n = trunked("interface f0/8\nswitchport trunk allowed vlan 20");
    expect(n.ping("PC1", "10.0.0.2")).toBe(0);
    expect(n.whys().join("\n")).toContain("SW2: f0/8 doesn't let VLAN 10 through");
  });

  it("notices when only one side is a trunk", () => {
    const n = trunked("interface f0/8\nswitchport mode access");
    expect(n.ping("PC1", "10.0.0.2")).toBe(0);
    expect(n.whys().join("\n")).toContain("SW2: f0/8 is a normal port but this frame has a VLAN 10 tag on it");
  });

  it("the native vlan travels without a tag", () => {
    const n = trunked("");
    for (const s of ["SW1", "SW2"]) n.type(s, "interface f0/8\nswitchport trunk native vlan 10");
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
    expect(n.world.seen.slice(-20).some((s) => s.frame.vlan !== undefined)).toBe(false);
  });
});

describe("spanning tree", () => {
  const triangle = (more = "") =>
    net({ ...pcs, SW1: ["switch", 0, 0, more], SW2: ["switch", 0, 0, more], SW3: ["switch", 0, 0, more] }, [
      "PC1 SW1:f0/1",
      "PC2 SW3:f0/1",
      "SW1:f0/7 SW2:f0/7",
      "SW2:f0/8 SW3:f0/8",
      "SW3:f0/7 SW1:f0/8",
    ]);
  const blocked = (n: ReturnType<typeof net>) =>
    ["SW1", "SW2", "SW3"].flatMap((s) =>
      n.sw(s).stp.flatMap((p, i) => (p.role === "blocked" ? [`${s} f0/${i + 1}`] : [])),
    );

  it("blocks exactly one port of a triangle, far away from the root", () => {
    const n = triangle();
    expect(n.sw("SW1").isRoot).toBe(true);
    expect(blocked(n)).toEqual(["SW3 f0/8"]);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
    expect(n.world.storm).toBe(false);
  });

  it("you can pick the root with a priority", () => {
    const n = triangle();
    n.type("SW3", "spanning-tree priority 4096");
    n.world.run(n.world.now + 9000);
    expect(n.sw("SW3").isRoot).toBe(true);
    expect(n.sw("SW1").isRoot).toBe(false);
    expect(blocked(n)).toHaveLength(1);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
  });

  it("finds another way when a cable gets pulled", () => {
    const n = triangle();
    const direct = n.world.links.find((l) => l.ends.every((p) => ["SW1", "SW3"].includes(p.dev.name)));
    if (direct) n.world.unplug(direct);
    n.world.run(n.world.now + 9000);
    expect(blocked(n)).toEqual([]);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
  });

  it("survives the root dying", () => {
    const n = triangle();
    n.world.remove(n.by("SW2").id);
    n.world.run(n.world.now + 9000);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
    const m = net(
      { ...pcs, SW1: ["switch", 0, 0], SW2: ["switch", 0, 0], SW3: ["switch", 0, 0], SW4: ["switch", 0, 0] },
      [
        "PC1 SW2:f0/1",
        "PC2 SW4:f0/1",
        "SW1:f0/7 SW2:f0/7",
        "SW2:f0/8 SW3:f0/8",
        "SW3:f0/7 SW4:f0/7",
        "SW4:f0/8 SW2:f0/6",
      ],
    );
    m.world.remove(m.by("SW1").id);
    m.world.run(m.world.now + 30_000);
    expect(m.sw("SW2").isRoot).toBe(true);
    expect(["SW3", "SW4"].every((s) => m.sw(s).rootBridge.mac === m.sw("SW2").bridge.mac)).toBe(true);
    expect(m.ping("PC1", "10.0.0.2")).toBe(2);
  });

  it("without it one ping turns into a storm", () => {
    const n = triangle("no spanning-tree");
    n.ping("PC1", "10.0.0.2", 1);
    const before = n.world.frames;
    n.world.run(n.world.now + 100);
    expect(n.world.frames - before).toBeGreaterThan(300);
    for (const s of ["SW1", "SW2", "SW3"]) n.type(s, "spanning-tree");
    n.world.run(n.world.now + 9000);
    expect(n.world.flights.size).toBeLessThan(20);
    expect(n.ping("PC1", "10.0.0.2")).toBe(2);
  });
});
