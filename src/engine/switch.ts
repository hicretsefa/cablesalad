import { isGroup, type Mac } from "./addr.ts";
import type { Bpdu, BridgeId, Frame } from "./packet.ts";
import { Device, type Port, type World } from "./world.ts";

export type SwitchPortCfg = {
  mode: "access" | "trunk";
  vlan: number; // access mode
  allowed: number[] | "all"; // trunk mode
  native: number;
  text?: string;
};

export type Role = "root" | "designated" | "blocked" | "edge" | "off";
export type State = "blocking" | "learning" | "forwarding";
type Config = Extract<Bpdu, { type: "config" }>;
type Stp = { role: Role; state: State; info: Config | null; heardAt: number; since: number };

export const PORTS = 8;
const STP_MAC = "01:80:c2:00:00:00";
const COST = 4;
// real spanning tree takes 30 to 50 seconds. nobody has time for that here
const HELLO = 2000;
const MAX_AGE = 6500;
const LEARN = 2000;
const FORGET = 300_000;
const MAX_COST = COST * 20;

const cmpId = (a: BridgeId, b: BridgeId) => a.prio - b.prio || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0);

/** negative = a is the better offer */
const cmp = (a: Omit<Config, "is" | "type" | "tc">, b: Omit<Config, "is" | "type" | "tc">) =>
  cmpId(a.root, b.root) || a.cost - b.cost || cmpId(a.bridge, b.bridge) || a.port - b.port;

export class Switch extends Device {
  readonly cfg: SwitchPortCfg[];
  readonly vlans = new Map<number, string>([[1, "default"]]);
  readonly macs = new Map<string, { port: Port; vlan: number; mac: Mac; at: number }>();
  readonly stp: Stp[];
  stpOn = true;
  prio = 32768;

  private best: { root: BridgeId; cost: number };
  private rootPort: Port | null = null;
  private changeUntil = 0;

  constructor(world: World, id: string) {
    super(
      world,
      id,
      "switch",
      Array.from({ length: PORTS }, (_, i) => `f0/${i + 1}`),
    );
    this.cfg = this.ports.map(() => ({ mode: "access", vlan: 1, allowed: "all", native: 1 }));
    this.stp = this.ports.map(() => ({ role: "off", state: "blocking", info: null, heardAt: 0, since: 0 }));
    this.best = { root: this.bridge, cost: 0 };
  }

  get bridge(): BridgeId {
    return { prio: this.prio, mac: this.ports[0].mac.replace(/..$/, "00") };
  }

  get rootBridge(): BridgeId {
    return this.best.root;
  }

  get isRoot(): boolean {
    return cmpId(this.best.root, this.bridge) === 0;
  }

  get rootCost(): number {
    return this.best.cost;
  }

  start() {
    const tick = () => {
      if (this.gone) return;
      if (this.stpOn) {
        const old = this.stp.some((s) => s.info && this.world.now - s.heardAt > MAX_AGE);
        if (old) this.elect();
        if (this.isRoot) this.shout();
      }
      for (const [k, m] of this.macs) if (this.world.now - m.at > FORGET) this.macs.delete(k);
      this.world.in(HELLO, tick);
    };
    this.world.in(this.world.int(HELLO), tick);
  }

  hear(port: Port, frame: Frame) {
    if (frame.body.is === "stp" && this.stpOn) {
      this.hearBpdu(port, frame.body);
      return;
    }
    const vlan = this.enter(port, frame);
    if (vlan === null) return;
    const { state } = this.stp[port.n];
    if (this.stpOn && state === "blocking") return;
    if (!isGroup(frame.src)) {
      this.macs.set(`${vlan}/${frame.src}`, { port, vlan, mac: frame.src, at: this.world.now });
    }
    if (this.stpOn && state === "learning") return;

    const known = isGroup(frame.dst) ? undefined : this.macs.get(`${vlan}/${frame.dst}`);
    if (known?.port.live) {
      if (known.port !== port) this.leave(known.port, frame, vlan);
      return;
    }
    for (const p of this.ports) if (p !== port && p.live && this.carries(p, vlan)) this.leave(p, frame, vlan);
  }

  /** which vlan does this frame belong to? null = it doesnt get in */
  private enter(port: Port, frame: Frame): number | null {
    const c = this.cfg[port.n];
    const chat = frame.body.is === "stp";
    const no = (why: string, tip?: string) => {
      if (!chat) this.world.died(this, frame, why, tip);
      return null;
    };
    if (c.mode === "access") {
      if (frame.vlan !== undefined && frame.vlan !== c.vlan) {
        return no(
          `${port.name} is a normal port but this frame has a VLAN ${frame.vlan} tag on it`,
          "The other end is probably a trunk. Both ends need the same mode.",
        );
      }
      return this.exists(c.vlan) ? c.vlan : no(`${port.name} is in VLAN ${c.vlan}, which doesn't exist on this switch`);
    }
    const vlan = frame.vlan ?? c.native;
    if (!this.exists(vlan)) return no(`never heard of VLAN ${vlan}`, `Create it here first: vlan ${vlan}`);
    if (!this.allows(c, vlan)) {
      return no(`${port.name} doesn't let VLAN ${vlan} through`, "Check the allowed list of this trunk.");
    }
    return vlan;
  }

  private leave(port: Port, frame: Frame, vlan: number) {
    if (this.stpOn && this.stp[port.n].state !== "forwarding") return;
    const c = this.cfg[port.n];
    const tag = c.mode === "trunk" && vlan !== c.native ? vlan : undefined;
    if (tag === frame.vlan) this.world.send(port, frame);
    else {
      const { vlan: _old, ...bare } = frame;
      this.world.send(port, tag === undefined ? bare : { ...bare, vlan: tag });
    }
  }

  exists(vlan: number): boolean {
    return this.vlans.has(vlan);
  }

  allows(c: SwitchPortCfg, vlan: number): boolean {
    return c.allowed === "all" || c.allowed.includes(vlan);
  }

  carries(port: Port, vlan: number): boolean {
    const c = this.cfg[port.n];
    return c.mode === "access" ? c.vlan === vlan : this.allows(c, vlan);
  }

  // ---- spanning tree ----

  /** a cable to a computer or router cant make a loop, so those skip the waiting (portfast, basically) */
  private isEdge(port: Port): boolean {
    const far = port.other?.dev.kind;
    return far !== "switch" && far !== "hub";
  }

  wired(port: Port) {
    const s = this.stp[port.n];
    const was = s.state;
    s.info = null;
    s.role = "off";
    s.state = "blocking";
    for (const [k, m] of this.macs) if (m.port === port) this.macs.delete(k);
    if (port.live && this.stpOn && this.isEdge(port)) {
      s.role = "edge";
      s.state = "forwarding";
      return;
    }
    if (this.stpOn) {
      if (was === "forwarding" && !port.live) this.changed();
      this.elect();
      this.shout();
    }
  }

  setStp(on: boolean) {
    if (this.stpOn === on) return;
    this.stpOn = on;
    this.best = { root: this.bridge, cost: 0 };
    for (const p of this.ports) this.wired(p);
  }

  setPrio(prio: number) {
    this.prio = prio;
    if (!this.stpOn) return;
    this.elect();
    this.shout();
  }

  private hearBpdu(port: Port, b: Bpdu) {
    const s = this.stp[port.n];
    if (!port.live) return;
    if (s.role === "edge") {
      s.role = "designated"; // so there was a switch hiding behind this port
    }
    if (b.type === "tcn") {
      this.changed();
      return;
    }
    // two switches on the same hub: only the better one counts
    if (s.info && cmpId(s.info.bridge, b.bridge) !== 0 && cmp(s.info, b) < 0) return;
    if (cmp(b, this.offer(port)) < 0) {
      s.info = b;
      s.heardAt = this.world.now;
      this.elect();
      if (port === this.rootPort) {
        if (b.tc) this.macs.clear();
        this.shout(b.tc); // pass the good news down the tree
      }
    } else {
      // they're offering something worse than what i have. forget them and tell them about mine
      if (s.info && cmpId(s.info.bridge, b.bridge) === 0) {
        s.info = null;
        this.elect();
      }
      if (this.stp[port.n].role === "designated") this.tell(port, this.world.now < this.changeUntil);
    }
  }

  private offer(port: Port) {
    return { root: this.best.root, cost: this.best.cost, bridge: this.bridge, port: port.n + 1 };
  }

  private elect() {
    const now = this.world.now;
    const me = this.bridge;
    let root = me;
    let cost = 0;
    let via: { port: Port; offer: Omit<Config, "is" | "type" | "tc"> } | null = null;
    for (const p of this.ports) {
      const s = this.stp[p.n];
      if (s.info && (!p.live || now - s.heardAt > MAX_AGE)) s.info = null;
      if (!s.info || cmpId(s.info.root, me) >= 0 || cmpId(s.info.bridge, me) === 0) continue;
      if (s.info.cost > MAX_COST) continue; // old rumours about a dead root go round and round and get more expensive
      const offer = { ...s.info, cost: s.info.cost + COST };
      if (!via || cmp(offer, via.offer) < 0) via = { port: p, offer };
    }
    if (via) {
      root = via.offer.root;
      cost = via.offer.cost;
    }
    this.best = { root, cost };
    this.rootPort = via?.port ?? null;

    for (const p of this.ports) {
      const s = this.stp[p.n];
      if (!p.live) {
        s.role = "off";
        s.state = "blocking";
        continue;
      }
      if (s.role === "edge") continue;
      const wins = p === this.rootPort || !s.info || cmp(this.offer(p), s.info) < 0;
      s.role = p === this.rootPort ? "root" : wins ? "designated" : "blocked";
      if (!wins) {
        s.state = "blocking";
        for (const [k, m] of this.macs) if (m.port === p) this.macs.delete(k);
      } else if (s.state === "blocking") {
        s.state = "learning";
        const since = this.world.now + this.world.random() / 1000; // a bit of random so an old timer cant mistake itself for this one
        s.since = since;
        this.world.in(LEARN, () => {
          if (s.since !== since || s.state !== "learning" || this.gone || !this.stpOn) return;
          s.state = "forwarding";
          this.changed();
        });
      }
    }
  }

  /** something moved. the root has to know, because only the root can tell everyone to forget their macs */
  private changed() {
    this.macs.clear();
    if (this.isRoot) {
      this.changeUntil = this.world.now + HELLO * 2;
      this.shout();
    } else if (this.rootPort) {
      this.world.send(this.rootPort, this.frame(this.rootPort, { is: "stp", type: "tcn" }));
    }
  }

  private shout(tc = false) {
    for (const p of this.ports) if (p.live && this.stp[p.n].role === "designated") this.tell(p, tc);
  }

  private tell(port: Port, tc: boolean) {
    const change = tc || (this.isRoot && this.world.now < this.changeUntil);
    this.world.send(port, this.frame(port, { is: "stp", type: "config", ...this.offer(port), tc: change }));
  }

  private frame(port: Port, body: Bpdu): Frame {
    return { trace: this.world.newTrace(), src: port.mac, dst: STP_MAC, body };
  }
}
