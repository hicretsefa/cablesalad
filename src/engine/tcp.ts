import type { Ip } from "./addr.ts";
import type { Timer } from "./heap.ts";
import type { IpNode } from "./ipnode.ts";
import type { Frame, Ipv4, Tcp } from "./packet.ts";

// small but honest tcp: handshake, sequence numbers, acks, resending lost segments and a proper goodbye.
// no congestion control and no window tricks, the pages here are like 300 bytes

const MSS = 1460;
const RESEND = 1000;
const TRIES = 4;
const EMPTY: Uint8Array = new Uint8Array(0);

export type Ending = "done" | "refused" | "reset" | "timeout" | "unreachable";
export type Handlers = { open?(): void; data?(chunk: Uint8Array): void; end?(why: Ending): void };
type State = "syn-sent" | "syn-got" | "open" | "closed";

export class Conn {
  state: State;
  on: Handlers = {};
  private una: number; // oldest byte they havent acked
  private nxt: number;
  private rcv = 0; // next byte we want
  private told = 0; // last ack we sent
  private flying: { seg: Tcp; end: number }[] = [];
  private timer: Timer | null = null;
  private tries = 0;
  private finOut = false;
  private finIn = false;

  constructor(
    private readonly stack: TcpStack,
    readonly me: Ip,
    readonly port: number,
    readonly them: Ip,
    readonly theirPort: number,
    first?: Tcp,
  ) {
    this.una = this.nxt = 1000 + stack.node.world.int(2 ** 30);
    this.state = first ? "syn-got" : "syn-sent";
    if (first) this.rcv = first.seq + 1;
  }

  get key() {
    return `${this.port}/${this.them}/${this.theirPort}`;
  }

  start(): boolean {
    return this.push({ syn: true });
  }

  write(data: Uint8Array, last = false) {
    for (let i = 0; i < data.length || i === 0; i += MSS) {
      const end = i + MSS >= data.length;
      this.push({ psh: end, fin: last && end }, data.subarray(i, i + MSS));
    }
  }

  close() {
    if (this.state === "open" && !this.finOut) this.push({ fin: true });
  }

  private push(flags: Partial<Tcp>, data = EMPTY): boolean {
    const seg: Tcp = {
      is: "tcp",
      sport: this.port,
      dport: this.theirPort,
      seq: this.nxt,
      ack: this.rcv,
      syn: false,
      fin: false,
      rst: false,
      psh: false,
      acks: this.state !== "syn-sent",
      data,
      ...flags,
    };
    const len = data.length + (seg.syn ? 1 : 0) + (seg.fin ? 1 : 0);
    this.nxt += len;
    this.told = this.rcv;
    if (seg.fin) this.finOut = true;
    if (len) {
      this.flying.push({ seg, end: this.nxt });
      if (!this.timer) this.arm();
    }
    return this.stack.send(this, seg);
  }

  private arm() {
    this.timer = this.stack.node.world.in(RESEND * 2 ** this.tries, () => {
      this.timer = null;
      if (!this.flying.length || this.state === "closed") return;
      if (++this.tries >= TRIES) {
        this.finish("timeout");
        return;
      }
      for (const f of this.flying) this.stack.send(this, { ...f.seg, ack: this.rcv });
      this.arm();
    });
  }

  private disarm() {
    if (this.timer) this.timer.fn = null;
    this.timer = null;
  }

  hear(s: Tcp) {
    if (s.rst) {
      this.finish(this.state === "syn-sent" ? "refused" : this.finIn && this.finOut ? "done" : "reset");
      return;
    }
    if (this.state === "syn-sent") {
      if (!s.syn || !s.acks || s.ack !== this.nxt) return;
      this.state = "open";
      this.rcv = s.seq + 1;
      this.acked(s.ack);
      this.push({});
      this.on.open?.();
      return;
    }
    if (s.acks && s.ack > this.una) this.acked(s.ack);
    if (this.state === "syn-got") {
      if (s.syn) {
        for (const f of this.flying) this.stack.send(this, f.seg); // our syn ack got lost
        return;
      }
      if (this.flying.length) return;
      this.state = "open";
      this.on.open?.();
    }
    const len = s.data.length + (s.fin ? 1 : 0) + (s.syn ? 1 : 0);
    if (len) {
      if (s.seq !== this.rcv) {
        this.push({}); // seen it already, or something before it is missing. say what we want
        return;
      }
      this.rcv += len;
      if (s.data.length) this.on.data?.(s.data);
      if (s.fin) {
        this.finIn = true;
        this.close();
      }
      if (this.told !== this.rcv) this.push({});
    }
    if (this.finIn && this.finOut && !this.flying.length) this.finish("done");
  }

  private acked(ack: number) {
    this.una = ack;
    this.flying = this.flying.filter((f) => f.end > ack);
    this.tries = 0;
    this.disarm();
    if (this.flying.length) this.arm();
  }

  finish(why: Ending) {
    if (this.state === "closed") return;
    this.state = "closed";
    this.disarm();
    this.stack.conns.delete(this.key);
    this.on.end?.(why);
  }
}

export class TcpStack {
  readonly conns = new Map<string, Conn>();
  readonly listening = new Map<number, (c: Conn) => void>();
  private nextPort = 49152;

  constructor(readonly node: IpNode) {}

  connect(dst: Ip, port: number, on: Handlers): Conn {
    const src = this.node.mine(dst) ? dst : (this.node.lookup(dst)?.iface.ip ?? 0);
    const c = new Conn(this, src, this.nextPort++, dst, port);
    c.on = on;
    this.conns.set(c.key, c);
    if (!c.start()) c.finish("unreachable");
    return c;
  }

  send(c: Conn, seg: Tcp): boolean {
    return this.node.sendIp(c.them, seg, { src: c.me });
  }

  hear(p: Ipv4, s: Tcp, frame: Frame) {
    const c = this.conns.get(`${s.dport}/${p.src}/${s.sport}`);
    if (c) {
      c.hear(s);
      return;
    }
    const app = this.listening.get(s.dport);
    if (app && s.syn && !s.acks) {
      const conn = new Conn(this, p.dst, s.dport, p.src, s.sport, s);
      this.conns.set(conn.key, conn);
      app(conn);
      conn.start();
      return;
    }
    if (s.rst) return;
    if (s.syn) this.node.world.died(this.node, frame, `nothing is listening on TCP port ${s.dport} here`);
    const len = s.data.length + (s.syn ? 1 : 0) + (s.fin ? 1 : 0);
    const no: Tcp = { ...s, sport: s.dport, dport: s.sport, seq: s.acks ? s.ack : 0, ack: s.seq + len, data: EMPTY };
    this.node.sendIp(p.src, { ...no, syn: false, fin: false, psh: false, rst: true, acks: true }, { src: p.dst });
  }

  unreachable(dst: Ip, sport: number, dport: number) {
    const c = this.conns.get(`${sport}/${dst}/${dport}`);
    if (c && c.state !== "open") c.finish("unreachable");
  }
}
