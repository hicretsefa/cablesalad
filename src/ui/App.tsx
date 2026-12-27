import { useEffect, useState } from "react";
import { openPage } from "../engine/tools.ts";
import { POCKET, WELCOME } from "../tickets/recipes.ts";
import { Card } from "./Card.tsx";
import { fitAll } from "./camera.ts";
import { calm, start, togglePause } from "./clock.ts";
import { letGo } from "./hand.ts";
import { hosts, linkOf, redo, removeDevice, set, sim, small, undo, unplug, useLab } from "./lab.ts";
import { Paper } from "./Paper.tsx";
import { Receipt } from "./Receipt.tsx";
import { Stage } from "./Stage.tsx";
import { Top } from "./Top.tsx";
import { Tray } from "./Tray.tsx";

const typing = (e: KeyboardEvent) =>
  e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);

function keys(e: KeyboardEvent) {
  if (typing(e)) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === "z") {
    e.preventDefault();
    if (e.shiftKey) redo();
    else undo();
  } else if (ctrl && k === "y") {
    e.preventDefault();
    redo();
  } else if (ctrl || e.altKey) return;
  else if (k === " " && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    togglePause();
  } else if (k === "0") fitAll();
  else if (k === "escape") {
    letGo();
    set({ picked: null, frame: null });
  } else if (k === "delete" || k === "backspace") {
    const { picked } = useLab.getState();
    if (picked?.is === "dev") removeDevice(picked.id);
    const link = picked?.is === "cable" ? linkOf(picked.id) : undefined;
    if (link) unplug(link);
  }
}

/** something should already be happening when you get here */
function demo() {
  const pc = hosts().find((h) => h.name === "PC1");
  if (!pc || calm() || document.hidden) return;
  const { gen } = sim;
  sim.consoles.get("d1")?.add("PC1:~$ curl intranet.local", "in");
  openPage(pc, "intranet.local", (p) => {
    if (gen === sim.gen) sim.consoles.get("d1")?.add(p.ok ? p.body.replace(/<[^>]*>/g, "") : p.error, "out");
  });
}

export function App({ fresh }: { fresh: boolean }) {
  const title = useLab((s) => s.title);
  const job = useLab((s) => s.job);
  const gen = useLab(() => sim.gen);
  const [first] = useState(gen);
  const intro = !job && (title === WELCOME.title || title === POCKET.title);

  useEffect(() => {
    start();
    addEventListener("keydown", keys);
    let wide = innerWidth;
    const resize = () => {
      // when only the height changes on a phone its the keyboard, or the address bar hiding
      if (small() && innerWidth === wide) return;
      wide = innerWidth;
      fitAll();
    };
    addEventListener("resize", resize);
    const t = fresh ? setTimeout(demo, 900) : 0;
    return () => {
      clearTimeout(t);
      removeEventListener("keydown", keys);
      removeEventListener("resize", resize);
    };
  }, [fresh]);

  const id = job?.ticket.id;
  useEffect(() => {
    void id;
    if (gen !== first) fitAll();
  }, [id, gen, first]);

  const desk = useLab((s) => s.desk);
  useEffect(() => {
    void desk;
    if (small()) fitAll();
  }, [desk]);

  return (
    <>
      <Stage intro={intro} />
      <Top />
      <Tray />
      <div className="side" data-cover="right">
        <Receipt />
        <Card />
      </div>
      <Paper />
      <Toast />
    </>
  );
}

function Toast() {
  const toast = useLab((s) => s.toast);
  const id = toast?.id;
  useEffect(() => {
    if (!id) return;
    const t = setTimeout(() => set({ toast: null }), 5500);
    return () => clearTimeout(t);
  }, [id]);
  return (
    <div className="toast" role="status">
      {toast && <p key={toast.id}>{toast.text}</p>}
    </div>
  );
}
