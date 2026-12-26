import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { showIp } from "../engine/addr.ts";
import { caption, isChatter } from "../engine/packet.ts";
import { pcapng } from "../engine/pcapng.ts";
import { encode, type Field } from "../engine/wire.ts";
import type { Seen } from "../engine/world.ts";
import { copies, LOOP, stepOnce, togglePause } from "./clock.ts";
import { ENVELOPE } from "./colors.ts";
import { Cross, Down, Pause, Play, Save, Step } from "./icons.tsx";
import { deviceOf, linkOf, portName, remember, say, set, sim, useLab } from "./lab.ts";

// the thing that writes down every packet. prints on the green striped paper that old printers had

const SPEEDS = [0.5, 1, 2, 4];

const time = (ms: number) => {
  const s = ms / 1000;
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(3).padStart(6, "0")}`;
};

const ends = (s: Seen) => {
  const { body } = s.frame;
  if (body.is === "ip") return [showIp(body.src), showIp(body.dst)];
  return [s.from.dev.name, body.is === "arp" && body.op === 1 ? "everyone" : s.to.dev.name];
};

function display(last: Seen | undefined, paused: boolean): string {
  if (!last) return paused ? "paused" : "all quiet";
  const { storm, now } = sim.world;
  if (storm) return "BROADCAST STORM! The cables are full";
  const n = now - last.at < 5 ? copies() : 0;
  if (n > LOOP) return `LOOP! ${n >= 599 ? "600+" : n} copies of the same frame so far`;
  return `${last.from.dev.name} > ${last.to.dev.name}  ${caption(last.frame).says}`;
}

function useShots(): Seen[] {
  const beat = useLab((s) => s.beat);
  const rev = useLab((s) => s.rev);
  const chatter = useLab((s) => s.chatter);
  const only = useLab((s) => s.only);
  return useMemo(() => {
    void beat;
    void rev;
    return sim.world.seen.filter((s) => {
      if (!chatter && isChatter(s.frame)) return false;
      if (!only) return true;
      return only[0] === "c" ? s.link.id === Number(only.slice(1)) : s.from.dev.id === only || s.to.dev.id === only;
    });
  }, [beat, rev, chatter, only]);
}

function download(shots: Seen[]) {
  const links = [...new Set(shots.map((s) => s.link))];
  const names = links.map((l) => l.ends.map(portName).join(" to "));
  const file = pcapng(
    names,
    shots.map((s) => ({ ms: s.at, cable: links.indexOf(s.link), bytes: encode(s.frame).bytes, comment: s.died })),
  );
  const url = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/x-pcapng" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(useLab.getState().title || "cablesalad").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pcapng`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  say(`Saved ${shots.length} packets. Open the file in Wireshark, it's the real thing.`);
}

export function Paper() {
  const open = useLab((s) => s.paper);
  const paused = useLab((s) => s.paused);
  const speed = useLab((s) => s.speed);
  const chatter = useLab((s) => s.chatter);
  const only = useLab((s) => s.only);
  const frame = useLab((s) => s.frame);
  const shots = useShots();
  const last = shots.at(-1);
  const chosen = frame === null ? undefined : sim.world.seen.findLast((s) => s.id === frame);
  const filter =
    only &&
    (only[0] === "c"
      ? linkOf(Number(only.slice(1)))
          ?.ends.map(portName)
          .join(" to ")
      : deviceOf(only)?.name);

  const toggle = () => {
    set({ paper: !open });
    remember();
  };

  return (
    <section className={open ? "recorder open" : "recorder"} data-cover="bottom" aria-label="Packet recorder">
      <div className="bar">
        <button
          type="button"
          className="keycap"
          onClick={togglePause}
          aria-label={paused ? "Play" : "Pause"}
          title="Space"
        >
          {paused ? <Play /> : <Pause />}
        </button>
        <button
          type="button"
          className="keycap"
          onClick={stepOnce}
          aria-label="One cable further"
          title="One cable further"
        >
          <Step />
        </button>
        <button
          type="button"
          className="keycap speed"
          aria-label={`${speed === 0.5 ? "½" : speed}x speed, change it`}
          title="Speed"
          onClick={() => set({ speed: SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] })}
        >
          {speed === 0.5 ? "½" : speed}x
        </button>
        <output className="lcd">
          <span>{time(sim.world.now)}</span>
          <span className="lcdtext">{display(last, paused)}</span>
        </output>
        <label className="check">
          <input type="checkbox" checked={chatter} onChange={(e) => set({ chatter: e.target.checked })} />
          <span>Chatter</span>
        </label>
        <button
          type="button"
          className="keycap wide"
          disabled={!shots.length}
          onClick={() => download(shots)}
          title="Save as .pcapng for Wireshark"
        >
          <Save />
          <span>.pcapng</span>
        </button>
        <button
          type="button"
          className="keycap"
          onClick={toggle}
          aria-expanded={open}
          aria-label={open ? "Hide the packet list" : "Show the packet list"}
        >
          <span className={open ? "" : "flip"}>
            <Down />
          </span>
        </button>
      </div>
      {open && (
        <div className="sheet">
          <div className="holes" aria-hidden="true" />
          <div className="print">
            {filter && (
              <p className="only">
                Only {filter}
                <button type="button" className="textlink" onClick={() => set({ only: null })}>
                  show everything
                </button>
              </p>
            )}
            <Rows shots={shots} frame={frame} />
          </div>
          {chosen && <Inspector key={chosen.id} s={chosen} />}
          <div className="holes" aria-hidden="true" />
        </div>
      )}
    </section>
  );
}

const SHOW = 160;

function Rows({ shots, frame }: { shots: Seen[]; frame: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const n = shots.at(-1)?.id ?? 0;
  const trace = frame === null ? null : sim.world.seen.findLast((s) => s.id === frame)?.frame.trace;

  useEffect(() => {
    void n;
    // while you read one packet the list stays where it is
    if (stick.current && frame === null && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [n, frame]);

  if (!shots.length) {
    return <p className="nothing">Nothing yet. Ping something, or open a page on one of the computers.</p>;
  }
  const from = Math.max(0, shots.length - SHOW);
  return (
    <div
      className="rows"
      ref={box}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard needs a way in
      tabIndex={0}
      role="region"
      aria-label="Packets"
      onScroll={(e) => {
        const el = e.currentTarget;
        if (frame === null) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
      }}
    >
      <table>
        <thead className="sr">
          <tr>
            <th>Time</th>
            <th>Cable</th>
            <th>From</th>
            <th>To</th>
            <th>What</th>
          </tr>
        </thead>
        <tbody>
          {shots.slice(from).map((s) => {
            const { flavour, tag, says } = caption(s.frame);
            const [a, b] = ends(s);
            return (
              <tr
                key={s.id}
                className={`${s.id === frame ? "chosen" : ""}${trace === s.frame.trace ? " same" : ""}${s.died ? " died" : ""}`}
                onClick={() => set({ frame: s.id === frame ? null : s.id })}
              >
                <td>{time(s.at)}</td>
                <td>
                  {s.from.dev.name} &gt; {s.to.dev.name}
                </td>
                <td>{a}</td>
                <td>{b}</td>
                <td>
                  <button type="button" style={{ background: ENVELOPE[flavour] }} aria-pressed={s.id === frame}>
                    {tag}
                  </button>
                  {s.died ? <em>died at {s.died}</em> : says}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** every field knows its bytes, so point at one and the other lights up */
function Inspector({ s }: { s: Seen }) {
  const wire = useMemo(() => encode(s.frame), [s]);
  const [hot, setHot] = useState<Field | null>(null);
  const inner = wire.layers.length - 1;
  const [open, setOpen] = useState(() => new Set([inner, inner - 1]));
  const lit = (i: number) => hot !== null && i >= hot.from && i < hot.to;
  const rows: ReactNode[] = [];
  for (let at = 0; at < wire.bytes.length; at += 16) {
    const row = [...wire.bytes.subarray(at, at + 16)];
    rows.push(
      <div key={at}>
        <span>{at.toString(16).padStart(4, "0")}</span>
        {row.map((b, i) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: byte number i is byte number i
            key={i}
            className={lit(at + i) ? "lit" : ""}
            onPointerEnter={() =>
              setHot(wire.layers.flatMap((l) => l.fields).find((f) => at + i >= f.from && at + i < f.to) ?? null)
            }
          >
            {b.toString(16).padStart(2, "0")}
          </i>
        ))}
        <b>{row.map((b) => (b > 31 && b < 127 ? String.fromCharCode(b) : ".")).join("")}</b>
      </div>,
    );
  }
  return (
    <div className="inspector" onPointerLeave={() => setHot(null)}>
      <header>
        <b>
          {s.from.dev.name} &gt; {s.to.dev.name}
        </b>
        <span>{wire.bytes.length} bytes</span>
        <button type="button" className="icon" aria-label="Close the packet" onClick={() => set({ frame: null })}>
          <Cross />
        </button>
      </header>
      <div className="layers">
        {wire.layers.map((l, i) => (
          <section key={l.name + l.from}>
            <button
              type="button"
              aria-expanded={open.has(i)}
              onClick={() => {
                const next = new Set(open);
                if (!next.delete(i)) next.add(i);
                setOpen(next);
              }}
            >
              {l.name}
              <span>
                {l.from} to {l.to - 1}
              </span>
            </button>
            {open.has(i) && (
              <dl>
                {l.fields.map((f) => (
                  <div key={f.name + f.from} className={hot === f ? "lit" : ""} onPointerEnter={() => setHot(f)}>
                    <dt>{f.name}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        ))}
      </div>
      <div className="hex">{rows}</div>
    </div>
  );
}
