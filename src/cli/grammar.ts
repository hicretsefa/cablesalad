import { bitsOf, parseIp } from "../engine/addr.ts";

// commands are written like "ip address <ip:ip> <mask:mask>" and everything else comes from that one line:
// short forms (int g0/1), tab, the ? help, and errors that point at the word that's wrong

export type Value = string | number | number[];
// biome-ignore lint/suspicious/noExplicitAny: the pattern string decides the types, ts cant see that
export type Args = Record<string, any>;

type Tok = { kw: string } | { arg: string; oneOf: string[] } | { arg: string; type: string };
export type Command<S> = { modes: string[]; toks: Tok[]; help: string; run: (s: S, a: Args) => void };
export type Option = { word: string; help: string };

export type Parsed<S> =
  | { ok: true; command: Command<S>; args: Args }
  | { ok: false; why: "unknown" | "ambiguous" | "incomplete" | "value"; at: number; options: string[]; text: string };

const LABEL: Record<string, string> = {
  ip: "A.B.C.D",
  mask: "255.x.x.x",
  wild: "0.0.0.x",
  word: "WORD",
  rest: "TEXT",
  iface: "g0/1",
  ports: "f0/1-4",
  vlans: "10,20,30-35",
  cidr: "A.B.C.D/24",
  target: "ADDRESS",
};
const label = (type: string) => LABEL[type] ?? `<${type}>`;

/** "a [b] <c:ip>" makes two commands, one with b and one without */
export function compile(pattern: string): Tok[][] {
  const opt = /^(.*?)\s*\[([^\]]+)\]\s*(.*)$/.exec(pattern);
  if (opt) return [...compile(`${opt[1]} ${opt[3]}`), ...compile(`${opt[1]} ${opt[2]} ${opt[3]}`)];
  return [
    pattern
      .trim()
      .split(/\s+/)
      .map((w): Tok => {
        const m = /^<(\w+):(.+)>$/.exec(w);
        if (!m) return { kw: w };
        return m[2].includes("|") ? { arg: m[1], oneOf: m[2].split("|") } : { arg: m[1], type: m[2] };
      }),
  ];
}

const IFACE = /^(gigabitethernet|fastethernet|ethernet|[a-z]+?)\s*(\d+\/\d+)(\.\d+)?$/i;

const kindOf = (word: string) =>
  "gigabitethernet".startsWith(word) ? "g" : "fastethernet".startsWith(word) ? "f" : null;

/** GigabitEthernet0/1, gi0/1 and g0/1 are all the same thing */
export function ifaceName(s: string): string | null {
  const m = IFACE.exec(s);
  const kind = m && kindOf(m[1].toLowerCase());
  return m && kind && `${kind}${m[2]}${m[3] ?? ""}`;
}

/** same for one that isnt finished yet, so "gi0/" + ? works */
function ifaceStart(s: string): string {
  const m = /^([a-z]+)(\d.*)?$/i.exec(s);
  const kind = m && kindOf(m[1].toLowerCase());
  return m && kind ? kind + (m[2] ?? "") : s;
}

function list(s: string, max: number): number[] | null {
  const out = new Set<number>();
  for (const part of s.split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (from < 1 || to > max || to < from) return null;
    for (let i = from; i <= to; i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

function read(type: string, w: string): Value | null {
  const range = /^(\d+)-(\d+)$/.exec(type);
  if (range) {
    const n = /^\d+$/.test(w) ? Number(w) : Number.NaN;
    return n >= Number(range[1]) && n <= Number(range[2]) ? n : null;
  }
  switch (type) {
    case "ip":
    case "wild":
      return parseIp(w);
    case "mask": {
      const m = parseIp(w);
      return m === null ? null : bitsOf(m);
    }
    case "cidr": {
      const [a, bits] = w.split("/");
      const n = parseIp(a);
      return n !== null && /^\d+$/.test(bits ?? "") && Number(bits) <= 32 ? [n, Number(bits)] : null;
    }
    case "iface":
      return ifaceName(w);
    case "vlans":
      return w.toLowerCase() === "all" ? "all" : list(w, 4094);
    default:
      return w;
  }
}

export function words(line: string): { w: string; at: number }[] {
  const out = [...line.matchAll(/\S+/g)].map((m) => ({ w: m[0], at: m.index }));
  // people write "g 0/1" too
  for (let i = 0; i + 1 < out.length; i++) {
    if (/^\d+\/\d+/.test(out[i + 1].w) && ifaceName(out[i].w + out[i + 1].w)) {
      out.splice(i, 2, { w: out[i].w + out[i + 1].w, at: out[i].at });
    }
  }
  return out;
}

const literals = (t: Tok): string[] => ("kw" in t ? [t.kw] : "oneOf" in t ? t.oneOf : []);

type Alive<S> = { c: Command<S>; args: Args; rest?: boolean };

/** walks through the words and keeps only the commands that still fit */
function walk<S>(all: Command<S>[], ws: { w: string; at: number }[], line: string) {
  let alive: Alive<S>[] = all.map((c) => ({ c, args: {} }));
  for (let i = 0; i < ws.length; i++) {
    const { w, at } = ws[i];
    const low = w.toLowerCase();
    const here = alive.filter((a) => a.rest || a.c.toks[i]);
    const lits = [...new Set(here.flatMap((a) => (a.rest ? [] : literals(a.c.toks[i]))))];
    const hits = lits.includes(low) ? [low] : lits.filter((l) => l.startsWith(low));
    const next: Alive<S>[] = [];
    for (const a of here) {
      const t = a.c.toks[i];
      if (a.rest) next.push(a);
      else if ("type" in t) {
        if (hits.length === 1) continue; // a real keyword beats "any word"
        if (t.type === "rest") next.push({ ...a, rest: true, args: { ...a.args, [t.arg]: line.slice(at).trimEnd() } });
        else {
          const v = read(t.type, w);
          if (v !== null) next.push({ ...a, args: { ...a.args, [t.arg]: v } });
        }
      } else if (hits.length === 1 && literals(t).includes(hits[0])) {
        next.push("arg" in t ? { ...a, args: { ...a.args, [t.arg]: hits[0] } } : a);
      }
    }
    if (!next.length) {
      const types = [
        ...new Set(
          here.flatMap((a) =>
            !a.rest && "type" in a.c.toks[i] ? [label((a.c.toks[i] as { type: string }).type)] : [],
          ),
        ),
      ];
      const why = hits.length > 1 ? "ambiguous" : types.length && !lits.length ? "value" : "unknown";
      return { alive: [], bad: { why, at, options: hits.length > 1 ? hits : [...lits, ...types], text: w } as const };
    }
    alive = next;
  }
  return { alive, bad: null };
}

export function parse<S>(all: Command<S>[], line: string): Parsed<S> {
  const ws = words(line);
  const { alive, bad } = walk(all, ws, line);
  if (bad) return { ok: false, ...bad };
  const full = alive.find((a) => a.rest || a.c.toks.length === ws.length);
  if (full) return { ok: true, command: full.c, args: full.args };
  return {
    ok: false,
    why: "incomplete",
    at: line.length,
    options: nextWords(alive, ws.length).map((o) => o.word),
    text: "",
  };
}

/** what the shell knows that the grammar doesnt */
export type Known = { hints?: Record<string, string>; ports?: string[] };

function nextWords<S>(alive: Alive<S>[], i: number, { hints = {}, ports }: Known = {}): Option[] {
  const out = new Map<string, string>();
  for (const a of alive) {
    if (a.rest) continue;
    const t = a.c.toks[i];
    if (!t) {
      out.set("<enter>", "that's all, run it");
      continue;
    }
    const last = a.c.toks.length === i + 1;
    const names = !("type" in t) ? literals(t) : t.type === "iface" && ports ? ports : [label(t.type)];
    for (const n of names) {
      const help = last ? a.c.help : (hints[n] ?? "");
      if (!out.get(n)) out.set(n, help);
    }
  }
  return [...out].map(([word, help]) => ({ word, help })).sort((a, b) => (a.word < b.word ? -1 : 1));
}

/** what could come next? (the ? key) */
export function options<S>(all: Command<S>[], line: string, known: Known = {}): Option[] {
  const ws = words(line);
  const typing = /\S$/.test(line) ? ws.pop() : undefined;
  const { alive, bad } = walk(all, ws, line);
  if (bad) return [];
  const next = nextWords(alive, ws.length, known);
  if (!typing) return next;
  const w = typing.w.toLowerCase();
  const port = ifaceStart(w);
  return next.filter(
    (o) =>
      o.word.startsWith(w) ||
      (known.ports?.includes(o.word) && o.word.startsWith(port)) ||
      (/[A-Z<]/.test(o.word[0]) && o.word !== "<enter>"),
  );
}

/** the tab key. gives back the longer line, or null if it cant decide */
export function complete<S>(all: Command<S>[], line: string, known: Known = {}): string | null {
  if (!/\S$/.test(line)) return null;
  const hits = options(all, line, known).filter((o) => /^[a-z]/.test(o.word));
  if (!hits.length) return null;
  let common = hits[0].word;
  for (const h of hits) while (!h.word.startsWith(common)) common = common.slice(0, -1);
  const typed = line.slice(line.search(/\S+$/));
  if (common.length < typed.length || (hits.length > 1 && common === typed.toLowerCase())) return null;
  return line.slice(0, line.length - typed.length) + common + (hits.length === 1 ? " " : "");
}

/** closest word, for typos. swithcport -> switchport */
export function closest(w: string, from: string[]): string | null {
  let best: string | null = null;
  let score = Math.min(3, Math.ceil(w.length / 2.5) + 1);
  for (const f of from.filter((x) => /^[a-z]/.test(x))) {
    const d = distance(w.toLowerCase(), f);
    if (d < score) {
      score = d;
      best = f;
    }
  }
  return best;
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const swap = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + swap);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
