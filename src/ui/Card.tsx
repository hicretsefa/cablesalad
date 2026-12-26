import { useEffect, useRef } from "react";
import { Host } from "../engine/host.ts";
import type { Device } from "../engine/world.ts";
import { Browser } from "./Browser.tsx";
import { reveal } from "./camera.ts";
import { Bin, Cross } from "./icons.tsx";
import { deviceOf, removeDevice, rename, say, set, type Tab, useLab } from "./lab.ts";
import { Setup } from "./Setup.tsx";
import { Tables } from "./Tables.tsx";
import { Terminal } from "./Terminal.tsx";

const WHAT = {
  pc: "Computer",
  server: "Server, a computer that never goes home",
  switch: "Switch, 8 ports",
  router: "Router, 4 ports",
  hub: "Hub, 4 ports",
};

function tabsOf(d: Device): [Tab, string][] {
  if (d.kind === "hub") return [["setup", "Ports"]];
  const t: [Tab, string][] = [
    ["setup", "Setup"],
    ["terminal", "Terminal"],
    ["tables", "Memory"],
  ];
  if (d.kind === "pc") t.splice(2, 0, ["browser", "Browser"]);
  return t;
}

/** everything about one device */
export function Card() {
  useLab((s) => s.rev);
  const picked = useLab((s) => s.picked);
  const tab = useLab((s) => s.tab);
  const body = useRef<HTMLDivElement>(null);
  const dev = picked?.is === "dev" ? deviceOf(picked.id) : undefined;
  const key = `${dev?.id}/${tab}`;

  useEffect(() => {
    void key;
    body.current?.scrollTo({ top: 0 });
  }, [key]);

  const id = dev?.id;
  useEffect(() => {
    void tab;
    if (id) reveal(id);
  }, [id, tab]);

  if (!dev) return null;
  const tabs = tabsOf(dev);
  const now = tabs.some(([t]) => t === tab) ? tab : "setup";
  return (
    <section className={`card ${now}`} aria-label={dev.name}>
      <header>
        <input
          key={`${dev.id}/${dev.name}`}
          className={`nametape ${dev.kind}`}
          defaultValue={dev.name}
          maxLength={16}
          size={Math.max(4, dev.name.length)}
          aria-label="Name"
          spellCheck={false}
          autoComplete="off"
          onBlur={(e) => {
            const [bad] = rename(dev, e.target.value);
            if (bad) say(bad);
            if (bad || !e.target.value.trim()) e.target.value = dev.name;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <button
          type="button"
          className="icon"
          aria-label={`Remove ${dev.name}`}
          title="Remove"
          onClick={() => removeDevice(dev.id)}
        >
          <Bin />
        </button>
        <button type="button" className="icon" aria-label="Close" title="Close" onClick={() => set({ picked: null })}>
          <Cross />
        </button>
        <p>{WHAT[dev.kind]}</p>
      </header>
      <div className="tabs" role="tablist" aria-label="What to look at">
        {tabs.map(([t, name]) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={`tab-${t}`}
            aria-selected={t === now}
            aria-controls="cardbody"
            onClick={() => set({ tab: t })}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="cardbody" id="cardbody" role="tabpanel" aria-labelledby={`tab-${now}`} ref={body}>
        {now === "setup" && <Setup key={dev.id} dev={dev} />}
        {now === "terminal" && <Terminal dev={dev} />}
        {now === "tables" && <Tables dev={dev} />}
        {now === "browser" && dev instanceof Host && <Browser key={dev.id} dev={dev} />}
      </div>
    </section>
  );
}
