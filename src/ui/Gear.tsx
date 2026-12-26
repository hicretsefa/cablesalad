import { memo, type ReactNode } from "react";
import { showIp } from "../engine/addr.ts";
import { Host } from "../engine/host.ts";
import { Router } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import type { Device, Kind } from "../engine/world.ts";
import { vlanColor } from "./colors.ts";
import { portSpot, SIZE } from "./geometry.ts";
import { hostState } from "./lab.ts";

// all the hardware, drawn by hand. everything is measured from the middle of the device

const TAPE: Record<Kind, string> = {
  pc: "#1d1f21",
  server: "#1d1f21",
  switch: "#1f56a8",
  router: "#b81f22",
  hub: "#1f7a43",
};

/** embossed label tape. the letters never sit perfectly straight on the real ones either */
export function Tape({
  text,
  color,
  x,
  y,
  middle,
}: {
  text: string;
  color: string;
  x: number;
  y: number;
  middle?: boolean;
}) {
  const t = [...text.toUpperCase()];
  const wide = (c: string) => (/[I1\-.]/.test(c) ? 8 : /[MW]/.test(c) ? 13.4 : 11.2);
  const at = t.map((_, i) => 8 + t.slice(0, i).reduce((n, c) => n + wide(c), 0));
  const w = t.reduce((n, c) => n + wide(c), 16);
  const left = middle ? x - w / 2 : x;
  return (
    <g transform={`translate(${left} ${y})`}>
      <path d={`M0 0H${w}l-1.5 5 1.5 5-1 5 1 5H0l1.2-5L0 10l1-5z`} fill={color} />
      <rect y={1} width={w} height={1.4} fill="#fff" opacity={0.28} />
      <rect y={17.4} width={w} height={2.6} fill="#000" opacity={0.22} />
      {t.map((c, i) => {
        const wobble = ((c.charCodeAt(0) * 7 + i * 13) % 5) * 0.3 - 0.6;
        return (
          <text
            // biome-ignore lint/suspicious/noArrayIndexKey: letters have no better name
            key={i}
            className="emboss"
            x={at[i] + wide(c) / 2}
            y={14.8 + wobble}
          >
            {c}
          </text>
        );
      })}
    </g>
  );
}

/** an rj45 hole with its 8 gold pins */
function Socket({ dev, n }: { dev: Device; n: number }) {
  const s = portSpot(dev.kind, n);
  const p = dev.ports[n];
  return (
    <g transform={`translate(${s.x} ${s.y})${s.out < 0 ? " rotate(180)" : ""}`} data-port={`${dev.id}/${n}`}>
      <rect className="halo" x={-18} y={-16.5} width={36} height={33} rx={6} />
      <rect x={-13.5} y={-12} width={27} height={24} rx={2} fill="#b9c2c6" />
      <rect x={-12.3} y={-10.8} width={24.6} height={21.6} rx={1.2} fill="#20282c" />
      <path d="M-9.6-8.4H9.6V4H5.8v2.8H2.9V9.4h-5.8V6.8h-2.9V4h-3.8z" fill="#07090a" />
      <path d="M-7-8v4.6M-5-8v4.6M-3-8v4.6M-1-8v4.6M1-8v4.6M3-8v4.6M5-8v4.6M7-8v4.6" stroke="#d9ad3c" strokeWidth={1} />
      {p.shut && dev.kind !== "router" && (
        <path d="M-9-8 9 8M9-8-9 8" stroke="#ff7a6b" strokeWidth={2.4} strokeLinecap="round" />
      )}
    </g>
  );
}

const Led = ({ dev, n, x, y, w = 11 }: { dev: Device; n: number; x: number; y: number; w?: number }) => (
  <rect className="led" data-led={`${dev.id}/${n}`} x={x} y={y} width={w} height={5} rx={1.2} />
);

const Screw = ({ x, y, a = 20, c = "#8d989e" }: { x: number; y: number; a?: number; c?: string }) => (
  <g transform={`translate(${x} ${y}) rotate(${a})`}>
    <circle r={3.6} fill={c} />
    <path d="M-2.4 0h4.8M0-2.4v4.8" stroke="#2b3236" strokeWidth={1.1} />
  </g>
);

function SwitchBox({ dev }: { dev: Switch }) {
  return (
    <>
      <rect x={-172} y={-37} width={344} height={74} rx={3} fill="#1f2930" />
      <Screw x={-164} y={-26} />
      <Screw x={-164} y={26} a={70} />
      <Screw x={164} y={-26} a={45} />
      <Screw x={164} y={26} a={5} />
      <rect x={-156} y={-49} width={312} height={98} rx={5} fill="#3b4b56" />
      <path d="M-151-49h302a5 5 0 0 1 5 5v2h-312v-2a5 5 0 0 1 5-5z" fill="#5c707d" />
      <rect x={-156} y={41} width={312} height={8} rx={4} fill="#2a363f" />
      <text className="hwprint" x={148} y={-29} textAnchor="end" fill="#cfdae0">
        Saladbar 8
      </text>
      <text className="tiny" x={148} y={-19} textAnchor="end" fill="#9fb0ba">
        {dev.isRoot && dev.stpOn && dev.ports.some((p) => p.live && dev.stp[p.n].role !== "edge")
          ? "root bridge"
          : "8 port switch"}
      </text>
      <circle cx={-139} cy={2} r={3.4} fill="#7dfc9b" />
      <text className="tiny" x={-139} y={15} textAnchor="middle" fill="#9fb0ba">
        PWR
      </text>
      <text className="tiny" x={-139} y={33} textAnchor="middle" fill={dev.stpOn ? "#9fb0ba" : "#ff9b8f"}>
        {dev.stpOn ? "STP" : "NO STP"}
      </text>
      {dev.ports.map((p) => {
        const { x } = portSpot("switch", p.n);
        const c = dev.cfg[p.n];
        const special = c.mode === "trunk" ? "trunk" : c.vlan !== 1 ? String(c.vlan) : null;
        return (
          <g key={p.n}>
            {special ? (
              <g>
                <rect
                  x={x - 14}
                  y={-17}
                  width={28}
                  height={10}
                  rx={1.5}
                  fill={c.mode === "trunk" ? "#171c1f" : vlanColor(c.vlan)}
                />
                <text className="sticker" x={x} y={-9.4} fill={c.mode === "trunk" ? "#ffffff" : "#1b2420"}>
                  {special}
                </text>
              </g>
            ) : null}
            <Led dev={dev} n={p.n} x={x - 12} y={-4.4} />
            <text className="tiny" x={x + 9} y={0.6} textAnchor="middle" fill="#dbe5ea">
              {p.n + 1}
            </text>
          </g>
        );
      })}
    </>
  );
}

function RouterBox({ dev }: { dev: Router }) {
  return (
    <>
      <rect x={-138} y={-49} width={276} height={98} rx={9} fill="#e3e8e5" />
      <path d="M-129-49h258a9 9 0 0 1 9 9v1h-276v-1a9 9 0 0 1 9-9z" fill="#f8faf8" />
      <path d="M-138 38h276v2a9 9 0 0 1-9 9h-258a9 9 0 0 1-9-9z" fill="#bcc6c1" />
      <rect x={-62} y={-19} width={188} height={55} rx={4} fill="#2c353a" />
      {/* air holes */}
      <g fill="#9aa6a0">
        {Array.from({ length: 20 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: its a hole
          <circle key={i} cx={-124 + (i % 5) * 11} cy={-13 + Math.floor(i / 5) * 11} r={2.6} />
        ))}
      </g>
      <text className="hwprint" x={126} y={-29} textAnchor="end" fill="#3c4a44">
        Way Out 4
      </text>
      {dev.ports.map((p) => {
        const { x } = portSpot("router", p.n);
        return (
          <g key={p.n}>
            <Led dev={dev} n={p.n} x={x - 13} y={-8} w={8} />
            <text className="tiny" x={x + 5} y={-2.6} textAnchor="middle" fill={p.shut ? "#ffb09f" : "#dbe5ea"}>
              {p.shut ? "off" : p.name}
            </text>
          </g>
        );
      })}
    </>
  );
}

function HubBox({ dev }: { dev: Device }) {
  return (
    <>
      <rect x={-108} y={-46} width={216} height={92} rx={4} fill="#d8cda6" />
      <rect x={-108} y={-46} width={216} height={7} rx={3} fill="#ece3c4" />
      <rect x={-108} y={39} width={216} height={7} rx={3} fill="#b3a779" />
      <path d="M-96-6h38M-96 0h38M-96 6h38M-96 12h38" stroke="#9c9067" strokeWidth={2.4} />
      <text className="hwprint" x={98} y={-25} textAnchor="end" fill="#5c532f">
        EtherSoup 10
      </text>
      <text className="tiny" x={-96} y={28} fill="#5c532f">
        since 1994
      </text>
      {dev.ports.map((p) => (
        <Led key={p.n} dev={dev} n={p.n} x={portSpot("hub", p.n).x - 5.5} y={-8} />
      ))}
    </>
  );
}

const SAYS: Record<ReturnType<typeof hostState>, [string, string]> = {
  off: ["no cable", "#8fa39a"],
  none: ["no IP yet", "#ffd84d"],
  asking: ["asking...", "#ffd84d"],
  madeup: ["", "#ff9d8a"],
  ok: ["", "#8df5b0"],
};

export function screenText(h: Host): { big: string; color: string } {
  const [text, color] = SAYS[hostState(h)];
  return { big: h.eth.ip ? showIp(h.eth.ip) : text, color };
}

function PcBox({ dev, lines }: { dev: Host; lines: string[] }) {
  const { big, color } = screenText(dev);
  const shut = dev.ports[0].link && !dev.ports[0].live;
  return (
    <>
      <rect x={-18} y={-67} width={36} height={24} rx={3} fill="#2c353a" />
      <Led dev={dev} n={0} x={20} y={-52} w={7} />
      <path d="M-13 32h26l7 16h-40z" fill="#a9b4ae" />
      <rect x={-40} y={46} width={80} height={9} rx={4.5} fill="#c4cdc8" />
      <rect x={-64} y={-47} width={128} height={84} rx={9} fill="#dfe5e1" />
      <rect x={-64} y={-47} width={128} height={5} rx={2.5} fill="#f6f9f7" />
      <rect x={-54} y={-37} width={108} height={60} rx={5} fill="#0f1f1a" />
      <rect x={-54} y={-37} width={108} height={60} rx={5} fill="none" stroke="#8d9a93" strokeWidth={1.5} />
      <circle cx={52} cy={30} r={2.4} fill={hostState(dev) === "off" ? "#8d9a93" : "#3fbf6b"} />
      <text className="screen" x={-47} y={-23} fill={color}>
        {big}
      </text>
      {(shut ? ["port on the other", "end is off"] : lines).map((l, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: always the last three
        <text key={i} className="small" x={-47} y={-10 + i * 9.5} fill="#7fa594">
          {l}
        </text>
      ))}
    </>
  );
}

function ServerBox({ dev }: { dev: Host }) {
  const { big, color } = screenText(dev);
  const jobs = [dev.page !== null && "www", dev.dnsOn && "dns", dev.pool && "dhcp"].filter((x): x is string => !!x);
  return (
    <>
      <rect x={4} y={-74} width={36} height={24} rx={3} fill="#2c353a" />
      <Led dev={dev} n={0} x={42} y={-59} w={7} />
      <rect x={-56} y={-54} width={112} height={128} rx={5} fill="#2b3338" />
      <rect x={-56} y={-54} width={112} height={6} rx={3} fill="#4a565d" />
      <rect x={-56} y={67} width={112} height={7} rx={3} fill="#1a2024" />
      <rect x={-47} y={-43} width={94} height={18} rx={2} fill="#0f1f1a" />
      <text className="screen" x={0} y={-30} textAnchor="middle" fill={color}>
        {big}
      </text>
      {[0, 1].map((i) => (
        <g key={i} transform={`translate(-47 ${-19 + i * 14})`}>
          <rect width={94} height={11} rx={1.5} fill="#3d484f" />
          <path d="M5 5.5h52" stroke="#1a2024" strokeWidth={3} strokeDasharray="3 2.4" />
          <circle cx={86} cy={5.5} r={2} fill={dev.hits > i ? "#7dfc9b" : "#5b7a68"} />
        </g>
      ))}
      <g>
        {(jobs.length ? jobs : ["does nothing yet"]).map((j, i, all) => {
          const w = all.length === 1 && !jobs.length ? 90 : 28;
          return (
            <g key={j} transform={`translate(${-47 + i * 33} 46)`}>
              <rect
                width={w}
                height={13}
                rx={1.5}
                fill={jobs.length ? "#eef2ef" : "none"}
                stroke="#6b7a82"
                strokeWidth={jobs.length ? 0 : 1}
              />
              <text className="sticker" x={w / 2} y={9.6} fill={jobs.length ? "#1b2420" : "#a9b8bf"}>
                {j}
              </text>
            </g>
          );
        })}
      </g>
    </>
  );
}

function Shadow({ kind }: { kind: Kind }) {
  const d: Record<Kind, ReactNode> = {
    switch: <rect x={-172} y={-49} width={344} height={98} rx={6} />,
    router: <rect x={-138} y={-49} width={276} height={98} rx={9} />,
    hub: <rect x={-108} y={-46} width={216} height={92} rx={4} />,
    server: <rect x={-56} y={-54} width={112} height={128} rx={5} />,
    pc: (
      <path d="M-55-47H55a9 9 0 0 1 9 9v66a9 9 0 0 1-9 9H18l4 9h13a4 4 0 0 1 0 9h-70a4 4 0 0 1 0-9h13l4-9h-37a9 9 0 0 1-9-9v-66a9 9 0 0 1 9-9z" />
    ),
  };
  return (
    <g className="shade" transform="translate(7 10)">
      {d[kind]}
    </g>
  );
}

const TAPE_AT: Record<Kind, { x: number; y: number; middle?: boolean }> = {
  switch: { x: -149, y: -43 },
  router: { x: -131, y: -43 },
  hub: { x: -101, y: -38 },
  pc: { x: 0, y: 41, middle: true },
  server: { x: 0, y: 14, middle: true },
};

/** `rev` is only here so react knows when to draw it again, the device itself is always the same object */
export const Gear = memo(function Gear({ dev, lines = [] }: { dev: Device; rev: string; lines?: string[] }) {
  const { w, h } = SIZE[dev.kind];
  return (
    <svg className="gear" viewBox={`${-w / 2} ${-h / 2} ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <Shadow kind={dev.kind} />
      {dev instanceof Switch && <SwitchBox dev={dev} />}
      {dev instanceof Router && <RouterBox dev={dev} />}
      {dev.kind === "hub" && <HubBox dev={dev} />}
      {dev instanceof Host && (dev.kind === "pc" ? <PcBox dev={dev} lines={lines} /> : <ServerBox dev={dev} />)}
      <Tape text={dev.name} color={TAPE[dev.kind]} {...TAPE_AT[dev.kind]} />
      {dev.ports.map((p) => (
        <Socket key={p.n} dev={dev} n={p.n} />
      ))}
    </svg>
  );
});
