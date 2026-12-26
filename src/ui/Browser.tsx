import { type FormEvent, useEffect, useRef, useState } from "react";
import { showIp } from "../engine/addr.ts";
import type { Host } from "../engine/host.ts";
import { openPage, type Page } from "../engine/tools.ts";
import { hosts, useLab } from "./lab.ts";

const last = new Map<string, string>();

/** a browser inside your browser. the page really comes through the cables, so it takes a moment */
export function Browser({ dev }: { dev: Host }) {
  useLab((s) => s.rev);
  const [state, setState] = useState<{ url: string; page: Page | null } | null>(null);
  const stop = useRef<() => void>(() => {});
  const start = last.get(dev.id) ?? suggestions()[0] ?? "";

  useEffect(() => () => stop.current(), []);

  const go = (url: string) => {
    if (!url) return;
    stop.current();
    last.set(dev.id, url);
    setState({ url, page: null });
    let over = false;
    const cancel = openPage(dev, url, (page) => {
      over = true;
      setState({ url, page });
    });
    stop.current = () => {
      if (!over) cancel();
    };
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    go(String(new FormData(e.currentTarget).get("url") ?? "").trim());
  };
  const page = state?.page;
  return (
    <div className="browser">
      <form onSubmit={submit}>
        <span aria-hidden="true">http://</span>
        <input
          key={state?.url ?? start}
          name="url"
          defaultValue={state?.url ?? start}
          aria-label="Address"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
        />
        <button type="submit">Go</button>
      </form>
      <div className="page" aria-live="polite">
        {!state && (
          <div className="blank">
            <p>Type an address and watch the mat. The page has to come through the cables.</p>
            <ul>
              {suggestions().map((s) => (
                <li key={s}>
                  <button type="button" className="textlink" onClick={() => go(s)}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {state && !page && <p className="loading">Waiting for {state.url}...</p>}
        {page?.ok && (
          <div className="html">
            <h2>{page.body.replace(/<[^>]*>/g, "")}</h2>
            <hr />
            <address>
              {showIp(page.ip)}, port 80, status {page.status}
            </address>
          </div>
        )}
        {page && !page.ok && (
          <div className="dead">
            <h2>This page didn't make it</h2>
            <p>{page.error[0].toUpperCase() + page.error.slice(1)}.</p>
            <button type="button" onClick={() => go(state.url)}>
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** names first, addresses for the servers nobody gave a name */
function suggestions(): string[] {
  const all = hosts();
  const names = all.filter((h) => h.dnsOn).flatMap((h) => [...h.records]);
  const named = new Set(names.map(([, a]) => a));
  return [
    ...names.map(([n]) => n),
    ...all.filter((h) => h.page !== null && h.eth.ip && !named.has(h.eth.ip)).map((h) => showIp(h.eth.ip)),
  ].slice(0, 5);
}
