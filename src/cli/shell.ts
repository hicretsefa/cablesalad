import type { Cancel } from "../engine/tools.ts";
import type { Device } from "../engine/world.ts";
import {
  type Args,
  type Command,
  closest,
  compile,
  complete,
  type Known,
  options,
  type Parsed,
  parse,
} from "./grammar.ts";

export type LineKind = "out" | "err" | "in" | "dim" | "good" | "bad";
export type Print = (text: string, kind?: LineKind) => void;

export function table<S>() {
  const list: Command<S>[] = [];
  const on = (modes: string, pattern: string, help: string, run: (s: S, a: Args) => void) => {
    for (const toks of compile(pattern)) list.push({ modes: modes.split(" "), toks, help, run });
  };
  return { list, on };
}

export const columns = (rows: string[][], gap = 2): string => {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => (r[i] ?? "").length)));
  return rows.map((r) => r.map((c, i) => c.padEnd(i === r.length - 1 ? 0 : w[i] + gap)).join("")).join("\n");
};

export abstract class Shell<D extends Device = Device> {
  /** something that keeps printing, like ping */
  running: Cancel | null = null;
  onConfig: () => void = () => {};

  constructor(
    readonly dev: D,
    public print: Print,
  ) {}

  abstract get prompt(): string;
  /** command lists to try, in this order */
  // biome-ignore lint/suspicious/noExplicitAny: every shell has its own command type
  protected abstract lists(): Command<any>[][];
  protected known(): Known {
    return {};
  }

  interrupt() {
    if (!this.running) return;
    this.running();
    this.running = null;
    this.print("^C", "dim");
  }

  exec(line: string) {
    const text = line.replace(/^\s*!.*/, "").trimEnd();
    if (!text.trim()) return;
    const lists = this.lists();
    let first: Parsed<unknown> | null = null;
    for (let i = 0; i < lists.length; i++) {
      const p = parse(lists[i], text);
      if (p.ok) {
        this.before(i);
        p.command.run(this, p.args);
        return;
      }
      // the error from wherever we got the furthest is the useful one
      if (!first || (!first.ok && p.at > first.at)) first = p;
      if (p.why === "ambiguous" || p.why === "incomplete") break; // it does belong here, dont go looking elsewhere
    }
    if (first && !first.ok) this.complain(text, first);
  }

  /** i = which list the command came from */
  protected before(_i: number) {}

  protected complain(line: string, p: Extract<Parsed<unknown>, { ok: false }>) {
    if (p.why === "incomplete") {
      this.print(`% There's more to this command. Next up: ${p.options.join(", ")}`, "err");
      return;
    }
    this.print(`${" ".repeat(this.prompt.length + 1 + p.at)}^`, "err");
    if (p.why === "ambiguous") {
      this.print(`% "${p.text}" could be ${p.options.join(" or ")}`, "err");
      return;
    }
    if (p.why === "value") {
      this.print(`% "${p.text}" doesn't work here, it wants ${p.options.join(" or ")}`, "err");
      return;
    }
    const guess = closest(p.text, p.options);
    this.print(
      `% Don't know "${p.text}"${guess ? `. Did you mean ${guess}?` : ". Type ? to see what works here."}`,
      "err",
    );
    void line;
  }

  help(line: string): string {
    const seen = new Map<string, string>();
    for (const list of this.lists())
      for (const o of options(list, line, this.known())) if (!seen.get(o.word)) seen.set(o.word, o.help);
    if (!seen.size) return "nothing fits here";
    return columns([...seen].map(([w, h]) => [`  ${w}`, h]));
  }

  complete(line: string): string | null {
    for (const list of this.lists()) {
      const c = complete(list, line, this.known());
      if (c) return c;
    }
    return null;
  }
}
