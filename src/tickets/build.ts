import { COLORS, EMPTY, type Lab, make } from "../engine/file.ts";
import { type Kind, World } from "../engine/world.ts";

type Spec = [kind: Kind, x: number, y: number, cfg?: string];

/** cables look like "PC1 SW1:f0/3". computers only have one port so you can leave it out */
export function lab(
  title: string,
  devices: Record<string, Spec>,
  cables: string[],
  stickers: Lab["stickers"] = [],
): Lab {
  const names = Object.keys(devices);
  const scrap = new World();
  const ports = new Map(names.map((n, i) => [n, make(scrap, devices[n][0], `d${i + 1}`)]));
  const end = (s: string) => {
    const [name, port] = s.split(":");
    const dev = ports.get(name);
    const p = port ? dev?.ports.find((x) => x.name === port) : dev?.ports[0];
    if (!dev || !p) throw new Error(`no such port: ${s}`);
    return { id: dev.id, n: p.n };
  };
  return {
    ...EMPTY,
    title,
    stickers,
    devices: names.map((n, i) => {
      const [kind, x, y, cfg = ""] = devices[n];
      const lines = cfg.split("\n").map((l) => l.trim());
      return { id: `d${i + 1}`, kind, x, y, cfg: [`hostname ${n}`, ...lines.filter(Boolean)].join("\n") };
    }),
    cables: cables.map((c, i) => {
      const [a, b, color] = c.split(" ");
      const from = end(a);
      const to = end(b);
      return { a: from.id, ap: from.n, b: to.id, bp: to.n, color: color ?? COLORS[i % 5] };
    }),
  };
}
