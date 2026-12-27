import { create } from "zustand";
import { EMPTY, type Lab, LIMIT, load, make, read, save } from "../engine/file.ts";
import { Host } from "../engine/host.ts";
import { Router } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import { type Device, type Kind, type Link, type Port, World } from "../engine/world.ts";
import type { Result } from "../tickets/bench.ts";
import { check } from "../tickets/bench.ts";
import { POCKET, WELCOME } from "../tickets/recipes.ts";
import { idsOf, TICKETS, type Ticket } from "../tickets/tickets.ts";
import { type Tossed, toss as tossLab } from "../tickets/toss.ts";
import { Console } from "./console.ts";
import { drawer } from "./drawer.ts";
import { type P, SIZE } from "./geometry.ts";
import type { Found } from "./share.ts";
import { play } from "./sound.ts";

// the world changes 1000 times per second and react shouldnt care about most of it.
// so the simulation lives out here, and the store only holds what somebody clicked plus two counters:
// rev = the lab itself is different now, beat = something happened in it (a few times per second at most)

export type Picked = { is: "dev"; id: string } | { is: "cable"; id: number } | null;
export type Tab = "setup" | "terminal" | "tables" | "browser";
/** the lab before it got tossed, and the dice. enough to break it the same way again */
export type Dare = { lab: Lab; seed: number };
export type Job = {
  ticket: Ticket;
  results: Result[];
  solved: boolean;
  hints: number;
  began: number;
  /** ms until it was fixed */
  took?: number;
  dare?: Dare;
  broke?: string;
};

type State = {
  rev: number;
  beat: number;
  title: string;
  mat: string;
  stickers: Lab["stickers"];
  picked: Picked;
  tab: Tab;
  job: Job | null;
  /** list of tickets folded out? */
  desk: boolean;
  fixed: string[];
  paused: boolean;
  speed: number;
  chatter: boolean;
  /** packet that is open in the sniffer */
  frame: number | null;
  /** only this cable or device in the sniffer */
  only: string | null;
  paper: boolean;
  toast: { text: string; id: number } | null;
  past: number;
  future: number;
};

/** on a phone the mat is small enough already, so nothing covers it until you ask */
export const small = () => innerWidth <= 760 || innerHeight <= 500;

const saved = drawer.get<{ fixed: string[]; paper: boolean }>("me") ?? { fixed: [], paper: !small() };

export const useLab = create<State>(() => ({
  rev: 0,
  beat: 0,
  title: "",
  mat: "green",
  stickers: [],
  picked: null,
  tab: "setup",
  job: null,
  desk: !small(),
  fixed: Array.isArray(saved.fixed) ? saved.fixed.filter((x) => typeof x === "string") : [],
  paused: false,
  speed: 1,
  chatter: false,
  frame: null,
  only: null,
  paper: saved.paper !== false,
  toast: null,
  past: 0,
  future: 0,
}));

const get = useLab.getState;
export const set = useLab.setState;

export const sim = {
  world: new World(),
  at: new Map<string, P>(),
  consoles: new Map<string, Console>(),
  /** goes up when the whole lab got replaced */
  gen: 0,
};

export const beat = () => set((s) => ({ beat: s.beat + 1 }));

export function say(text: string) {
  set({ toast: { text, id: Date.now() + Math.random() } });
}

// ---- loading, saving, undo ----

const past: string[] = [];
const future: string[] = [];
let now = "";

export function snapshot(): Lab {
  const { title, mat, stickers } = get();
  return save(sim.world, { title, mat, stickers }, (id) => sim.at.get(id) ?? { x: 0, y: 0 });
}

function show(lab: Lab) {
  const { world, errors } = load(lab);
  if (errors.length) console.warn("this lab had some odd config lines:", errors);
  // let spanning tree, dhcp and rip settle before anybody looks
  world.run(14_000, 200_000);
  world.seen.length = 0;
  world.notes.length = 0;
  sim.world = world;
  sim.at = new Map(lab.devices.map((d) => [d.id, { x: d.x, y: d.y }]));
  const old = sim.consoles;
  sim.consoles = new Map();
  for (const d of world.devices.values()) {
    const c = old.get(d.id);
    c?.shell?.interrupt();
    // undo rebuilds everything, but the text in the terminal should survive that
    sim.consoles.set(d.id, new Console(d, commit, c && c.kind === d.kind && c.name === d.name ? c : undefined));
  }
  sim.gen++;
  const { picked } = get();
  const gone = picked?.is === "cable" || (picked?.is === "dev" && !world.devices.has(picked.id));
  set((s) => ({
    rev: s.rev + 1,
    title: lab.title,
    mat: lab.mat,
    stickers: lab.stickers,
    picked: gone ? null : picked,
    frame: null,
    only: null,
  }));
}

export function open(lab: Lab) {
  past.length = future.length = 0;
  for (const c of sim.consoles.values()) c.shell?.interrupt();
  sim.consoles = new Map();
  set({ picked: null, past: 0, future: 0 });
  show(lab);
  now = JSON.stringify(snapshot());
  look();
}

let checking = 0;

/** call this after every change that should be saved and undoable */
export function commit() {
  const next = JSON.stringify(snapshot());
  if (next !== now) {
    past.push(now);
    if (past.length > 60) past.shift();
    future.length = 0;
    now = next;
  }
  set((s) => ({ rev: s.rev + 1, past: past.length, future: 0 }));
  keep();
  clearTimeout(checking);
  checking = window.setTimeout(look, 250);
}

function keep() {
  if (!get().job) drawer.put("lab", JSON.parse(now));
}

export function undo(from = past, to = future) {
  const old = from.pop();
  if (!old) return;
  to.push(now);
  now = old;
  show(JSON.parse(old));
  set({ past: past.length, future: future.length });
  keep();
  look();
}
export const redo = () => undo(future, past);

// ---- changing things ----

const PREFIX: Record<Kind, string> = { pc: "PC", server: "SRV", switch: "SW", router: "R", hub: "HUB" };

export function addDevice(kind: Kind, p: P): Device | null {
  const { world, at } = sim;
  if (world.devices.size >= LIMIT.devices) {
    say(`${LIMIT.devices} devices is the limit. That's a lot of salad already.`);
    return null;
  }
  let n = 1;
  while (world.devices.has(`d${n}`)) n++;
  const dev = make(world, kind, `d${n}`);
  const names = new Set([...world.devices.values()].map((d) => d.name));
  let i = 1;
  while (names.has(PREFIX[kind] + i)) i++;
  dev.name = PREFIX[kind] + i;
  at.set(dev.id, onMat(kind, p));
  world.add(dev);
  sim.consoles.set(dev.id, new Console(dev, commit));
  play("put");
  commit();
  return dev;
}

export function onMat(kind: Kind, p: P): P {
  const { w, h } = SIZE[kind];
  const keep = (v: number, half: number, max: number) => Math.round(Math.min(max - half, Math.max(half, v)) / 10) * 10;
  return { x: keep(p.x, w / 2, LIMIT.w), y: keep(p.y, h / 2, LIMIT.h) };
}

export function removeDevice(id: string) {
  sim.consoles.get(id)?.shell?.interrupt();
  sim.consoles.delete(id);
  sim.world.remove(id);
  sim.at.delete(id);
  const { picked } = get();
  if (picked?.is === "dev" ? picked.id === id : picked) set({ picked: null });
  play("unplug");
  commit();
}

export const nextColor = { value: "blue" };

export function plug(a: Port, b: Port, color = nextColor.value): Link | null {
  const link = sim.world.plug(a, b, color);
  if (!link) return null;
  play("plug");
  commit();
  return link;
}

export function unplug(link: Link) {
  sim.world.unplug(link);
  const { picked } = get();
  if (picked?.is === "cable" && picked.id === link.id) set({ picked: null });
  play("unplug");
  commit();
}

export function recolor(link: Link, color: string) {
  link.color = color;
  nextColor.value = color;
  commit();
}

/** what the forms do. its the same commands you would type, and they show up in the terminal too */
export function typeFor(dev: Device, lines: string[]): string[] {
  return sim.consoles.get(dev.id)?.form(lines) ?? [];
}

export function rename(dev: Device, name: string): string[] {
  const clean = name.trim().replace(/\s+/g, "-");
  if (clean === dev.name || !clean) return [];
  return typeFor(dev, [`hostname ${clean}`]);
}

// ---- finding things ----

export const deviceOf = (id: string | undefined) => (id ? sim.world.devices.get(id) : undefined);
export const linkOf = (id: number) => sim.world.links.find((l) => l.id === id);
export const portId = (p: Port) => `${p.dev.id}/${p.n}`;
export const portName = (p: Port) => `${p.dev.name}${p.dev.ports.length > 1 ? ` ${p.name}` : ""}`;
export const portOf = (id: string): Port | undefined => {
  const [dev, n] = id.split("/");
  return sim.world.devices.get(dev)?.ports[Number(n)];
};
export const allDevices = () => [...sim.world.devices.values()];
export const hosts = () => allDevices().filter((d): d is Host => d instanceof Host);

export type PortLight = "off" | "wait" | "on" | "block";

export function light(p: Port): PortLight {
  if (!p.live) return "off";
  if (p.dev instanceof Switch && p.dev.stpOn) {
    const s = p.dev.stp[p.n];
    return s.state === "forwarding" ? "on" : s.role === "blocked" ? "block" : "wait";
  }
  return "on";
}

export function hostState(h: Host): "off" | "none" | "asking" | "madeup" | "ok" {
  if (!h.ports[0].live) return "off";
  if (h.madeUp) return "madeup";
  if (h.eth.ip) return "ok";
  return h.dhcp ? "asking" : "none";
}

export const isRouter = (d: Device | undefined): d is Router => d instanceof Router;
export const isSwitch = (d: Device | undefined): d is Switch => d instanceof Switch;
export const isHost = (d: Device | undefined): d is Host => d instanceof Host;

// ---- tickets ----

function look() {
  const { job } = get();
  if (!job) return;
  const lab = snapshot();
  const { ticket } = job;
  const results = check(lab, idsOf(ticket.lab), ticket.goals);
  const solved = results.every((r) => r.ok);
  if (solved && !job.solved) {
    play("stamp");
    const fixed = ticket.id === "tossed" ? get().fixed : [...new Set([...get().fixed, ticket.id])];
    set({ fixed });
    remember();
    // and now for real, on the mat
    setTimeout(() => get().job?.ticket === ticket && tryGoal(ticket.goals.findIndex((g) => g.cmd)), 700);
  }
  const took = job.took ?? (solved ? Date.now() - job.began : undefined);
  set({ job: { ...job, results, took, solved: solved || job.solved } });
}

export function remember() {
  const { fixed, paper } = get();
  drawer.put("me", { fixed, paper });
}

export function takeTicket(ticket: Ticket, more?: Pick<Job, "dare" | "broke">) {
  const results = ticket.goals.map((g) => ({ text: g.text, ok: false }));
  set({ job: { ticket, results, solved: false, hints: 0, began: Date.now(), ...more }, desk: true });
  open(ticket.lab);
}

/** plays one goal on the mat, so you can watch it work or fail */
export function tryGoal(i: number) {
  const { job } = get();
  const cmd = job?.ticket.goals[i]?.cmd;
  if (!job || !cmd) return;
  const c = sim.consoles.get(idsOf(job.ticket.lab)[cmd.on]);
  if (!c?.shell) return;
  c.shell.interrupt();
  c.type(cmd.type);
  set({ paused: false });
}

export function nextTicket(): Ticket | undefined {
  const { fixed } = get();
  return TICKETS.find((t) => !fixed.includes(t.id));
}

export function hint() {
  const { job } = get();
  if (job) set({ job: { ...job, hints: Math.min(job.hints + 1, job.ticket.hints.length) } });
}

export function solveIt() {
  const { job } = get();
  if (!job) return;
  const ids = idsOf(job.ticket.lab);
  for (const s of job.ticket.solution) {
    if (s.dev) {
      const dev = deviceOf(ids[s.dev]);
      if (dev) typeFor(dev, s.lines);
      continue;
    }
    for (const line of s.lines) {
      const [a, b] = line.split(" ").map((e) => {
        const [name, port] = e.split(":");
        const dev = deviceOf(ids[name]);
        return port ? dev?.ports.find((p) => p.name === port) : dev?.ports[0];
      });
      if (a && b) plug(a, b);
    }
  }
}

const example = () => (innerWidth < 600 && innerHeight > innerWidth ? POCKET : WELCOME);

export function backToMine() {
  set({ job: null, desk: !small() });
  open(mine() ?? example());
}

const mine = () => read(drawer.get("lab"));

export function openRecipe(lab: Lab) {
  set({ job: null, desk: !small() && get().desk });
  open(lab);
  keep();
}

export function tossIt(dare: Dare = { lab: snapshot(), seed: Math.floor(Math.random() * 1e6) + 1 }) {
  const t: Tossed = tossLab(dare.lab, dare.seed);
  if ("error" in t) {
    say(t.error);
    return;
  }
  if (!get().job) drawer.put("lab", dare.lab);
  play("toss");
  takeTicket(t.ticket, { dare, broke: t.broke });
}

export function restart() {
  const { job } = get();
  if (job) takeTicket(job.ticket, { dare: job.dare, broke: job.broke });
}

export function clearMat() {
  openRecipe({ ...EMPTY, mat: get().mat });
}

/** opens what came with a link. false if there was nothing in it */
export function receive(found: Found): boolean {
  if (found === "gone") say("I couldn't open that link. The lab is gone or the link got cut off.");
  if (!found || found === "gone") return false;
  if ("ticket" in found) {
    const t = TICKETS.find((x) => x.id === found.ticket);
    if (t) takeTicket(t);
    return t !== undefined;
  }
  set({ job: null });
  open(found.lab);
  keep();
  if (found.seed) {
    tossIt({ lab: found.lab, seed: found.seed });
    say("Somebody broke this lab and thinks you can't fix it.");
  }
  return true;
}

/** first thing on screen: something from a link, whatever you left here last time, or the example.
 *  true = never been here before */
export function begin(found: Found): boolean {
  if (receive(found)) return false;
  const old = mine();
  open(old ?? example());
  return !old && found === null;
}
