import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { MATS } from "../engine/file.ts";
import { RECIPES } from "../tickets/recipes.ts";
import { fitAll, zoomAt } from "./camera.ts";
import { Down, Fit, GitHub, Link, Loud, Minus, Plus, Quiet, Redo, Undo } from "./icons.tsx";
import { Logo } from "./Logo.tsx";
import { commit, openRecipe, redo, say, set, snapshot, undo, useLab } from "./lab.ts";
import { matColor } from "./MatPrint.tsx";
import { give, shareLink, ticketLink } from "./share.ts";
import { sound } from "./sound.ts";

/** a menu that closes when you click somewhere else, like menus should */
function Menu({
  label,
  name,
  children,
}: {
  label: ReactNode;
  name: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener("pointerdown", away, true);
    addEventListener("keydown", away);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("keydown", away);
    };
  }, [open]);
  return (
    <div className="menu" ref={box}>
      <button
        type="button"
        className="keycap wide"
        aria-expanded={open}
        aria-label={name}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && <div className="sheetmenu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

function Share() {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const { job } = useLab.getState();
    setBusy(true);
    const { url, short } = job?.dare
      ? await shareLink(job.dare.lab, job.dare.seed)
      : job
        ? { url: ticketLink(job.ticket.id), short: true }
        : await shareLink(snapshot());
    setBusy(false);
    history.replaceState(null, "", url);
    const how = await give(url);
    if (how === "copied") {
      say(
        short
          ? `Copied ${url.replace(/^https?:\/\//, "")}`
          : "Copied. It's a long one, the whole lab is inside the link.",
      );
    } else if (!how) say("The link is in your address bar now, copy it from there.");
  };
  return (
    <button type="button" className="keycap wide" aria-label="Share" onClick={go} disabled={busy}>
      <Link />
      <span>{busy ? "One sec" : "Share"}</span>
    </button>
  );
}

export function Top() {
  const title = useLab((s) => s.title);
  const job = useLab((s) => s.job !== null);
  const mat = useLab((s) => s.mat);
  const past = useLab((s) => s.past);
  const future = useLab((s) => s.future);
  const loud = useSyncExternalStore(sound.subscribe, () => sound.on);
  return (
    <header className="top" data-cover="top">
      <h1>
        <Logo />
        <span className="sr">Cablesalad</span>
      </h1>
      {!job && (
        <input
          key={title}
          className="labname"
          defaultValue={title}
          placeholder="name your lab"
          aria-label="Name of this lab"
          maxLength={60}
          spellCheck={false}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={(e) => {
            const t = e.target.value.trim();
            if (t === title) return;
            set({ title: t });
            commit();
          }}
        />
      )}
      <Menu
        name="Recipes"
        label={
          <>
            <span>Recipes</span>
            <Down />
          </>
        }
      >
        {(close) => (
          <>
            <p>Labs that already work. Opening one replaces what's on the mat.</p>
            <ul>
              {RECIPES.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      openRecipe({ ...structuredClone(r.lab), mat });
                      fitAll();
                    }}
                  >
                    <b>{r.name}</b>
                    <span>{r.says}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mats">
              <span>Mat color</span>
              {MATS.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-label={`${m} mat`}
                  aria-pressed={m === mat}
                  style={{ background: matColor(m).base }}
                  onClick={() => {
                    set({ mat: m });
                    commit();
                  }}
                />
              ))}
            </div>
          </>
        )}
      </Menu>
      <div className="gap" />
      <div className="keys">
        <button
          type="button"
          className="keycap"
          aria-label="Undo"
          title="Undo, Ctrl Z"
          disabled={!past}
          onClick={() => undo()}
        >
          <Undo />
        </button>
        <button
          type="button"
          className="keycap redo"
          aria-label="Redo"
          title="Redo, Ctrl Shift Z"
          disabled={!future}
          onClick={() => redo()}
        >
          <Redo />
        </button>
      </div>
      <div className="keys zoom">
        <button
          type="button"
          className="keycap"
          aria-label="Zoom out"
          onClick={() => zoomAt({ x: innerWidth / 2, y: innerHeight / 2 }, 0.8)}
        >
          <Minus />
        </button>
        <button
          type="button"
          className="keycap"
          aria-label="Show everything"
          title="Show everything, 0"
          onClick={() => fitAll()}
        >
          <Fit />
        </button>
        <button
          type="button"
          className="keycap"
          aria-label="Zoom in"
          onClick={() => zoomAt({ x: innerWidth / 2, y: innerHeight / 2 }, 1 / 0.8)}
        >
          <Plus />
        </button>
      </div>
      <div className="keys">
        <button
          type="button"
          className="keycap"
          aria-label={loud ? "Sound is on" : "Sound is off"}
          aria-pressed={loud}
          onClick={sound.toggle}
        >
          {loud ? <Loud /> : <Quiet />}
        </button>
        <a
          className="keycap"
          href="https://github.com/hicretsefa/cablesalad"
          target="_blank"
          rel="noreferrer"
          aria-label="Code on GitHub"
        >
          <GitHub />
        </a>
        <Share />
      </div>
    </header>
  );
}
