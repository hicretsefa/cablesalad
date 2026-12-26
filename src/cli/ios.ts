import { ANY, isStandard, type Net, PORT_NAMES, type PortMatch, type Rule, showRule } from "../engine/acl.ts";
import { type Ip, maskOf, netOf, parseIp, showIp, showNet, usable } from "../engine/addr.ts";
import type { Pool } from "../engine/dhcp.ts";
import type { Iface } from "../engine/ipnode.ts";
import { Router, type RouterIface } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import { ping, trace } from "../engine/tools.ts";
import type { Port } from "../engine/world.ts";
import { configOf, shortList, vlanName } from "./config.ts";
import { type Args, type Command, ifaceName, words } from "./grammar.ts";
import { columns, Shell, table } from "./shell.ts";

type Mode = "user" | "priv" | "config" | "if" | "sub" | "vlan" | "rip" | "pool";
type Gear = Router | Switch;

const NEED_CONFIG = new Set([
  "interface",
  "vlan",
  "hostname",
  "router",
  "access-list",
  "switchport",
  "shutdown",
  "no",
  "encapsulation",
]);

export class IosShell extends Shell<Gear> {
  mode: Mode = "user";
  ports: Port[] = [];
  ifaces: RouterIface[] = [];
  vlans: number[] = [];
  pool: Pool | null = null;

  get prompt(): string {
    const m: Record<Mode, string> = {
      user: ">",
      priv: "#",
      config: "(config)#",
      if: "(config-if)#",
      sub: "(config-subif)#",
      vlan: "(config-vlan)#",
      rip: "(config-router)#",
      pool: "(dhcp-config)#",
    };
    return this.dev.name + m[this.mode];
  }

  protected lists(): Command<IosShell>[][] {
    const all = this.dev instanceof Router ? ROUTER : SWITCH;
    const pick = (m: Mode) => all.filter((c) => c.modes.includes(m));
    if (this.mode === "user" || this.mode === "priv" || this.mode === "config") return [pick(this.mode)];
    return [pick(this.mode), pick("config")];
  }

  protected before(i: number) {
    if (i === 1) this.mode = "config"; // typed a global command inside an interface, ios lets you do that
  }

  protected known() {
    const { dev } = this;
    return { hints: HINTS, ports: (dev instanceof Router ? dev.ifaces : dev.ports).map((p) => p.name) };
  }

  exec(line: string) {
    const first = words(line)[0]?.w.toLowerCase() ?? "";
    if ((this.mode === "user" || this.mode === "priv") && NEED_CONFIG.has(first)) {
      const how = this.mode === "user" ? "enable, then configure terminal" : "configure terminal";
      this.print(`% That one only works in config mode. Type ${how} first.`, "err");
      return;
    }
    if (this.mode !== "user" && this.mode !== "priv" && /^(sh|show|ping|trace\w*|copy|wr\w*)$/.test(first)) {
      this.print(`% You're in config mode. Put "do" in front of it: do ${line.trim()}`, "err");
      return;
    }
    super.exec(line);
  }

  get router(): Router {
    return this.dev as Router;
  }

  get sw(): Switch {
    return this.dev as Switch;
  }
}

const HINTS: Record<string, string> = {
  show: "look at something",
  ip: "IP settings",
  no: "undo a command",
  interface: "pick a port",
  switchport: "what this port is for",
  trunk: "carries many VLANs",
  access: "one VLAN, for computers",
  "spanning-tree": "loop protection",
  router: "routing protocols",
  nat: "hide private addresses",
  dhcp: "hand out addresses",
  clear: "forget something",
  mac: "MAC addresses",
  copy: "copy a config",
  "access-list": "rules for what gets through",
  allowed: "which VLANs may use it",
};

const { list: BOTH, on: both } = table<IosShell>();
const { list: ONLY_ROUTER, on: router } = table<IosShell>();
const { list: ONLY_SWITCH, on: sw } = table<IosShell>();

const LOOK = "user priv";
const CONFIG = "config if sub vlan rip pool";
const say = (s: IosShell, t: string) => s.print(t);
const oops = (s: IosShell, t: string) => s.print(`% ${t}`, "err");
/** a config command that worked. nothing to print, that's how these boxes say yes */
const ok = (s: IosShell) => s.onConfig();

// ---- moving around ----

both("user", "enable", "become the boss", (s) => {
  s.mode = "priv";
});
both("priv", "enable", "you already did", () => {});
both("priv", "disable", "back to just looking", (s) => {
  s.mode = "user";
});
both("priv", "configure [terminal]", "start changing things", (s) => {
  s.mode = "config";
  s.print("Type exit to go one step back, end to leave.", "dim");
});
both("user priv", "exit", "leave", (s) => {
  s.mode = "user";
});
both("config", "exit", "back", (s) => {
  s.mode = "priv";
});
both("if sub vlan rip pool", "exit", "back to config", (s) => {
  s.mode = "config";
});
both(CONFIG, "end", "leave config mode", (s) => {
  s.mode = "priv";
});
both(CONFIG, "do <line:rest>", "run a normal command from here", (s, a) => {
  const { mode } = s;
  s.mode = "priv";
  s.exec(a.line);
  s.mode = mode;
});
both("priv", "copy running-config startup-config", "save", (s) =>
  s.print("Saved. It would survive a power cut now.", "good"),
);
both("priv", "write [memory]", "save, short version", (s) => s.print("Saved.", "good"));
both("priv", "reload", "turn it off and on again", (s) => {
  s.print("Turning it off and on again...", "dim");
  if (s.dev instanceof Switch) s.dev.macs.clear();
  else s.dev.forget();
  s.mode = "user";
});

// ---- looking ----

both("user priv", "show version", "what is this thing", (s) => {
  const min = Math.floor(s.dev.world.now / 60_000);
  say(
    s,
    `Cablesalad ${s.dev.kind}, ${s.dev.ports.length} ports\nup for ${min} minute${min === 1 ? "" : "s"}, still no fan noise`,
  );
});
both("priv", "show running-config", "the whole config", (s) => {
  const lines = configOf(s.dev);
  say(s, ["!", ...lines.flatMap((l, i) => (i && !l.startsWith(" ") ? ["!", l] : [l])), "!", "end"].join("\n"));
});
both("user", "show running-config", "needs enable", (s) => oops(s, "Type enable first."));
both(LOOK, "show lldp neighbors", "what is plugged in where", neighbors);
both(LOOK, "show cdp neighbors", "same thing, other name", neighbors);

function neighbors(s: IosShell) {
  const rows = s.dev.ports.flatMap((p) =>
    p.other && p.live ? [[p.name, p.other.dev.name, p.other.name, p.other.dev.kind]] : [],
  );
  say(s, rows.length ? columns([["Port", "Neighbor", "Their port", "Kind"], ...rows]) : "Nobody's there.");
}

both(LOOK, "ping <to:ip>", "say hi to an address", (s, a) => {
  if (!(s.dev instanceof Router)) {
    oops(s, "This switch has no IP address, it only moves frames. Try from a computer.");
    return;
  }
  say(s, `Sending 5 pings to ${showIp(a.to)}`);
  let marks = "";
  s.running = ping(
    s.dev,
    a.to,
    { count: 5, gap: 60 },
    (r) => {
      marks += r.ok ? "!" : r.from ? "U" : ".";
      if (r.text.startsWith("Can't")) s.print(r.text, "err");
    },
    (got, sent) => {
      s.running = null;
      s.print(`${marks}\n${got} of ${sent} came back`, got ? "good" : "bad");
    },
  );
});
router(LOOK, "traceroute <to:ip>", "every router on the way", (s, a) => {
  say(s, `On the way to ${showIp(a.to)}`);
  s.running = trace(
    s.router,
    a.to,
    (n, r) =>
      s.print(
        `${String(n).padStart(3)}  ${r.from ? `${showIp(r.from).padEnd(16)} ${r.ms.toFixed(0)} ms` : r.text || "*"}`,
      ),
    () => {
      s.running = null;
    },
  );
});

const upDown = (s: Router, i: Iface) => {
  const parent = i.port.shut || i.shut;
  return [parent ? "admin down" : i.port.link ? "up" : "down", s.isUp(i) ? "up" : "down"];
};

router(LOOK, "show ip interface brief", "addresses and which ports are up", (s) => {
  const rows = s.router.ifaces.map((i) => [i.name, i.ip ? showIp(i.ip) : "unassigned", ...upDown(s.router, i)]);
  say(s, columns([["Interface", "IP address", "Status", "Protocol"], ...rows]));
});
router(LOOK, "show interfaces [<name:iface>]", "details of a port", (s, a) => {
  const list = a.name ? s.router.ifaces.filter((i) => i.name === a.name) : s.router.ifaces;
  if (!list.length) oops(s, `There is no ${a.name} here.`);
  for (const i of list) {
    const [st, proto] = upDown(s.router, i);
    const far = i.port.other;
    say(
      s,
      `${i.name} is ${st}, line protocol is ${proto}\n  MAC ${i.port.mac}${i.tag !== null && i.tag > 0 ? `, VLAN ${i.tag}` : ""}\n  ${i.ip ? `IP ${showIp(i.ip)}/${i.bits}` : "no IP address"}\n  ${far ? `cable goes to ${far.dev.name} ${far.name}` : "no cable"}`,
    );
  }
});
router(LOOK, "show ip route", "the routing table", (s) => {
  const r = s.router;
  const all = r.routes().sort((a, b) => a.net - b.net || a.bits - b.bits);
  const best = all.filter((x) => r.lookup(x.net) === x || same(r.lookup(x.net), x));
  if (!best.length) {
    say(s, "Empty. No interface with an address is up.");
    return;
  }
  const code = { connected: "C", static: "S", rip: "R", gateway: "S" };
  const rows = best.map((x) => {
    const star = x.bits === 0 ? "*" : "";
    const how =
      x.from === "connected"
        ? `directly connected, ${x.iface.name}`
        : `[${x.from === "rip" ? 120 : 1}/${x.cost}] via ${showIp(x.via ?? 0)}, ${x.iface.name}`;
    return [code[x.from] + star, showNet(x.net, x.bits), how];
  });
  s.print("C connected, S static, R rip, * default", "dim");
  say(s, columns(rows));
});

const same = (a: ReturnType<Router["lookup"]>, b: NonNullable<ReturnType<Router["lookup"]>>) =>
  !!a && a.net === b.net && a.bits === b.bits && a.via === b.via && a.from === b.from;

router(LOOK, "show [ip] arp", "which MAC has which IP", (s) => {
  const rows = [...s.router.arp].map(([a, e]) => [showIp(a), e.mac, e.iface.name]);
  say(s, rows.length ? columns([["Address", "MAC", "Interface"], ...rows]) : "Empty. Nobody talked yet.");
});
router(LOOK, "show access-lists", "rules and how often they matched", (s) => {
  const { acls } = s.router;
  if (!acls.size) say(s, "No access lists.");
  for (const [n, rules] of acls) {
    say(s, `Access list ${n}`);
    say(
      s,
      rules
        .map((r, i) => `  ${i + 1}. ${showRule(r, isStandard(n))}${r.hits ? `  (${r.hits} matches)` : ""}`)
        .join("\n"),
    );
  }
});
router(LOOK, "show ip nat translations", "who is hiding behind which port", (s) => {
  const rows = s.router.nat.table.map((e) => [
    e.proto,
    `${showIp(e.outIp)}:${e.outPort}`,
    `${showIp(e.inIp)}:${e.inPort}`,
  ]);
  say(s, rows.length ? columns([["", "Outside", "Inside"], ...rows]) : "Nothing translated yet.");
});
router(LOOK, "show ip dhcp binding", "addresses you gave away", (s) => {
  const rows = [...s.router.dhcpd.leases].map(([mac, l]) => [showIp(l.ip), mac, l.pool]);
  say(s, rows.length ? columns([["Address", "MAC", "Pool"], ...rows]) : "Nobody asked for an address yet.");
});

sw(LOOK, "show mac address-table", "which MAC is behind which port", (s) => {
  const rows = [...s.sw.macs.values()].map((m) => [String(m.vlan), m.mac, m.port.name]);
  say(s, rows.length ? columns([["VLAN", "MAC", "Port"], ...rows]) : "Empty. It learns when someone talks.");
});
sw(LOOK, "show vlan [brief]", "VLANs and their ports", (s) => {
  const rows = [...s.sw.vlans]
    .sort((a, b) => a[0] - b[0])
    .map(([id, name]) => {
      const ports = s.sw.ports.filter((p) => s.sw.cfg[p.n].mode === "access" && s.sw.cfg[p.n].vlan === id);
      return [String(id), name, ports.map((p) => p.name).join(", ")];
    });
  say(s, columns([["VLAN", "Name", "Ports"], ...rows]));
  if (s.sw.cfg.some((c) => c.mode === "trunk"))
    s.print("Trunks aren't in this list, see: show interfaces trunk", "dim");
});
sw(LOOK, "show interfaces [status]", "every port in one table", (s) => {
  const rows = s.sw.ports.map((p) => {
    const c = s.sw.cfg[p.n];
    const st = p.shut ? "disabled" : p.live ? "connected" : "not connected";
    return [p.name, c.text ?? "", st, c.mode === "trunk" ? "trunk" : String(c.vlan), p.other?.dev.name ?? ""];
  });
  say(s, columns([["Port", "Name", "Status", "VLAN", "Neighbor"], ...rows]));
});
sw(LOOK, "show interfaces trunk", "only the trunks", (s) => {
  const rows = s.sw.ports
    .filter((p) => s.sw.cfg[p.n].mode === "trunk")
    .map((p) => {
      const c = s.sw.cfg[p.n];
      return [
        p.name,
        p.live ? "trunking" : "down",
        String(c.native),
        c.allowed === "all" ? "all" : shortList(c.allowed),
      ];
    });
  say(s, rows.length ? columns([["Port", "Status", "Native", "Allowed"], ...rows]) : "No trunks here.");
});
sw(LOOK, "show spanning-tree", "who blocks what", (s) => {
  if (!s.sw.stpOn) {
    s.print("Spanning tree is off. Hope you don't have loops.", "bad");
    return;
  }
  const r = s.sw.rootBridge;
  say(s, `Root   ${r.prio}  ${r.mac}${s.sw.isRoot ? "   (that's this switch)" : `   cost ${s.sw.rootCost}`}`);
  say(s, `This   ${s.sw.prio}  ${s.sw.bridge.mac}`);
  const rows = s.sw.ports.filter((p) => p.live).map((p) => [p.name, s.sw.stp[p.n].role, s.sw.stp[p.n].state]);
  if (rows.length) say(s, columns([["Port", "Role", "State"], ...rows]));
});
sw("priv", "clear mac address-table", "forget all of it", (s) => {
  s.sw.macs.clear();
});
router("priv", "clear arp", "forget who has which IP", (s) => s.router.forget());
router("priv", "clear ip nat translation", "forget translations", (s) => {
  s.router.nat.table.length = 0;
  s.router.refreshForwards();
});

// ---- changing: both ----

both("config", "hostname <name:word>", "give it a name", (s, a) => {
  if (!/^[a-z][\w-]{0,15}$/i.test(a.name)) {
    oops(s, "Names start with a letter, no spaces, 16 characters max.");
    return;
  }
  s.dev.name = a.name;
  ok(s);
});
both("if", "description <text:rest>", "a note for later", (s, a) => {
  for (const p of s.ports) {
    if (s.dev instanceof Switch) s.dev.cfg[p.n].text = a.text.slice(0, 40);
    else s.dev.phys[p.n].text = a.text.slice(0, 40);
  }
  ok(s);
});
both("if", "shutdown", "turn the port off", (s) => {
  for (const p of s.ports) s.dev.world.setShut(p, true);
  ok(s);
});
both("if", "no shutdown", "turn the port on", (s) => {
  for (const p of s.ports) s.dev.world.setShut(p, false);
  ok(s);
});

// ---- changing: switch ----

sw("config", "interface <name:iface>", "pick a port", (s, a) => {
  const p = s.sw.ports.find((x) => x.name === a.name);
  if (!p) {
    oops(s, `No port called ${a.name}, this switch has f0/1 to f0/${s.sw.ports.length}`);
    return;
  }
  s.ports = [p];
  s.mode = "if";
});
sw("config", "interface range <range:rest>", "a few ports at once", (s, a) => {
  const m = /^([a-z]+ ?\d+\/)(\d+)\s*-\s*(?:[a-z]+ ?\d+\/)?(\d+)$/i.exec(a.range);
  const from = m && ifaceName(m[1] + m[2]);
  const got = from ? s.sw.ports.filter((p) => p.n + 1 >= Number(m[2]) && p.n + 1 <= Number(m[3])) : [];
  if (!got.length) {
    oops(s, "Write it like this: interface range f0/1 - 4");
    return;
  }
  s.ports = got;
  s.mode = "if";
});
sw("config", "vlan <id:vlans>", "make a VLAN", (s, a) => {
  if (a.id === "all") {
    oops(s, "Which number?");
    return;
  }
  for (const id of a.id as number[]) if (!s.sw.vlans.has(id)) s.sw.vlans.set(id, vlanName(id));
  s.vlans = a.id;
  s.mode = "vlan";
  ok(s);
});
sw("vlan", "name <name:word>", "call it something", (s, a) => {
  for (const id of s.vlans) s.sw.vlans.set(id, a.name.slice(0, 20));
  ok(s);
});
sw("config", "no vlan <id:2-4094>", "delete a VLAN", (s, a) => {
  s.sw.vlans.delete(a.id);
  ok(s);
});
const eachPort = (s: IosShell, change: (c: Switch["cfg"][number]) => void) => {
  for (const p of s.ports) {
    change(s.sw.cfg[p.n]);
    for (const [k, m] of s.sw.macs) if (m.port === p) s.sw.macs.delete(k);
  }
  ok(s);
};
sw("if", "switchport mode <mode:access|trunk>", "one VLAN, or all of them", (s, a) =>
  eachPort(s, (c) => {
    c.mode = a.mode;
  }),
);
sw("if", "switchport access vlan <id:1-4094>", "put this port in a VLAN", (s, a) => {
  if (!s.sw.vlans.has(a.id)) {
    s.sw.vlans.set(a.id, vlanName(a.id));
    s.print(`VLAN ${a.id} didn't exist, so I made it.`, "dim");
  }
  eachPort(s, (c) => {
    c.vlan = a.id;
  });
});
sw("if", "no switchport access vlan", "back to VLAN 1", (s) =>
  eachPort(s, (c) => {
    c.vlan = 1;
  }),
);
sw("if", "no switchport mode", "back to a normal port", (s) =>
  eachPort(s, (c) => {
    c.mode = "access";
  }),
);
sw("if", "switchport trunk encapsulation dot1q", "the only kind there is", () => {});
sw("if", "switchport trunk allowed vlan <ids:vlans>", "only let these through", (s, a) =>
  eachPort(s, (c) => {
    c.allowed = a.ids;
  }),
);
sw("if", "switchport trunk allowed vlan add <ids:vlans>", "let more through", (s, a) =>
  eachPort(s, (c) => {
    if (c.allowed !== "all" && a.ids !== "all")
      c.allowed = [...new Set([...c.allowed, ...a.ids])].sort((x, y) => x - y);
  }),
);
sw("if", "switchport trunk allowed vlan remove <ids:vlans>", "let fewer through", (s, a) =>
  eachPort(s, (c) => {
    if (a.ids === "all") return;
    const now = c.allowed === "all" ? [...s.sw.vlans.keys()] : c.allowed;
    c.allowed = now.filter((x) => !a.ids.includes(x));
  }),
);
sw("if", "no switchport trunk allowed vlan", "let everything through", (s) =>
  eachPort(s, (c) => {
    c.allowed = "all";
  }),
);
sw("if", "switchport trunk native vlan <id:1-4094>", "the VLAN without a tag", (s, a) =>
  eachPort(s, (c) => {
    c.native = a.id;
  }),
);
sw("if", "spanning-tree portfast", "skip the waiting", (s) =>
  s.print("Ports with a computer already do that here.", "dim"),
);
sw("config", "no spanning-tree", "live dangerously", (s) => {
  s.sw.setStp(false);
  ok(s);
});
sw("config", "no spanning-tree vlan <id:vlans>", "live dangerously", (s) => {
  s.sw.setStp(false);
  ok(s);
});
sw("config", "spanning-tree", "turn loop protection on", (s) => {
  s.sw.setStp(true);
  ok(s);
});
const setPrio = (s: IosShell, a: Args) => {
  if (a.prio % 4096) {
    oops(s, "It has to be a multiple of 4096. 4096 is a good one if you want to be root.");
    return;
  }
  s.sw.setPrio(a.prio);
  ok(s);
};
sw("config", "spanning-tree priority <prio:0-61440>", "lowest one becomes root", setPrio);
sw("config", "spanning-tree vlan <id:vlans> priority <prio:0-61440>", "lowest one becomes root", setPrio);

// ---- changing: router ----

router("config", "interface <name:iface>", "pick a port, or g0/1.10 for a VLAN", (s, a) => {
  const [port, sub] = (a.name as string).split(".");
  const p = s.router.ports.find((x) => x.name === port);
  if (!p) {
    oops(s, `No port called ${port}, this router has g0/0 to g0/${s.router.ports.length - 1}`);
    return;
  }
  s.ports = [p];
  s.ifaces = [sub ? s.router.addSub(p, Number(sub)) : s.router.phys[p.n]];
  s.mode = sub ? "sub" : "if";
  if (sub) ok(s);
});
router("config", "no interface <name:iface>", "remove a subinterface", (s, a) => {
  if (!s.router.subs.some((x) => x.name === a.name)) {
    oops(s, "You can only delete subinterfaces.");
    return;
  }
  s.router.subs = s.router.subs.filter((x) => x.name !== a.name);
  ok(s);
});
router("sub", "encapsulation dot1q <id:1-4094>", "which VLAN this is for", (s, a) => {
  Object.assign(s.ifaces[0], { tag: a.id, vlan: a.id, native: false });
  ok(s);
});
router("sub", "encapsulation dot1q <id:1-4094> native", "the VLAN that comes without a tag", (s, a) => {
  Object.assign(s.ifaces[0], { tag: null, vlan: a.id, native: true });
  ok(s);
});
router("sub", "shutdown", "turn it off", (s) => {
  s.ifaces[0].shut = true;
  ok(s);
});
router("sub", "no shutdown", "turn it on", (s) => {
  s.ifaces[0].shut = false;
  ok(s);
});
router("sub", "description <text:rest>", "a note for later", (s, a) => {
  s.ifaces[0].text = a.text.slice(0, 40);
  ok(s);
});
router("if sub", "ip address <ip:ip> <bits:mask>", "give it an address", (s, a) => {
  const [i] = s.ifaces;
  if (i.sub && i.tag === -1) {
    oops(s, "Tell it which VLAN first: encapsulation dot1q <vlan>");
    return;
  }
  if (!usable(a.ip, a.bits)) {
    oops(
      s,
      `${showIp(a.ip)}/${a.bits} is ${a.ip === netOf(a.ip, a.bits) ? "the network itself" : "a broadcast address"}, you can't use that one.`,
    );
    return;
  }
  const other = s.router.overlaps(i, a.ip, a.bits);
  if (other) {
    oops(
      s,
      `${showNet(a.ip, a.bits)} overlaps with ${other.name} (${showNet(other.ip, other.bits)}). Every interface needs its own network.`,
    );
    return;
  }
  i.ip = a.ip;
  i.bits = a.bits;
  s.router.forget();
  s.router.refreshForwards();
  s.router.rip.poke();
  ok(s);
});
router("if sub", "no ip address", "take it away", (s) => {
  s.ifaces[0].ip = 0;
  s.router.forget();
  s.router.refreshForwards();
  ok(s);
});
router("if sub", "ip helper-address <to:ip>", "pass DHCP questions to a server", (s, a) => {
  s.ifaces[0].helper = a.to;
  ok(s);
});
router("if sub", "no ip helper-address [<to:ip>]", "stop passing DHCP on", (s) => {
  s.ifaces[0].helper = undefined;
  ok(s);
});
router("if sub", "ip access-group <n:1-199> <dir:in|out>", "use an access list here", (s, a) => {
  s.ifaces[0][a.dir === "in" ? "aclIn" : "aclOut"] = a.n;
  if (!s.router.acls.has(a.n)) s.print(`Access list ${a.n} is empty, so this blocks nothing yet.`, "dim");
  ok(s);
});
router("if sub", "no ip access-group <n:1-199> <dir:in|out>", "stop using it", (s, a) => {
  s.ifaces[0][a.dir === "in" ? "aclIn" : "aclOut"] = undefined;
  ok(s);
});
router("if sub", "ip nat <side:inside|outside>", "which side of the NAT this is", (s, a) => {
  s.ifaces[0].nat = a.side;
  ok(s);
});
router("if sub", "no ip nat <side:inside|outside>", "not part of NAT", (s) => {
  s.ifaces[0].nat = undefined;
  ok(s);
});

router("config", "ip routing", "it's a router, it already does", () => {});
router("config", "ip route <net:ip> <bits:mask> <via:ip>", "how to get to a network", (s, a) => {
  if (netOf(a.net, a.bits) !== a.net) {
    oops(s, `With that mask the network would be ${showNet(a.net, a.bits)}`);
    return;
  }
  if (s.router.mine(a.via)) {
    oops(s, "That's this router. The last address is the NEXT router.");
    return;
  }
  const { statics } = s.router;
  if (!statics.some((x) => x.net === a.net && x.bits === a.bits && x.via === a.via))
    statics.push({ net: a.net, bits: a.bits, via: a.via });
  if (!s.router.ifaceTo(a.via))
    s.print(`Noted, but I can't reach ${showIp(a.via)} right now so it does nothing yet.`, "dim");
  ok(s);
});
router("config", "no ip route <net:ip> <bits:mask> [<via:ip>]", "remove a route", (s, a) => {
  s.router.statics = s.router.statics.filter((x) => x.net !== a.net || x.bits !== a.bits || (a.via && x.via !== a.via));
  ok(s);
});

router("config", "router rip", "let routers tell each other", (s) => {
  s.router.rip.turn(true);
  s.mode = "rip";
  ok(s);
});
router("config", "no router rip", "stop talking to other routers", (s) => {
  s.router.rip.turn(false);
  ok(s);
});
router("rip", "version 2", "it's always 2 here", () => {});
router("rip", "no auto-summary", "already off", () => {});
router("rip", "network <net:ip>", "which of my networks to talk about", (s, a) => {
  s.router.rip.addNetwork(a.net);
  ok(s);
});
router("rip", "no network <net:ip>", "stop talking about it", (s, a) => {
  s.router.rip.networks.delete(a.net);
  ok(s);
});

router("config", "ip dhcp pool <name:word>", "hand out addresses", (s, a) => {
  const old = s.router.pools.get(a.name);
  s.pool = old ?? { name: a.name, net: 0, bits: 24, router: 0, dns: 0 };
  s.router.pools.set(a.name, s.pool);
  s.mode = "pool";
  ok(s);
});
router("config", "no ip dhcp pool <name:word>", "stop doing that", (s, a) => {
  s.router.pools.delete(a.name);
  ok(s);
});
router("pool", "network <net:ip> <bits:mask>", "addresses to give away", (s, a) => {
  if (!s.pool) return;
  s.pool.net = netOf(a.net, a.bits);
  s.pool.bits = a.bits;
  s.router.dhcpd.leases.clear();
  ok(s);
});
router("pool", "default-router <ip:ip>", "the gateway to tell them", (s, a) => {
  if (s.pool) s.pool.router = a.ip;
  ok(s);
});
router("pool", "dns-server <ip:ip>", "the DNS server to tell them", (s, a) => {
  if (s.pool) s.pool.dns = a.ip;
  ok(s);
});
router("config", "ip dhcp excluded-address <from:ip> [<to:ip>]", "never give these away", (s, a) => {
  s.router.excluded.push([a.from, a.to ?? a.from]);
  ok(s);
});
router("config", "no ip dhcp excluded-address <from:ip> [<to:ip>]", "ok, give them away", (s, a) => {
  s.router.excluded = s.router.excluded.filter(([f]) => f !== a.from);
  ok(s);
});

router(
  "config",
  "ip nat inside source list <acl:1-199> interface <name:iface> [overload]",
  "share one public address",
  (s, a) => {
    if (!s.router.iface(a.name)) {
      oops(s, `There is no ${a.name} here.`);
      return;
    }
    s.router.natRule = { acl: a.acl, iface: a.name };
    if (!s.router.acls.has(a.acl))
      s.print(`Access list ${a.acl} doesn't exist yet, it decides who gets translated.`, "dim");
    ok(s);
  },
);
router(
  "config",
  "no ip nat inside source list <acl:1-199> [interface <name:iface>] [overload]",
  "stop sharing",
  (s) => {
    s.router.natRule = null;
    ok(s);
  },
);
router(
  "config",
  "ip nat inside source static <proto:tcp|udp> <in:ip> <inPort:1-65535> interface <name:iface> <port:1-65535>",
  "open a port to the inside",
  (s, a) => {
    s.router.forwards.push({ proto: a.proto, inIp: a.in, inPort: a.inPort, iface: a.name, outPort: a.port });
    s.router.refreshForwards();
    ok(s);
  },
);
router(
  "config",
  "no ip nat inside source static <proto:tcp|udp> <in:ip> <inPort:1-65535> [interface <name:iface>] [<port:1-65535>]",
  "close it again",
  (s, a) => {
    s.router.forwards = s.router.forwards.filter(
      (f) => f.proto !== a.proto || f.inIp !== a.in || f.inPort !== a.inPort,
    );
    s.router.refreshForwards();
    ok(s);
  },
);

router("config", "access-list <n:1-199> <what:permit|deny> <rule:rest>", "add a rule at the end", (s, a) => {
  const r = readRule(a.n, a.what === "permit", a.rule);
  if (typeof r === "string") {
    oops(s, r);
    return;
  }
  s.router.acls.set(a.n, [...(s.router.acls.get(a.n) ?? []), r]);
  ok(s);
});
router("config", "no access-list <n:1-199>", "delete the whole list", (s, a) => {
  s.router.acls.delete(a.n);
  ok(s);
});
router("config", "no access-list <n:1-199> <rule:rest>", "there's a catch", (s, a) => {
  s.router.acls.delete(a.n);
  s.print(`Careful, that deletes the whole list ${a.n}, not only one rule. It's gone now.`, "bad");
  ok(s);
});

/** "tcp any host 10.0.0.5 eq 80" -> a rule, or a sentence about what's wrong */
export function readRule(n: number, permit: boolean, text: string): Rule | string {
  const w = text.toLowerCase().split(/\s+/);
  const take = () => w.shift() ?? "";
  const net = (): Net | string => {
    const x = take();
    if (x === "any") return ANY;
    const host = x === "host";
    const s = host ? take() : x;
    const a = parseIp(s);
    if (a === null) return `"${s || "nothing"}" is not an address. Use any, host 10.0.0.5 or 10.0.0.0 0.0.0.255`;
    if (host) return { ip: a, wild: 0 };
    const wild: Ip | null = w[0] === undefined ? null : parseIp(w[0]);
    if (wild === null)
      return isStandard(n)
        ? { ip: a, wild: 0 }
        : `${s} needs a wildcard after it, like 0.0.0.255. For one address write host ${s}`;
    take();
    if (wild === maskOf(24) || wild === maskOf(16) || wild === maskOf(8)) {
      return `That's a mask, access lists want it upside down: ${showIp(~wild >>> 0)}`;
    }
    return { ip: (a & ~wild) >>> 0, wild };
  };
  const port = (): PortMatch | undefined | string => {
    if (!/^(eq|neq|gt|lt|range)$/.test(w[0] ?? "")) return undefined;
    const op = take() as PortMatch["op"];
    const num = () => {
      const x = take();
      return PORT_NAMES[x] ?? (/^\d+$/.test(x) ? Number(x) : Number.NaN);
    };
    const a = num();
    const b = op === "range" ? num() : undefined;
    return Number.isNaN(a) || Number.isNaN(b ?? 0) ? "Which port? A number, or www or domain" : { op, a, b };
  };

  const std = isStandard(n);
  let proto: Rule["proto"] = "ip";
  if (std && /^(ip|tcp|udp|icmp)$/.test(w[0]))
    return `Lists 1 to 99 only look at the source address. For ${w[0]} use a list from 100 up.`;
  if (!std) {
    const p = take();
    if (!/^(ip|tcp|udp|icmp)$/.test(p)) return `Start with ip, tcp, udp or icmp, not "${p}"`;
    proto = p as Rule["proto"];
  }
  const src = net();
  if (typeof src === "string") return src;
  const r: Rule = { permit, proto, src, dst: ANY, hits: 0 };
  if (!std) {
    const sport = port();
    if (typeof sport === "string") return sport;
    const dst = net();
    if (typeof dst === "string") return dst;
    const dport = port();
    if (typeof dport === "string") return dport;
    if ((sport || dport) && proto !== "tcp" && proto !== "udp") return `${proto} has no ports, use tcp or udp`;
    Object.assign(r, { sport, dst, dport });
    if (w[0] === "established" && proto === "tcp") {
      take();
      r.established = true;
    } else if (proto === "icmp" && (w[0] === "echo" || w[0] === "echo-reply")) r.icmp = take() as "echo" | "echo-reply";
  }
  return w.length ? `I don't know what to do with "${w.join(" ")}" at the end` : r;
}

const ROUTER = [...BOTH, ...ONLY_ROUTER];
const SWITCH = [...BOTH, ...ONLY_SWITCH];
