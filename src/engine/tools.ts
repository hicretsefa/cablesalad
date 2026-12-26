import { type Ip, parseIp, showIp } from "./addr.ts";
import type { Host } from "./host.ts";
import type { IpNode } from "./ipnode.ts";
import { toBytes, toText } from "./packet.ts";
import type { Conn, Ending } from "./tcp.ts";

// what people actually type on a computer. all of these give back a function that cancels them

export type Cancel = () => void;
export type Reply = { seq: number; ok: boolean; ms: number; ttl: number; from: Ip; text: string };

/** keeps world.waiting right, so the clock knows it can hurry through boring seconds */
function job(node: IpNode, stop: () => void): Cancel {
  node.world.waiting++;
  let over = false;
  return () => {
    if (over) return;
    over = true;
    node.world.waiting--;
    stop();
  };
}

const WHY: Record<number, string> = {
  0: "Destination network unreachable",
  1: "Destination host unreachable",
  3: "Destination port unreachable",
  13: "Blocked by a filter",
};

export function ping(
  node: IpNode,
  dst: Ip,
  o: { count?: number; ttl?: number; wait?: number; gap?: number },
  on: (r: Reply) => void,
  done: (got: number, sent: number) => void,
): Cancel {
  const { world } = node;
  const { count = 4, ttl = 64, wait = 2000, gap = 400 } = o;
  let id = world.int(0xffff) + 1;
  while (node.pings.has(id)) id++;
  let seq = 0;
  let got = 0;
  let sentAt = 0;
  let open = 0;
  const end = job(node, () => node.pings.delete(id));

  const result = (n: number, r: Omit<Reply, "seq" | "ms">) => {
    if (open !== n) return;
    open = 0;
    if (r.ok) got++;
    on({ ...r, seq: n, ms: world.now - sentAt });
    if (n >= count) {
      end();
      done(got, n);
    } else world.in(gap, next);
  };
  const next = () => {
    if (!node.pings.has(id)) return;
    const n = ++seq;
    open = n;
    sentAt = world.now;
    if (!node.ping(dst, id, n, ttl)) {
      const why = node.whyNoRoute(dst);
      world.died(node, null, why);
      result(n, { ok: false, ttl: 0, from: 0, text: `Can't send it. ${node.name} ${why}.` });
      return;
    }
    world.in(wait * 2, () => result(n, { ok: false, ttl: 0, from: 0, text: "Request timed out." }));
  };
  node.pings.set(id, (p, m) => {
    if ("about" in m) {
      const text = m.type === 11 ? "TTL expired in transit" : (WHY[m.code] ?? "Unreachable");
      const old = m.about.body;
      result("seq" in old && old.is === "icmp" ? old.seq : 0, { ok: false, ttl: p.ttl, from: p.src, text: `${text}.` });
    } else result(m.seq, { ok: true, ttl: p.ttl, from: p.src, text: "" });
  });
  next();
  return end;
}

/** ping with a tiny ttl, so every router on the way has to say who they are */
export function trace(node: IpNode, dst: Ip, on: (hop: number, r: Reply) => void, done: (ok: boolean) => void): Cancel {
  let cancel: Cancel = () => {};
  let silent = 0;
  const step = (hop: number) => {
    cancel = ping(
      node,
      dst,
      { count: 1, ttl: hop },
      (r) => {
        on(hop, r);
        silent = r.from ? 0 : silent + 1;
        const over =
          r.ok || (r.from && !r.text.startsWith("TTL")) || silent > 2 || hop >= 16 || r.text.startsWith("Can't");
        if (over) done(r.ok);
        else step(hop + 1);
      },
      () => {},
    );
  };
  step(1);
  return () => cancel();
}

export type Answer = { ip: Ip } | { error: string };

export function lookup(node: Host, name: string, done: (a: Answer) => void): Cancel {
  const { world, dns } = node;
  if (!dns) {
    done({ error: `${node.name} doesn't know any DNS server` });
    return () => {};
  }
  const id = world.int(0xffff);
  let port = 50_000 + world.int(9000);
  while (node.udp.has(port)) port++;
  const end = job(node, () => {
    node.udp.delete(port);
    node.udpErrors.delete(port);
  });
  const finish = (a: Answer) => {
    if (!node.udp.has(port)) return;
    end();
    done(a);
  };
  node.udp.set(port, ({ udp }) => {
    const d = udp.body;
    if (d.is !== "dns" || d.id !== id) return;
    finish(d.answer === null ? { error: `${name}: no such name` } : { ip: d.answer });
  });
  node.udpErrors.set(port, () => finish({ error: `${showIp(dns)} is not a DNS server` }));
  let tries = 0;
  const ask = () => {
    if (!node.udp.has(port)) return;
    if (tries++ === 2) {
      finish({ error: `DNS server ${showIp(dns)} doesn't answer` });
      return;
    }
    if (!node.sendUdp(dns, port, 53, { is: "dns", id, reply: false, name, answer: null })) {
      const why = node.whyNoRoute(dns);
      world.died(node, null, why);
      finish({ error: `can't reach the DNS server, ${node.name} ${why}` });
      return;
    }
    world.in(5000, ask);
  };
  ask();
  return end;
}

export type Page = { ok: true; status: number; body: string; ip: Ip } | { ok: false; error: string };

const ENDINGS: Record<Ending, string> = {
  done: "the connection closed without an answer",
  refused: "connection refused, there's no website on that machine",
  reset: "the connection was reset",
  timeout: "connection timed out",
  unreachable: "can't get there, somebody on the way sent it back",
};

export function openPage(node: Host, url: string, done: (p: Page) => void): Cancel {
  const m = /^(?:http:\/\/)?([^/:\s]+)(?::(\d+))?(\/\S*)?$/i.exec(url.trim());
  if (!m) {
    done({ ok: false, error: `"${url}" doesn't look like an address` });
    return () => {};
  }
  const [, host, port = "80", path = "/"] = m;
  let cancel: Cancel = () => {};
  const go = (ip: Ip) => {
    const src = node.lookup(ip);
    if (!src && !node.mine(ip)) {
      const why = node.whyNoRoute(ip);
      node.world.died(node, null, why);
      done({ ok: false, error: `${node.name} ${why}` });
      return;
    }
    let got = "";
    let conn: Conn | null = null;
    const end = job(node, () => conn?.finish("done"));
    cancel = end;
    let over = false;
    conn = node.tcp.connect(ip, Number(port), {
      open: () => {
        const req = `GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: cablesalad\r\nAccept: text/html\r\n\r\n`;
        conn?.write(toBytes(req));
      },
      data: (chunk) => {
        got += toText(chunk);
      },
      end: (why) => {
        if (over) return;
        over = true;
        end();
        const r = /^HTTP\/1\.1 (\d+)[\s\S]*?\r\n\r\n([\s\S]*)$/.exec(got);
        done(r ? { ok: true, status: Number(r[1]), body: r[2], ip } : { ok: false, error: ENDINGS[why] });
      },
    });
  };
  const ip = parseIp(host);
  if (ip !== null) go(ip);
  else cancel = lookup(node, host, (a) => ("ip" in a ? go(a.ip) : done({ ok: false, error: a.error })));
  return () => cancel();
}
