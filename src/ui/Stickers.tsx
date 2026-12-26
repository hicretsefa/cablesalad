import { type PointerEvent, useRef, useState } from "react";
import { cam } from "./camera.ts";
import { commit, set, useLab } from "./lab.ts";

/** strips of masking tape you can write on */
export function Stickers() {
  const list = useLab((s) => s.stickers);
  return (
    <>
      {list.map((s, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: they have nothing else, and they never get sorted
        <Sticker key={i} i={i} {...s} />
      ))}
    </>
  );
}

function change(i: number, more: Partial<{ x: number; y: number; text: string }> | null) {
  const list = useLab.getState().stickers;
  const next = list.map((s, k) => (k === i ? { ...s, ...more } : s));
  if (more === null || !next[i].text.trim()) next.splice(i, 1);
  set({ stickers: next });
}

function Sticker({ i, x, y, text }: { i: number; x: number; y: number; text: string }) {
  const [editing, setEditing] = useState(text === " ");
  const from = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null);

  const down = (e: PointerEvent) => {
    e.stopPropagation();
    if (editing) return;
    from.current = { px: e.clientX, py: e.clientY, x, y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const f = from.current;
    if (!f) return;
    const [dx, dy] = [(e.clientX - f.px) / cam.z, (e.clientY - f.py) / cam.z];
    if (!f.moved && Math.hypot(dx, dy) < 5) return;
    f.moved = true;
    change(i, { x: Math.max(0, Math.round(f.x + dx)), y: Math.max(0, Math.round(f.y + dy)) });
  };
  const up = () => {
    const f = from.current;
    from.current = null;
    if (f?.moved) commit();
    else if (f) setEditing(true);
  };
  const done = (value: string) => {
    setEditing(false);
    change(i, { text: value });
    commit();
  };

  return (
    <div
      className="tape"
      style={{ left: x, top: y, rotate: `${((i * 5 + 3) % 5) - 2}deg` }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
    >
      {editing ? (
        <textarea
          // biome-ignore lint/a11y/noAutofocus: you just clicked it to write something
          autoFocus
          aria-label="Text on the tape"
          defaultValue={text.trim()}
          maxLength={160}
          rows={2}
          onBlur={(e) => done(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) e.currentTarget.blur();
          }}
        />
      ) : (
        <button type="button" onClick={(e) => e.detail === 0 && setEditing(true)}>
          {text}
        </button>
      )}
    </div>
  );
}
