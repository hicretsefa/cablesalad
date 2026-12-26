import { describe, expect, it } from "vitest";
import { ip, showIp } from "../src/engine/addr.ts";
import { trace } from "../src/engine/tools.ts";
import { net, until } from "./help.ts";

type Devices = Parameters<typeof net>[0];

/** PC1 - R1 - R2 - SRV */
const chain = (
  r1 = "ip route 10.0.2.0 255.255.255.0 10.0.12.2",
  r2 = "ip route 10.0.1.0 255.255.255.0 10.0.12.1",
): Devices => ({
  PC1: ["pc", 0, 0, "ip 10.0.1.10/24 10.0.1.1\ndns 10.0.2.5"],
  R1: [
    "router",
    0,
    0,
    `interface g0/0\nip address 10.0.1.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.0.12.1 255.255.255.252\nno shutdown\n${r1}`,
  ],
  R2: [
    "router",
    0,
    0,
    `interface g0/0\nip address 10.0.2.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.0.12.2 255.255.255.252\nno shutdown\n${r2}`,
  ],
  SRV: [
    "server",
    0,
    0,
    "ip 10.0.2.5/24 10.0.2.1\nservice http hello from the server\nservice dns\nrecord intranet.local 10.0.2.5",
  ],
});
const CABLES = ["PC1 R1:g0/0", "R1:g0/1 R2:g0/1", "R2:g0/0 SRV"];

describe("routing", () => {
  it("gets there through two routers, ttl goes down and macs change", () => {
    const n = net(chain(), CABLES);
    expect(n.ping("PC1", "10.0.2.5")).toBe(2);
    const hops = n.world.seen.filter((s) => s.frame.body.is === "ip" && s.frame.body.dst === ip("10.0.2.5"));
    expect(hops.slice(0, 3).map((s) => s.frame.body.is === "ip" && s.frame.body.ttl)).toEqual([64, 63, 62]);
    expect(new Set(hops.slice(0, 3).map((s) => s.frame.dst)).size).toBe(3);
    expect(new Set(hops.slice(0, 3).map((s) => s.frame.trace)).size).toBe(1); // but its still the same packet
  });

  it("without the way back you get nothing, and the note says who lost it", () => {
    const n = net(chain(undefined, ""), CABLES);
    expect(n.ping("PC1", "10.0.2.5")).toBe(0);
    expect(n.whys()).toEqual(["R2: no route to 10.0.1.10"]);
  });

  it("no route on the first router = the pc hears about it", () => {
    const n = net(chain(""), CABLES);
    expect(n.ping("PC1", "10.0.2.5")).toBe(0);
    expect(n.whys()).toEqual(["R1: no route to 10.0.2.5"]);
    const errors = n.world.seen.filter(
      (s) => s.frame.body.is === "ip" && s.frame.body.body.is === "icmp" && s.frame.body.body.type === 3,
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it("a wrong mask makes it look for the neighbour on its own cable", () => {
    const n = net(chain(), CABLES);
    n.type("PC1", "ip 10.0.1.10/16 10.0.1.1");
    expect(n.ping("PC1", "10.0.2.5", 1)).toBe(0);
    expect(n.whys()[0]).toContain("PC1: asked 3 times who has 10.0.2.5");
    expect(n.world.notes[0].tip).toContain("10.0.0.0/16");
  });

  it("the longest match wins, not the first route", () => {
    const n = net(chain(), CABLES);
    n.type("R1", "ip route 10.0.0.0 255.0.0.0 10.0.1.99\nip route 0.0.0.0 0.0.0.0 10.0.1.99");
    expect(n.router("R1").lookup(ip("10.0.2.5"))?.via).toBe(ip("10.0.12.2"));
    expect(n.router("R1").lookup(ip("10.9.9.9"))?.bits).toBe(8);
    expect(n.router("R1").lookup(ip("8.8.8.8"))?.bits).toBe(0);
    expect(n.ping("PC1", "10.0.2.5")).toBe(2);
  });

  it("two routers pointing at each other: ttl saves the day", () => {
    const n = net(chain("ip route 0.0.0.0 0.0.0.0 10.0.12.2", "ip route 0.0.0.0 0.0.0.0 10.0.12.1"), CABLES);
    n.ping("PC1", "8.8.8.8", 1);
    expect(n.whys().join()).toContain("TTL ran out here");
    expect(n.world.flights.size).toBe(0);
  });

  it("traceroute lists every router", () => {
    const n = net(chain(), CABLES);
    const hops: string[] = [];
    let end: boolean | null = null;
    trace(
      n.host("PC1"),
      ip("10.0.2.5"),
      (_, r) => hops.push(showIp(r.from)),
      (ok) => {
        end = ok;
      },
    );
    until(n.world, () => end !== null);
    expect(hops).toEqual(["10.0.1.1", "10.0.12.2", "10.0.2.5"]);
    expect(end).toBe(true);
  });

  it("router on a stick connects two vlans over one cable", () => {
    const n = net(
      {
        A: ["pc", 0, 0, "ip 10.0.10.5/24 10.0.10.1"],
        B: ["pc", 0, 0, "ip 10.0.20.5/24 10.0.20.1"],
        SW1: [
          "switch",
          0,
          0,
          "vlan 10,20\ninterface f0/1\nswitchport access vlan 10\ninterface f0/2\nswitchport access vlan 20\ninterface f0/8\nswitchport mode trunk",
        ],
        R1: [
          "router",
          0,
          0,
          "interface g0/0\nno shutdown\ninterface g0/0.10\nencapsulation dot1q 10\nip address 10.0.10.1 255.255.255.0\ninterface g0/0.20\nencapsulation dot1q 20\nip address 10.0.20.1 255.255.255.0",
        ],
      },
      ["A SW1:f0/1", "B SW1:f0/2", "R1:g0/0 SW1:f0/8"],
    );
    expect(n.ping("A", "10.0.20.5")).toBe(2);
    n.type("R1", "no interface g0/0.20");
    expect(n.ping("A", "10.0.20.5")).toBe(0);
  });
});

describe("tcp, http and dns", () => {
  it("opens a page by name", () => {
    const n = net(chain(), CABLES);
    expect(n.page("PC1", "http://intranet.local")).toEqual({
      ok: true,
      status: 200,
      body: "<h1>hello from the server</h1>",
      ip: ip("10.0.2.5"),
    });
    const tags = n.world.seen.filter(
      (s) => s.from.dev.name === "PC1" && s.frame.body.is === "ip" && s.frame.body.body.is === "tcp",
    );
    expect(tags).toHaveLength(4); // syn, ack, get, fin ack
    expect(n.host("PC1").tcp.conns.size + n.host("SRV").tcp.conns.size).toBe(0); // nobody left hanging
  });

  it("knows the difference between no name, no website and no server", () => {
    const n = net(chain(), CABLES);
    expect(n.page("PC1", "nope.local")).toEqual({ ok: false, error: "nope.local: no such name" });
    expect(n.page("PC1", "10.0.2.5:8080")).toMatchObject({ ok: false, error: expect.stringContaining("refused") });
    expect(n.page("PC1", "10.0.2.77")).toMatchObject({ ok: false, error: expect.stringContaining("can't get there") });
    expect(n.page("PC1", "10.0.2.5/secret")).toMatchObject({ ok: true, status: 404 });
    n.type("SRV", "no service dns");
    expect(n.page("PC1", "intranet.local")).toMatchObject({ ok: false, error: "10.0.2.5 is not a DNS server" });
  });

  it("sends lost segments again", () => {
    const n = net(chain(), CABLES);
    const cable = n.world.links[1];
    let eaten = 0;
    const { hear } = Object.getPrototypeOf(n.router("R2"));
    n.router("R2").hear = function (port, frame) {
      const b = frame.body;
      // eats the first syn, the first GET and the first answer
      const isTcp = b.is === "ip" && b.body.is === "tcp";
      const kind =
        isTcp && b.body.is === "tcp" ? (b.body.syn ? 1 : b.body.data.length ? (port.link === cable ? 2 : 4) : 0) : 0;
      if (kind && !(eaten & kind)) {
        eaten |= kind;
        return;
      }
      hear.call(this, port, frame);
    };
    const p = n.page("PC1", "10.0.2.5");
    expect(eaten).toBe(7);
    expect(p).toMatchObject({ ok: true, body: "<h1>hello from the server</h1>" });
  });

  it("gives up when the cable is cut in the middle", () => {
    const n = net(chain(), CABLES);
    n.page("PC1", "10.0.2.5");
    n.world.in(4, () => n.world.unplug(n.world.links[2]));
    expect(n.page("PC1", "10.0.2.5")).toMatchObject({ ok: false });
    expect(n.world.waiting).toBe(0);
  });
});

describe("dhcp", () => {
  const POOL =
    "ip dhcp excluded-address 10.0.1.1 10.0.1.9\nip dhcp pool LAN\nnetwork 10.0.1.0 255.255.255.0\ndefault-router 10.0.1.1\ndns-server 10.0.2.5";
  const R1 = `interface g0/0\nip address 10.0.1.1 255.255.255.0\nno shutdown\n`;

  it("hands out different addresses", () => {
    const n = net(
      { A: ["pc", 0, 0, "ip dhcp"], B: ["pc", 0, 0, "ip dhcp"], SW: ["switch", 0, 0], R1: ["router", 0, 0, R1 + POOL] },
      ["A SW:f0/1", "B SW:f0/2", "R1:g0/0 SW:f0/8"],
    );
    const a = n.host("A");
    expect([a.eth.ip, n.host("B").eth.ip].map(showIp).sort()).toEqual(["10.0.1.10", "10.0.1.11"]);
    expect([a.gateway, a.dns].map(showIp)).toEqual(["10.0.1.1", "10.0.2.5"]);
    expect(n.ping("A", showIp(n.host("B").eth.ip))).toBe(2);
  });

  it("makes up a 169.254 address when nobody answers", () => {
    const n = net({ A: ["pc", 0, 0, "ip dhcp"], SW: ["switch", 0, 0] }, ["A SW:f0/1"]);
    expect(showIp(n.host("A").eth.ip)).toMatch(/^169\.254\./);
    expect(n.host("A").madeUp).toBe(true);
  });

  it("works through a router with a helper address, and not without", () => {
    const make = (helper: string) =>
      net(
        {
          A: ["pc", 0, 0, "ip dhcp"],
          R1: ["router", 0, 0, `${R1}${helper}\ninterface g0/1\nip address 10.0.9.1 255.255.255.0\nno shutdown`],
          SRV: [
            "server",
            0,
            0,
            "ip 10.0.9.5/24 10.0.9.1\nservice dhcp 10.0.1.50 10.0.1.51 255.255.255.0 10.0.1.1 10.0.9.5",
          ],
        },
        ["A R1:g0/0", "R1:g0/1 SRV"],
      );
    expect(make("").host("A").madeUp).toBe(true);
    const n = make("ip helper-address 10.0.9.5");
    expect(showIp(n.host("A").eth.ip)).toBe("10.0.1.50");
    expect(n.ping("A", "10.0.9.5")).toBe(2);
  });

  it("an empty pool says so", () => {
    const n = net(
      {
        A: ["pc", 0, 0, "ip dhcp"],
        B: ["pc", 0, 0, "ip dhcp"],
        SW: ["switch", 0, 0],
        SRV: ["server", 0, 0, "ip 10.0.1.5/24\nservice dhcp 10.0.1.50 10.0.1.50 255.255.255.0 10.0.1.1 10.0.1.5"],
      },
      ["A SW:f0/1", "B SW:f0/2", "SRV SW:f0/3"],
    );
    const got = [n.host("A"), n.host("B")].filter((h) => !h.madeUp);
    expect(got).toHaveLength(1);
    n.type(got[0].name === "A" ? "B" : "A", "ipconfig /renew");
    n.world.run(n.world.now + 9000);
    expect(n.whys().join()).toContain("SRV: the DHCP pool pool is empty");
  });
});

describe("rip", () => {
  /** a square of 4 routers with a pc on two corners */
  const square = () => {
    const r = (me: number, right: number, left: number) =>
      `interface g0/0\nip address 10.0.${me}.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 172.16.${me}.1 255.255.255.0\nno shutdown\ninterface g0/2\nip address 172.16.${left}.2 255.255.255.0\nno shutdown\nrouter rip\nnetwork 10.0.0.0\nnetwork 172.16.0.0${right ? "" : ""}`;
    return net(
      {
        A: ["pc", 0, 0, "ip 10.0.1.10/24 10.0.1.1"],
        B: ["pc", 0, 0, "ip 10.0.2.10/24 10.0.2.1"],
        R1: ["router", 0, 0, r(1, 2, 4)],
        R2: ["router", 0, 0, r(2, 3, 1)],
        R3: ["router", 0, 0, r(3, 4, 2)],
        R4: ["router", 0, 0, r(4, 1, 3)],
      },
      ["A R1:g0/0", "B R2:g0/0", "R1:g0/1 R2:g0/2", "R2:g0/1 R3:g0/2", "R3:g0/1 R4:g0/2", "R4:g0/1 R1:g0/2"],
    );
  };

  it("everyone learns every network", () => {
    const n = square();
    const via = n.router("R1").lookup(ip("10.0.2.10"));
    expect(via).toMatchObject({ from: "rip", cost: 2, via: ip("172.16.1.2") });
    expect(n.ping("A", "10.0.2.10")).toBe(2);
  });

  it("goes the long way round when the short cable is cut", () => {
    const n = square();
    n.world.unplug(n.world.links[2]);
    n.world.run(n.world.now + 45_000);
    expect(n.router("R1").lookup(ip("10.0.2.10"))).toMatchObject({ from: "rip", via: ip("172.16.4.1"), cost: 4 });
    expect(n.ping("A", "10.0.2.10")).toBe(2);
  });

  it("dead networks go away instead of counting to infinity", () => {
    const n = square();
    n.world.unplug(n.world.links[1]);
    n.world.run(n.world.now + 90_000);
    for (const r of ["R1", "R3", "R4"]) expect(n.router(r).lookup(ip("10.0.2.10"))).toBe(null);
  });
});

describe("nat and access lists", () => {
  const home = (
    nat = "access-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface g0/1 overload",
  ): Devices => ({
    A: ["pc", 0, 0, "ip 192.168.1.10/24 192.168.1.1"],
    B: ["pc", 0, 0, "ip 192.168.1.11/24 192.168.1.1"],
    SW: ["switch", 0, 0],
    HOME: [
      "router",
      0,
      0,
      `interface g0/0\nip address 192.168.1.1 255.255.255.0\nip nat inside\nno shutdown\ninterface g0/1\nip address 203.0.113.2 255.255.255.252\nip nat outside\nno shutdown\nip route 0.0.0.0 0.0.0.0 203.0.113.1\n${nat}`,
    ],
    ISP: [
      "router",
      0,
      0,
      "interface g0/0\nip address 203.0.113.1 255.255.255.252\nno shutdown\ninterface g0/1\nip address 198.51.100.1 255.255.255.0\nno shutdown",
    ],
    WEB: ["server", 0, 0, "ip 198.51.100.80/24 198.51.100.1\nservice http the internet"],
  });
  const WIRES = ["A SW:f0/1", "B SW:f0/2", "SW:f0/8 HOME:g0/0", "HOME:g0/1 ISP:g0/0", "ISP:g0/1 WEB"];

  it("two pcs share one public address", () => {
    const n = net(home(), WIRES);
    expect(n.ping("A", "198.51.100.80")).toBe(2);
    expect(n.page("A", "198.51.100.80")).toMatchObject({ ok: true });
    expect(n.page("B", "198.51.100.80")).toMatchObject({ ok: true });
    const outside = n.world.seen.filter((s) => s.to.dev.name === "WEB" && s.frame.body.is === "ip");
    expect(new Set(outside.map((s) => s.frame.body.is === "ip" && showIp(s.frame.body.src)))).toEqual(
      new Set(["203.0.113.2"]),
    );
    // both picked the same source port, the router had to change one
    const web = n.router("HOME").nat.table.filter((e) => e.proto === "tcp");
    expect(new Set(web.map((e) => e.inPort)).size).toBe(1);
    expect(new Set(web.map((e) => e.outPort)).size).toBe(2);
  });

  it("without nat the answer gets lost at the isp", () => {
    const n = net(home(""), WIRES);
    expect(n.ping("A", "198.51.100.80")).toBe(0);
    expect(n.whys()).toEqual(["ISP: no route to 192.168.1.10"]);
    expect(n.world.notes[0].tip).toContain("private address");
  });

  it("traceroute works from behind nat", () => {
    const n = net(home(), WIRES);
    const hops: string[] = [];
    let end = false;
    trace(
      n.host("A"),
      ip("198.51.100.80"),
      (_, r) => hops.push(showIp(r.from)),
      () => {
        end = true;
      },
    );
    until(n.world, () => end);
    expect(hops).toEqual(["192.168.1.1", "203.0.113.1", "198.51.100.80"]);
  });

  it("port forwarding lets the outside in, but only on that port", () => {
    const n = net(home(), WIRES);
    n.world.remove(n.by("B").id);
    n.type("HOME", "ip nat inside source static tcp 192.168.1.10 80 interface g0/1 80");
    n.host("A").serveWeb("my basement");
    const visitor = n.host("WEB");
    expect(n.page("WEB", "203.0.113.2")).toMatchObject({ ok: true, body: "<h1>my basement</h1>" });
    expect(visitor.arp.has(ip("192.168.1.10"))).toBe(false);
    expect(n.page("WEB", "203.0.113.2:22")).toMatchObject({ ok: false });
  });

  it("the first matching rule wins and the end denies everything", () => {
    const n = net(chain(), CABLES);
    n.type(
      "R2",
      "access-list 100 deny tcp any host 10.0.2.5 eq 80\naccess-list 100 permit ip any any\ninterface g0/1\nip access-group 100 in",
    );
    expect(n.ping("PC1", "10.0.2.5")).toBe(2);
    expect(n.page("PC1", "10.0.2.5")).toMatchObject({ ok: false });
    expect(n.whys().join()).toContain(
      "R2: access list 100 blocked it on the way in at g0/1, rule 1: deny tcp any host 10.0.2.5 eq www",
    );
    n.type("R2", "no access-list 100\naccess-list 100 permit tcp any any eq www");
    n.world.notes.length = 0;
    expect(n.page("PC1", "10.0.2.5")).toMatchObject({ ok: true });
    expect(n.ping("PC1", "10.0.2.5")).toBe(0);
    expect(n.whys().join()).toContain('every list ends with an invisible "deny everything"');
  });
});
