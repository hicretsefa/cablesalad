import { describe, expect, it } from "vitest";
import { configOf } from "../src/cli/config.ts";
import { closest, ifaceName } from "../src/cli/grammar.ts";
import { HostShell } from "../src/cli/host.ts";
import { IosShell } from "../src/cli/ios.ts";
import { ip } from "../src/engine/addr.ts";
import { applyConfig, make } from "../src/engine/file.ts";
import { Host } from "../src/engine/host.ts";
import type { Router } from "../src/engine/router.ts";
import type { Switch } from "../src/engine/switch.ts";
import { World } from "../src/engine/world.ts";

function open(kind: "router" | "switch") {
  const dev = make(new World(), kind, "d1") as Router | Switch;
  dev.name = kind === "router" ? "R1" : "SW1";
  const out: string[] = [];
  const sh = new IosShell(dev, (t) => out.push(t));
  const run = (text: string) => {
    out.length = 0;
    for (const l of text.split("\n")) sh.exec(l.trim());
    return out.join("\n");
  };
  return { sh, run, dev };
}

describe("typing like someone who's done this before", () => {
  it("short forms work", () => {
    const { run, sh, dev } = open("router");
    expect(run("en\nconf t\nint gi0/1\nip add 10.0.0.1 255.255.255.0\nno sh\nend")).toBe(
      "Type exit to go one step back, end to leave.",
    );
    expect(sh.prompt).toBe("R1#");
    expect((dev as Router).phys[1]).toMatchObject({ ip: ip("10.0.0.1"), bits: 24, shut: false });
    expect(run("sh ip int br")).toMatch(/g0\/1 +10\.0\.0\.1 +down +down/);
  });

  it("knows all the ways to write an interface", () => {
    for (const s of ["GigabitEthernet0/1", "gi0/1", "g0/1", "Gig0/1"]) expect(ifaceName(s)).toBe("g0/1");
    expect(ifaceName("fa0/3")).toBe("f0/3");
    expect(ifaceName("g0/1.10")).toBe("g0/1.10");
    expect(ifaceName("potato0/1")).toBe(null);
    const { run, sh } = open("switch");
    run("en\nconf t\nint fa 0/3");
    expect(sh.prompt).toBe("SW1(config-if)#");
    expect(sh.ports.map((p) => p.name)).toEqual(["f0/3"]);
  });

  it("jumps from one interface to the next without exit", () => {
    const { run, sh } = open("router");
    run("en\nconf t\nint g0/0\nint g0/1.20\nencap dot1q 20");
    expect(sh.prompt).toBe("R1(config-subif)#");
    run("hostname EDGE");
    expect(sh.prompt).toBe("EDGE(config)#");
  });

  it("a range of ports at once", () => {
    const { run, dev } = open("switch");
    run("en\nconf t\ninterface range f0/2 - 5\nswitchport access vlan 30\nint range fa0/7-8\nsw mo tr");
    expect((dev as Switch).cfg.map((c) => c.vlan)).toEqual([1, 30, 30, 30, 30, 1, 1, 1]);
    expect((dev as Switch).cfg.map((c) => c.mode).slice(5)).toEqual(["access", "trunk", "trunk"]);
  });

  it("do works inside config mode and doesn't kick you out", () => {
    const { run, sh } = open("router");
    run("en\nconf t\nint g0/0");
    expect(run("do sh ip ro")).toContain("Empty");
    expect(sh.mode).toBe("if");
  });
});

describe("when you get it wrong", () => {
  it("points at the word and guesses what you meant", () => {
    const { run } = open("switch");
    run("en\nconf t\nint f0/1");
    expect(run("swithcport mode access")).toBe(
      `${" ".repeat("SW1(config-if)# ".length)}^\n% Don't know "swithcport". Did you mean switchport?`,
    );
    expect(run("switchport mode acess")).toContain("Did you mean access?");
    expect(run("switchport access vlan 9999")).toContain('"9999" doesn\'t work here, it wants <1-4094>');
    expect(run("switchport")).toContain("There's more to this command. Next up: access, mode, trunk");
    expect(run("s")).toMatch(/"s" could be (?=.*shutdown)(?=.*switchport)/);
  });

  it("tells you about the mode instead of just saying no", () => {
    const { run } = open("router");
    expect(run("interface g0/0")).toContain("Type enable, then configure terminal first");
    expect(run("en\nconf t\nshow ip route")).toContain('Put "do" in front of it: do show ip route');
  });

  it("catches the classic ip mistakes", () => {
    const { run } = open("router");
    run("en\nconf t\nint g0/0");
    expect(run("ip address 10.0.0.0 255.255.255.0")).toContain("10.0.0.0/24 is the network itself");
    expect(run("ip address 10.0.0.255 255.255.255.0")).toContain("broadcast");
    expect(run("ip address 10.0.0.1 255.0.255.0")).toContain("it wants 255.x.x.x");
    run("ip address 10.0.0.1 255.255.255.0\nint g0/1");
    expect(run("ip address 10.0.0.2 255.255.0.0")).toContain("overlaps with g0/0 (10.0.0.0/24)");
    run("exit");
    expect(run("ip route 10.0.5.1 255.255.255.0 10.0.0.9")).toContain(
      "With that mask the network would be 10.0.5.0/24",
    );
    expect(run("ip route 10.0.5.0 255.255.255.0 10.0.0.1")).toContain("The last address is the NEXT router");
  });

  it("and the access list ones", () => {
    const { run, dev } = open("router");
    run("en\nconf t");
    expect(run("access-list 1 permit 10.0.0.0 255.255.255.0")).toContain("upside down: 0.0.0.255");
    expect(run("access-list 5 deny tcp any any eq 80")).toContain("use a list from 100 up");
    expect(run("access-list 100 permit icmp any any eq 80")).toContain("icmp has no ports");
    expect(run("access-list 100 permit tcp 10.0.0.5 any")).toContain("write host 10.0.0.5");
    expect(run("access-list 100 permit tcp any any eq 80 pls")).toContain('what to do with "pls"');
    expect((dev as Router).acls.size).toBe(0);
    run("access-list 100 permit tcp 10.0.0.0 0.0.0.255 host 1.2.3.4 range 80 90 established");
    expect(run("do sh acc")).toContain("1. permit tcp 10.0.0.0 0.0.0.255 host 1.2.3.4 range 80 90 established");
  });
});

describe("tab and ?", () => {
  it("completes until it can't decide", () => {
    const { sh, run } = open("router");
    expect(sh.complete("en")).toBe("enable ");
    run("en");
    expect(sh.complete("sh ip int")).toBe("sh ip interface ");
    expect(sh.complete("con")).toBe("configure ");
    expect(sh.complete("c")).toBe(null); // configure, copy, clear
    expect(sh.complete("show ip ")).toBe(null);
  });

  it("? lists what can come next", () => {
    const { sh, run } = open("router");
    run("en\nconf t\nint g0/0");
    const words = (line: string) =>
      sh
        .help(line)
        .split("\n")
        .map((l) => l.trim().split(" ")[0]);
    expect(words("ip ").slice(0, 4)).toEqual(["access-group", "address", "helper-address", "nat"]);
    expect(sh.help("ip address ")).toContain("A.B.C.D");
    expect(sh.help("ip address 10.0.0.1 255.255.255.0 ")).toContain("<enter>");
    expect(sh.help("ip nat i")).toContain("inside");
    expect(sh.help("banana ")).toBe("nothing fits here");
  });

  it("knows the ports it really has", () => {
    const { sh, run } = open("switch");
    run("en\nconf t");
    expect(sh.help("int f0/").match(/f0\/\d/g)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `f0/${n}`));
    expect(sh.help("int fa0/7")).toContain("f0/7");
    expect(sh.complete("int f")).toBe("int f0/");
    expect(sh.complete("int f0/")).toBe(null);
    expect(sh.help("int g0/")).toBe("nothing fits here"); // thats a router port
    const r = open("router");
    r.run("en\nconf t\nint g0/1.20\nexit");
    expect(r.sh.help("int gi0/1")).toContain("g0/1.20");
  });

  it("typo distance counts swapped letters as one", () => {
    expect(closest("swithcport", ["switchport", "shutdown"])).toBe("switchport");
    expect(closest("zzzzz", ["switchport", "shutdown"])).toBe(null);
  });
});

describe("the config is the save file", () => {
  const again = (dev: Router | Switch | Host) => {
    const text = configOf(dev).join("\n");
    const copy = make(new World(), dev.kind, "d2") as Router | Switch | Host;
    expect(applyConfig(copy, text)).toEqual([]);
    expect(configOf(copy).join("\n")).toBe(text);
    return text;
  };

  it("a router with everything on it survives a round trip", () => {
    const { run, dev } = open("router");
    const said = run(`en
      conf t
      hostname EDGE-1
      int g0/0
      desc to the kitchen
      ip address 192.168.1.1 255.255.255.0
      ip nat inside
      ip helper-address 10.0.0.9
      ip access-group 100 in
      no shut
      int g0/1.10
      encapsulation dot1q 10
      ip address 10.0.10.1 255.255.255.128
      int g0/1.99
      encapsulation dot1q 99 native
      ip address 10.0.99.1 255.255.255.0
      shutdown
      int g0/2
      ip address 203.0.113.2 255.255.255.252
      ip nat outside
      ip access-group 7 out
      no shut
      router rip
      network 10.0.0.0
      ip route 0.0.0.0 0.0.0.0 203.0.113.1
      access-list 100 deny tcp any host 192.168.1.5 eq www
      access-list 100 permit icmp any any echo
      access-list 100 permit ip any any
      access-list 7 permit 192.168.1.0 0.0.0.255
      ip nat inside source list 7 interface g0/2 overload
      ip nat inside source static tcp 192.168.1.10 80 interface g0/2 8080
      ip dhcp excluded-address 192.168.1.1 192.168.1.9
      ip dhcp pool LAN
      network 192.168.1.0 255.255.255.0
      default-router 192.168.1.1
      dns-server 10.0.0.9`);
    expect(said.split("\n").filter((l) => l.startsWith("%"))).toEqual([]);
    const text = again(dev);
    for (const l of [
      "description to the kitchen",
      "encapsulation dot1q 99 native",
      "ip nat inside source static tcp 192.168.1.10 80 interface g0/2 8080",
    ])
      expect(text).toContain(l);
  });

  it("switches and servers too", () => {
    const { run, dev } = open("switch");
    run(
      "en\nconf t\nvlan 10\nname sales\nvlan 20,30-32\nspanning-tree priority 4096\nint range f0/1 - 3\nsw acc vl 10\ndesc desks\nint f0/8\nsw mo tr\nsw tr all vl 10,20,30-32\nsw tr nat vl 99\nint f0/4\nshut",
    );
    expect(again(dev)).toContain("switchport trunk allowed vlan 10,20,30-32");
    const srv = make(new World(), "server", "d3") as Host;
    applyConfig(
      srv,
      "hostname WEB\nip 10.0.0.5/24 10.0.0.1\ndns 10.0.0.5\nservice http Hi, it works & stuff\nservice dns\nrecord a.b 10.0.0.5\nservice dhcp 10.0.0.50 10.0.0.60 255.255.255.0 10.0.0.1 10.0.0.5",
    );
    expect(again(srv).split("\n")).toHaveLength(7);
  });

  it("random garbage never crashes a shell", () => {
    const world = new World(3);
    const vocab =
      "ip address no shutdown interface g0/0 g0/9.5 vlan 10 9999 any host 10.0.0.1 255.255.255.0 0.0.0.255 router rip network access-list 100 permit deny tcp eq www nat inside source list static exit end do show run ? % <x> \u0000 switchport trunk allowed add remove all 1-5 spanning-tree priority 4096 dhcp pool X name encapsulation dot1q native ping -t service http dns record ip/24 10.0.0.2/24 copy".split(
        " ",
      );
    const doors = [
      "interface g0/0",
      "interface g0/1.7",
      "interface f0/2",
      "interface range f0/3 - 6",
      "vlan 10",
      "router rip",
      "ip dhcp pool X",
    ];
    for (const kind of ["router", "switch", "server"] as const) {
      const dev = make(world, kind, "d1") as Router | Switch | Host;
      const sh = dev instanceof Host ? new HostShell(dev, () => {}) : new IosShell(dev, () => {});
      for (let i = 0; i < 4000; i++) {
        const line = Array.from({ length: 1 + world.int(7) }, () => vocab[world.int(vocab.length)]).join(" ");
        if (sh instanceof IosShell && world.int(5) === 0) {
          for (const l of ["end", "enable", "configure terminal", doors[world.int(doors.length)]]) sh.exec(l);
        }
        sh.exec(line);
        sh.help(line);
        sh.complete(line);
        if (i % 50 === 0) world.run(world.now + 100);
      }
      sh.interrupt();
      again(dev);
    }
  });
});
