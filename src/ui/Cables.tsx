import { memo, useEffect, useRef } from "react";
import { showIp } from "../engine/addr.ts";
import type { Link, Port } from "../engine/world.ts";
import { onFrame } from "./clock.ts";
import { CABLE } from "./colors.ts";
import { type End, hang, type P, PLUG, pathOf, portSpot } from "./geometry.ts";
import { hand, useHand } from "./hand.ts";
import { isRouter, sim, useLab } from "./lab.ts";
import { endOf, ropes, swing } from "./ropes.ts";

const lines = new Map<number, SVGGElement>();
const plugs = new Map<string, SVGGElement>();
const plugKey = (l: Link, i: number) => `${l.id}:${i}`;

const plugSpot = (p: Port) => {
  const at = sim.at.get(p.dev.id) ?? { x: 0, y: 0 };
  const s = portSpot(p.dev.kind, p.n);
  return `translate(${at.x + s.x} ${at.y + s.y}) scale(1 ${s.out})`;
};

function drawPath(g: SVGGElement | null | undefined, d: string) {
  if (g) for (const el of g.children) el.setAttribute("d", d);
}

/** the plug in the socket, the rubber boot behind it, and a paper flag if theres something to know */
function Plug({ color, flag, up, low }: { color: string; flag?: string; up?: boolean; low?: boolean }) {
  const c = CABLE[color] ?? CABLE.blue;
  return (
    <>
      <rect x={-9.5} y={-8} width={19} height={17} rx={1.5} fill="#dfe9ea" opacity={0.86} />
      <path d="M-6-7v7M-3.6-7v7M-1.2-7v7M1.2-7v7M3.6-7v7M6-7v7" stroke="#d9ad3c" strokeWidth={1} />
      <path
        d="M-9.5 8h19l-2.6 16a5 5 0 0 1-5 4.6H-1.9a5 5 0 0 1-5-4.6z"
        fill={c.skin}
        stroke={c.rim}
        strokeWidth={1.4}
      />
      <path d="M-6.6 13.5H6.6M-6 18H6M-5.3 22.5H5.3" stroke={c.rim} strokeWidth={1.5} opacity={0.7} />
      {flag && (
        <g transform={`translate(0 ${low ? 58 : PLUG + 8})${up ? " scale(1 -1)" : ""}`}>
          <path d="M-5-7h10v14h-10z" fill="#fff" stroke="#93a099" strokeWidth={0.8} />
          <rect x={5} y={-7} width={flag.length * 5.7 + 8} height={14} fill="#fff" stroke="#93a099" strokeWidth={0.8} />
          <text className="flag" x={9} y={3.8}>
            {flag}
          </text>
        </g>
      )}
    </>
  );
}

function flagFor(p: Port): string | undefined {
  if (!isRouter(p.dev)) return;
  const i = p.dev.phys[p.n];
  if (i.ip) return `${showIp(i.ip)}/${i.bits}`;
  const subs = p.dev.subs.filter((s) => s.port === p).length;
  return subs ? `${subs} subinterface${subs > 1 ? "s" : ""}` : undefined;
}

const Cable = memo(function Cable({ link, picked }: { link: Link; color: string; picked: boolean }) {
  const c = CABLE[link.color] ?? CABLE.blue;
  return (
    <g
      className={picked ? "cable picked" : "cable"}
      data-cable={link.id}
      ref={(g) => {
        if (g) {
          lines.set(link.id, g);
          const r = ropes.get(link.id);
          if (r) drawPath(g, pathOf(r.curve));
        } else lines.delete(link.id);
      }}
    >
      <path className="cshade" />
      <path className="crim" stroke={c.rim} />
      <path className="cskin" stroke={c.skin} />
      <path className="cshine" />
    </g>
  );
});

export function Cables() {
  const rev = useLab((s) => s.rev);
  const picked = useLab((s) => (s.picked?.is === "cable" ? s.picked.id : null));
  const held = useHand((s) => s.color);
  const loose = useRef<SVGGElement>(null);
  const loosePlug = useRef<SVGGElement>(null);
  const homePlug = useRef<SVGGElement>(null);
  void rev;

  useEffect(
    () =>
      onFrame((_, dt) => {
        for (const id of swing(dt)) {
          const r = ropes.get(id);
          const l = sim.world.links.find((x) => x.id === id);
          if (!r || !l) continue;
          drawPath(lines.get(id), pathOf(r.curve));
          for (const i of [0, 1]) plugs.get(plugKey(l, i))?.setAttribute("transform", plugSpot(l.ends[i]));
        }
        // the cable that is still in your hand
        if (!hand.from || !loose.current) return;
        const a = endOf(hand.from);
        const over = hand.over;
        const tip: End = over ? endOf(over) : { ...hand.at, out: hand.at.y > a.y ? -1 : 1 };
        const b: End = over ? tip : { x: tip.x, y: tip.y + 14 * tip.out, out: tip.out };
        const ease: P = { x: 0, y: 0 };
        drawPath(loose.current, pathOf(hang(a, b, ease)));
        homePlug.current?.setAttribute("transform", plugSpot(hand.from));
        loosePlug.current?.setAttribute(
          "transform",
          over ? plugSpot(over) : `translate(${b.x} ${b.y - PLUG * tip.out}) scale(1 ${tip.out})`,
        );
      }),
    [],
  );

  const color = CABLE[held ?? "blue"] ?? CABLE.blue;
  return (
    <svg className="cables" width={1} height={1} aria-hidden="true">
      {sim.world.links.map((l) => (
        <Cable key={`${sim.gen}/${l.id}`} link={l} color={l.color} picked={picked === l.id} />
      ))}
      {sim.world.links.map((l) =>
        l.ends.map((p, i) => (
          <g
            // biome-ignore lint/suspicious/noArrayIndexKey: a cable has two ends
            key={`${sim.gen}/${l.id}/${i}`}
            transform={plugSpot(p)}
            ref={(g) => {
              if (g) plugs.set(plugKey(l, i), g);
              else plugs.delete(plugKey(l, i));
            }}
          >
            <Plug color={l.color} flag={flagFor(p)} up={portSpot(p.dev.kind, p.n).out < 0} low={p.n % 2 === 1} />
          </g>
        )),
      )}
      {held && (
        <>
          <g ref={loose} className="cable loose">
            <path className="cshade" />
            <path className="crim" stroke={color.rim} />
            <path className="cskin" stroke={color.skin} />
            <path className="cshine" />
          </g>
          <g ref={homePlug}>
            <Plug color={held} />
          </g>
          <g ref={loosePlug}>
            <Plug color={held} />
          </g>
        </>
      )}
    </svg>
  );
}
