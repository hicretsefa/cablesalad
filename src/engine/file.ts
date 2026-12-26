import { configOf } from "../cli/config.ts";
import { HostShell } from "../cli/host.ts";
import { IosShell } from "../cli/ios.ts";
import type { Shell } from "../cli/shell.ts";
import { Host } from "./host.ts";
import { Router } from "./router.ts";
import { Switch } from "./switch.ts";
import { type Device, Hub, type Kind, World } from "./world.ts";

/** a saved lab. the configs are plain cli commands, so a save file is readable by humans */
export type Lab = {
  v: 1;
  title: string;
  mat: string;
  devices: { id: string; kind: Kind; x: number; y: number; cfg: string }[];
  cables: { a: string; ap: number; b: string; bp: number; color: string }[];
  stickers: { x: number; y: number; text: string }[];
};

export const EMPTY: Lab = { v: 1, title: "", mat: "green", devices: [], cables: [], stickers: [] };
export const COLORS = ["blue", "red", "yellow", "white", "orange", "purple", "black"];
export const MATS = ["green", "blue", "pink", "grey"];
export const LIMIT = { devices: 40, stickers: 12, cfg: 6000, w: 2600, h: 1700 };

export function make(world: World, kind: Kind, id: string): Device {
  if (kind === "hub") return new Hub(world, id);
  if (kind === "switch") return new Switch(world, id);
  if (kind === "router") return new Router(world, id);
  return new Host(world, id, kind);
}

export function shellFor(dev: Device, print: Shell["print"] = () => {}): Shell | null {
  if (dev instanceof Host) return new HostShell(dev, print);
  if (dev instanceof Router || dev instanceof Switch) return new IosShell(dev, print);
  return null;
}

/** types a config into a device, like pasting it into the console. gives back whatever it complained about */
export function applyConfig(dev: Device, cfg: string): string[] {
  const errors: string[] = [];
  const lines = cfg.split("\n");
  const shell = shellFor(dev, (text, kind) => {
    if (kind === "err") errors.push(text.trim());
  });
  if (shell instanceof IosShell) shell.mode = "config";
  if (!shell) {
    const name = /^hostname ([a-z][\w-]{0,15})$/i.exec(lines[0]?.trim() ?? "");
    if (name) dev.name = name[1];
    return errors;
  }
  for (const line of lines) {
    if (line.trim() && !/^\s*(end|exit|ping|tracer?t?|curl|do)\b/.test(line)) shell.exec(line);
  }
  return errors;
}

export function load(lab: Lab, seed = 7): { world: World; errors: string[] } {
  const world = new World(seed);
  const errors: string[] = [];
  const devs = new Map<string, Device>();
  for (const d of lab.devices) {
    const dev = make(world, d.kind, d.id);
    devs.set(d.id, dev);
    errors.push(...applyConfig(dev, d.cfg));
  }
  // cables first and power second, so nobody starts talking while half of the lab is missing
  for (const c of lab.cables) {
    const a = devs.get(c.a)?.ports[c.ap];
    const b = devs.get(c.b)?.ports[c.bp];
    if (a && b) world.plug(a, b, c.color);
  }
  for (const d of devs.values()) world.add(d);
  return { world, errors };
}

export function save(
  world: World,
  more: Pick<Lab, "title" | "mat" | "stickers">,
  at: (id: string) => { x: number; y: number },
): Lab {
  return {
    v: 1,
    ...more,
    devices: [...world.devices.values()].map((d) => ({
      id: d.id,
      kind: d.kind,
      ...at(d.id),
      cfg: configOf(d).join("\n"),
    })),
    cables: world.links.map(({ ends: [a, b], color }) => ({ a: a.dev.id, ap: a.n, b: b.dev.id, bp: b.n, color })),
  };
}

const PORTS: Record<Kind, number> = { pc: 1, server: 1, switch: 8, router: 4, hub: 4 };
const num = (x: unknown, max: number) =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(max, Math.max(0, Math.round(x))) : 0;
const text = (x: unknown, max: number) => (typeof x === "string" ? x.slice(0, max) : "");

/** labs come from links that anyone could have made, so nothing in here is trusted */
export function read(raw: unknown): Lab | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || !Array.isArray(r.devices) || !Array.isArray(r.cables)) return null;
  const lab: Lab = { ...structuredClone(EMPTY), title: text(r.title, 60) };
  if (MATS.includes(r.mat as string)) lab.mat = r.mat as string;
  const kinds = new Map<string, Kind>();
  for (const d of r.devices.slice(0, LIMIT.devices)) {
    if (typeof d !== "object" || d === null) return null;
    const { id, kind, x, y, cfg } = d as Record<string, unknown>;
    if (typeof id !== "string" || !/^d\d{1,2}$/.test(id) || kinds.has(id) || !Object.hasOwn(PORTS, String(kind)))
      return null;
    kinds.set(id, kind as Kind);
    lab.devices.push({ id, kind: kind as Kind, x: num(x, LIMIT.w), y: num(y, LIMIT.h), cfg: text(cfg, LIMIT.cfg) });
  }
  const used = new Set<string>();
  for (const c of r.cables.slice(0, 160)) {
    if (typeof c !== "object" || c === null) return null;
    const { a, ap, b, bp, color } = c as Record<string, unknown>;
    const ka = kinds.get(a as string);
    const kb = kinds.get(b as string);
    if (!ka || !kb || a === b) return null;
    const ok = (p: unknown, k: Kind) => Number.isInteger(p) && (p as number) >= 0 && (p as number) < PORTS[k];
    if (!ok(ap, ka) || !ok(bp, kb)) return null;
    const keys = [`${a}/${ap}`, `${b}/${bp}`];
    if (keys.some((k) => used.has(k))) return null;
    for (const k of keys) used.add(k);
    const col = COLORS.includes(color as string) ? (color as string) : "blue";
    lab.cables.push({ a: a as string, ap: ap as number, b: b as string, bp: bp as number, color: col });
  }
  if (Array.isArray(r.stickers)) {
    for (const s of r.stickers.slice(0, LIMIT.stickers)) {
      const { x, y, text: t } = (s ?? {}) as Record<string, unknown>;
      if (text(t, 1)) lab.stickers.push({ x: num(x, LIMIT.w), y: num(y, LIMIT.h), text: text(t, 160) });
    }
  }
  return lab;
}
