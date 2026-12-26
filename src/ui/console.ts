import { IosShell } from "../cli/ios.ts";
import type { LineKind, Shell } from "../cli/shell.ts";
import { shellFor } from "../engine/file.ts";
import type { Device, Kind } from "../engine/world.ts";

export type Line = { id: number; text: string; kind: LineKind | "form" };

const KEEP = 500;

/** the terminal of one device: the shell, what it printed so far, and what you typed before */
export class Console {
  readonly shell: Shell | null;
  readonly kind: Kind;
  readonly name: string;
  lines: Line[] = [];
  history: string[] = [];
  /** half typed text, so switching tabs doesnt eat it */
  draft = "";
  version = 0;
  private ids = 0;
  private listeners = new Set<() => void>();

  constructor(dev: Device, onConfig: () => void, old?: Console) {
    this.kind = dev.kind;
    this.name = dev.name;
    this.shell = shellFor(dev, (text, kind = "out") => this.add(text, kind));
    if (this.shell) this.shell.onConfig = onConfig;
    if (old) {
      this.lines = old.lines;
      this.history = old.history;
      this.draft = old.draft;
      this.ids = old.ids;
      if (this.shell instanceof IosShell && old.shell instanceof IosShell && old.shell.mode !== "user") {
        this.shell.mode = "priv";
      }
    }
  }

  add(text: string, kind: Line["kind"]) {
    for (const t of text.split("\n")) this.lines.push({ id: ++this.ids, text: t, kind });
    if (this.lines.length > KEEP) this.lines.splice(0, this.lines.length - KEEP);
    this.ping();
  }

  clear() {
    this.lines = [];
    this.ping();
  }

  type(text: string) {
    if (!this.shell) return;
    this.add(`${this.shell.prompt} ${text}`, "in");
    if (text.trim() && this.history.at(-1) !== text) this.history.push(text);
    this.shell.exec(text);
    this.ping();
  }

  help(text: string) {
    if (!this.shell) return;
    this.add(`${this.shell.prompt} ${text}?`, "in");
    this.add(this.shell.help(text), "dim");
  }

  /** a form was filled in. gives back what the device complained about */
  form(lines: string[]): string[] {
    const { shell } = this;
    if (!shell) return [];
    const errors: string[] = [];
    const print = shell.print;
    shell.print = (text, kind = "out") => {
      if (kind === "err" && !/^\s*\^$/.test(text)) errors.push(text.replace(/^%\s*/, ""));
      this.add(text, kind);
    };
    const mode = shell instanceof IosShell ? shell.mode : null;
    if (shell instanceof IosShell) shell.mode = "config";
    for (const l of lines) {
      this.add(`${shell.prompt} ${l}`, "form");
      shell.exec(l);
    }
    if (shell instanceof IosShell) shell.mode = mode === "user" ? "user" : "priv";
    shell.print = print;
    this.ping();
    return errors;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private ping() {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}
