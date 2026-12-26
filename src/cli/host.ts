import { type Ip, netOf, parseIp, sameNet, showIp, showNet, usable } from "../engine/addr.ts";
import type { Host } from "../engine/host.ts";
import { lookup, openPage, ping, trace } from "../engine/tools.ts";
import type { Command } from "./grammar.ts";
import { columns, Shell, table } from "./shell.ts";

export class HostShell extends Shell<Host> {
  get prompt(): string {
    return `${this.dev.name}:~$`;
  }

  protected lists(): Command<HostShell>[][] {
    return [this.dev.kind === "server" ? [...PC, ...SERVER] : PC];
  }

  protected known() {
    const hints = {
      ip: "address settings",
      service: "things this server does",
      ipconfig: "show my address",
      no: "turn something off",
    };
    return { hints };
  }

  /** a name or an address. names go to the dns server first */
  private find(target: string, go: (ip: Ip) => void) {
    const a = parseIp(target);
    if (a !== null) {
      go(a);
      return;
    }
    if (/^\d+(\.\d+)+$/.test(target)) {
      this.print(`${target} is not an IP address, every part goes up to 255`, "err");
      return;
    }
    this.running = lookup(this.dev, target, (r) => {
      this.running = null;
      if ("ip" in r) go(r.ip);
      else this.print(r.error, "bad");
    });
  }

  ping(target: string, count: number) {
    this.find(target, (ip) => {
      this.print(`Pinging ${target === showIp(ip) ? target : `${target} [${showIp(ip)}]`}`);
      this.running = ping(
        this.dev,
        ip,
        { count },
        (r) => {
          if (r.ok) this.print(`Reply from ${showIp(r.from)}: time=${Math.max(1, Math.round(r.ms))}ms TTL=${r.ttl}`);
          else this.print(r.from ? `Reply from ${showIp(r.from)}: ${r.text}` : r.text, "bad");
        },
        (got, sent) => {
          this.running = null;
          const lost = sent - got;
          this.print(`Sent ${sent}, got ${got} back${lost ? `, lost ${lost}` : ""}`, got === sent ? "good" : "bad");
        },
      );
    });
  }

  trace(target: string) {
    this.find(target, (ip) => {
      this.print(`Tracing the way to ${showIp(ip)}`);
      this.running = trace(
        this.dev,
        ip,
        (n, r) => {
          const who = r.from ? showIp(r.from).padEnd(16) : "";
          const note = r.ok || r.text.startsWith("TTL") ? "" : r.text;
          this.print(`${String(n).padStart(3)}  ${who}${r.from ? `${Math.max(1, Math.round(r.ms))} ms  ` : ""}${note}`);
        },
        (ok) => {
          this.running = null;
          this.print(ok ? "Made it." : "Didn't make it.", ok ? "good" : "bad");
        },
      );
    });
  }

  curl(url: string) {
    this.running = openPage(this.dev, url, (p) => {
      this.running = null;
      if (p.ok) this.print(`${p.status === 200 ? "" : `HTTP ${p.status}\n`}${p.body}`);
      else this.print(`curl: ${p.error}`, "bad");
    });
  }

  renew() {
    this.print("Asking for an address...", "dim");
    this.dev.askDhcp((ok) => {
      const { eth, madeUp } = this.dev;
      if (ok) this.print(`Got ${showIp(eth.ip)}/${eth.bits} from ${showIp(this.dev.leasedFrom)}`, "good");
      else if (madeUp) this.print(`Nobody answered, so I made one up: ${showIp(eth.ip)}. It won't get you far.`, "bad");
      else this.print("There's no cable.", "bad");
    });
    this.onConfig();
  }

  show() {
    const { eth, gateway, dns, dhcp, leasedFrom, madeUp } = this.dev;
    const how = !dhcp
      ? "typed in by hand"
      : madeUp
        ? "made up, no DHCP server answered"
        : leasedFrom
          ? `from ${showIp(leasedFrom)}`
          : "waiting for DHCP";
    this.print(
      columns([
        ["Address", eth.ip ? `${showIp(eth.ip)}/${eth.bits}` : "none"],
        ["Gateway", gateway ? showIp(gateway) : "none"],
        ["DNS", dns ? showIp(dns) : "none"],
        ["MAC", eth.port.mac],
        ["Came", how],
      ]),
    );
  }
}

const { list: PC, on } = table<HostShell>();
const { list: SERVER, on: server } = table<HostShell>();
const X = "x";
const oops = (s: HostShell, t: string) => s.print(t, "err");

on(X, "ping <to:target>", "is it alive?", (s, a) => s.ping(a.to, 4));
on(X, "ping -t <to:target>", "keep going until Ctrl+C", (s, a) => s.ping(a.to, 9999));
on(X, "ping <to:target> -t", "keep going until Ctrl+C", (s, a) => s.ping(a.to, 9999));
on(X, "ping -n <n:1-100> <to:target>", "this many times", (s, a) => s.ping(a.to, a.n));
on(X, "tracert <to:target>", "every router on the way", (s, a) => s.trace(a.to));
on(X, "traceroute <to:target>", "every router on the way", (s, a) => s.trace(a.to));
on(X, "ipconfig [/all]", "show my address", (s) => s.show());
on(X, "ifconfig", "show my address", (s) => s.show());
on(X, "ipconfig /renew", "ask DHCP for a new address", (s) => s.renew());
on(X, "ipconfig /release", "drop my address", (s) => {
  s.dev.setIp(0, 24, 0);
  s.onConfig();
});
on(X, "ip dhcp", "get an address automatically", (s) => s.renew());
on(X, "ip <a:cidr>", "set an address, no gateway", (s, a) => setIp(s, a.a[0], a.a[1], 0));
on(X, "ip <a:cidr> <gw:ip>", "set address and gateway", (s, a) => setIp(s, a.a[0], a.a[1], a.gw));
on(X, "no ip", "remove the address", (s) => {
  s.dev.setIp(0, 24, 0);
  s.onConfig();
});
on(X, "dns <a:ip>", "which DNS server to ask", (s, a) => {
  s.dev.dns = a.a;
  s.onConfig();
});
on(X, "no dns", "forget the DNS server", (s) => {
  s.dev.dns = 0;
  s.onConfig();
});
on(X, "hostname <name:word>", "rename this computer", (s, a) => {
  if (!/^[a-z][\w-]{0,15}$/i.test(a.name)) {
    oops(s, "Names start with a letter, no spaces, 16 characters max.");
    return;
  }
  s.dev.name = a.name;
  s.onConfig();
});
on(X, "arp [-a]", "who did I talk to lately", (s) => {
  const rows = [...s.dev.arp].map(([a, e]) => [showIp(a), e.mac]);
  s.print(rows.length ? columns([["Address", "MAC"], ...rows]) : "Empty. I haven't talked to anyone yet.");
});
on(X, "arp -d", "forget them", (s) => s.dev.forget());
on(X, "nslookup <name:word>", "name to address", (s, a) => {
  s.running = lookup(s.dev, a.name, (r) => {
    s.running = null;
    if ("ip" in r) s.print(`${a.name} is ${showIp(r.ip)}`);
    else s.print(r.error, "bad");
  });
});
on(X, "curl <url:word>", "open a web page", (s, a) => s.curl(a.url));
on(X, "wget <url:word>", "open a web page", (s, a) => s.curl(a.url));
on(X, "netstat", "open connections", (s) => {
  const { tcp, udp } = s.dev;
  const rows = [
    ...[...tcp.listening.keys()].map((p) => ["tcp", String(p), "listening"]),
    ...[...udp.keys()].map((p) => ["udp", String(p), "listening"]),
    ...[...tcp.conns.values()].map((c) => ["tcp", String(c.port), `${c.state} with ${showIp(c.them)}:${c.theirPort}`]),
  ];
  s.print(rows.length ? columns([["", "Port", "State"], ...rows]) : "Nothing open.");
});
on(X, "help", "this list", (s) => s.print(s.help("")));
on(X, "exit", "you can check out any time you like", (s) =>
  s.print("There's nothing outside of this terminal.", "dim"),
);
on(X, "sudo <cmd:rest>", "please", (s) => s.print("You're already root. It's a simulation.", "dim"));

function setIp(s: HostShell, ip: Ip, bits: number, gw: Ip) {
  if (!usable(ip, bits)) {
    const what = ip === netOf(ip, bits) ? "the network itself" : "not usable for a computer";
    oops(s, `${showIp(ip)}/${bits} is ${what}, pick another one.`);
    return;
  }
  s.dev.setIp(ip, bits, gw);
  if (gw && !sameNet(ip, gw, bits)) {
    s.print(`Heads up: the gateway ${showIp(gw)} is outside of ${showNet(ip, bits)}, so it can't be reached.`, "bad");
  }
  s.onConfig();
}

server(X, "service http <text:rest>", "host a page that says this", (s, a) => {
  s.dev.serveWeb(a.text.slice(0, 200));
  s.onConfig();
});
server(X, "no service http", "take the page down", (s) => {
  s.dev.serveWeb(null);
  s.onConfig();
});
server(X, "service dns", "answer name questions", (s) => {
  s.dev.serveDns(true);
  s.onConfig();
});
server(X, "no service dns", "stop answering", (s) => {
  s.dev.serveDns(false);
  s.onConfig();
});
server(X, "record <name:word> <a:ip>", "this name is that address", (s, a) => {
  if (!/^[a-z0-9]([a-z0-9.-]{0,40}[a-z0-9])?$/i.test(a.name)) {
    oops(s, "Letters, numbers, dots and dashes only.");
    return;
  }
  s.dev.records.set(a.name.toLowerCase(), a.a);
  s.onConfig();
});
server(X, "no record <name:word>", "forget a name", (s, a) => {
  s.dev.records.delete(a.name.toLowerCase());
  s.onConfig();
});
server(X, "service dhcp <from:ip> <to:ip> <bits:mask> <gw:ip> <dns:ip>", "hand out addresses", (s, a) => {
  if (a.to < a.from || !sameNet(a.from, a.to, a.bits)) {
    oops(s, "First and last address have to be in the same network, in that order.");
    return;
  }
  s.dev.serveDhcp({
    name: "pool",
    net: netOf(a.from, a.bits),
    bits: a.bits,
    from: a.from,
    to: a.to,
    router: a.gw,
    dns: a.dns,
  });
  s.onConfig();
});
server(X, "no service dhcp", "stop handing out addresses", (s) => {
  s.dev.serveDhcp(null);
  s.onConfig();
});
