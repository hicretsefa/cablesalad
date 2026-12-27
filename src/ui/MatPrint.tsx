import { memo } from "react";
import { MAT } from "./geometry.ts";

// a cutting mat, the kind that lies on every desk where people build things.
// the lines start at 60,50 and one small square is 40

const X0 = 60;
const Y0 = 50;
const W = MAT.w - 120;
const H = MAT.h - 100;
const steps = (n: number, by: number) => Array.from({ length: Math.floor(n / by) + 1 }, (_, i) => i * by);

const COLORS: Record<string, { base: string; edge: string; ink: string }> = {
  green: { base: "#1c6754", edge: "#124a3c", ink: "#c9ecd6" },
  blue: { base: "#26567f", edge: "#183b5a", ink: "#cfe6f7" },
  pink: { base: "#b0486f", edge: "#7d2e4c", ink: "#ffdce8" },
  grey: { base: "#454c50", edge: "#2d3336", ink: "#dfe5e6" },
};

/** where the headline is */
export const TITLE = { x0: 520, y0: 496, x1: 930, y1: 614 };

export const matColor = (name: string) => COLORS[name] ?? COLORS.green;

export const MatPrint = memo(function MatPrint({ mat, intro }: { mat: string; intro: boolean }) {
  const { base, edge, ink } = matColor(mat);
  const line = (d: string, o: number, w = 1) => <path d={d} stroke={ink} strokeWidth={w} opacity={o} fill="none" />;
  const down = (by: number) =>
    steps(W, by)
      .map((x) => `M${X0 + x} ${Y0}v${H}`)
      .join("");
  const across = (by: number) =>
    steps(H, by)
      .map((y) => `M${X0} ${Y0 + y}h${W}`)
      .join("");
  const [cx, cy] = [X0 + 2000, Y0 + 400];
  const ray = (deg: number, len: number) => {
    const a = (-deg * Math.PI) / 180;
    return `M${X0} ${Y0 + H}l${Math.cos(a) * len} ${Math.sin(a) * len}`;
  };
  return (
    <svg className="matprint" viewBox={`0 0 ${MAT.w} ${MAT.h}`} width={MAT.w} height={MAT.h} aria-hidden="true">
      <rect x={6} y={14} width={MAT.w} height={MAT.h} rx={30} fill="#000" opacity={0.22} />
      <rect width={MAT.w} height={MAT.h} rx={30} fill={edge} />
      <rect x={3} y={3} width={MAT.w - 6} height={MAT.h - 6} rx={28} fill={base} />
      {line(down(40) + across(40), 0.13)}
      {line(down(200) + across(200), 0.34, 1.4)}
      {line(`M${X0} ${Y0}h${W}v${H}h-${W}z`, 0.7, 2.5)}
      {/* half steps on the ruler */}
      {line(
        steps(W, 20)
          .map((x) => `M${X0 + x} ${Y0}v-${x % 200 ? (x % 40 ? 6 : 10) : 16}`)
          .join(""),
        0.6,
      )}
      {line(
        steps(H, 20)
          .map((y) => `M${X0} ${Y0 + y}h-${y % 200 ? (y % 40 ? 6 : 10) : 16}`)
          .join(""),
        0.6,
      )}
      {line(ray(30, 2000) + ray(45, 2262) + ray(60, 1846), 0.3, 1.4)}
      {line(
        [60, 140, 220, 300]
          .map((r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`)
          .join(""),
        0.3,
        1.4,
      )}
      <g className="matnum" fill={ink} opacity={0.75}>
        {steps(W, 200).map((x) => (
          <text key={x} x={X0 + x} y={Y0 - 21} textAnchor="middle">
            {x / 40}
          </text>
        ))}
        {steps(H, 200).map((y) => (
          <text key={y} x={X0 - 22} y={Y0 + y + 5} textAnchor="end">
            {y / 40}
          </text>
        ))}
        {[30, 45, 60].map((d) => {
          const a = (-d * Math.PI) / 180;
          return (
            <text key={d} x={X0 + Math.cos(a) * 330 + 8} y={Y0 + H + Math.sin(a) * 330 + 16}>
              {d}°
            </text>
          );
        })}
      </g>
      <g fill={ink}>
        <text className="matbrand" x={X0 + W - 20} y={Y0 + H - 24} textAnchor="end" opacity={0.85}>
          cablesalad
        </text>
        <text className="matnote" x={X0 + W - 20} y={Y0 + H + 30} textAnchor="end" opacity={0.7}>
          A0 cutting mat. Cut resistant, not idiot resistant.
        </text>
        <text className="matnote" x={X0} y={Y0 + H + 30} opacity={0.7}>
          This side up. No food on the network.
        </text>
      </g>
      {intro && (
        <g fill={ink}>
          <text className="mattitle" x={TITLE.x0} y={532}>
            a network lab
          </text>
          <text className="mattitle" x={TITLE.x0} y={576}>
            in a browser tab
          </text>
          <text className="matlead" x={TITLE.x0 + 2} y={609}>
            Drag from port to port, {matchMedia("(pointer: coarse)").matches ? "tap" : "click"} a computer, type ping.
          </text>
        </g>
      )}
    </svg>
  );
});
