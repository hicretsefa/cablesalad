import type { SVGProps } from "react";

// drawn on a 20 grid, filled and a bit chunky, like the print on hardware

const Icon = (p: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 20 20" width={20} height={20} fill="currentColor" aria-hidden="true" {...p} />
);

export const Cross = () => (
  <Icon>
    <path d="m4.2 6.3 2.1-2.1L10 7.9l3.7-3.7 2.1 2.1-3.7 3.7 3.7 3.7-2.1 2.1-3.7-3.7-3.7 3.7-2.1-2.1L7.9 10z" />
  </Icon>
);
export const Play = () => (
  <Icon>
    <path d="M5 3.2v13.6L17 10z" />
  </Icon>
);
export const Pause = () => (
  <Icon>
    <path d="M4.5 3.5h4v13h-4zM11.5 3.5h4v13h-4z" />
  </Icon>
);
export const Step = () => (
  <Icon>
    <path d="M3.5 3.6v12.8L13 10zM13.8 3.5h3v13h-3z" />
  </Icon>
);
export const Undo = () => (
  <Icon>
    <path d="M8.2 2.6v3.6h3.3a5.6 5.6 0 0 1 0 11.2H5.2v-2.7h6.3a2.9 2.9 0 0 0 0-5.8H8.2v3.6L2.4 7.6z" />
  </Icon>
);
export const Redo = () => (
  <Icon style={{ transform: "scaleX(-1)" }}>
    <path d="M8.2 2.6v3.6h3.3a5.6 5.6 0 0 1 0 11.2H5.2v-2.7h6.3a2.9 2.9 0 0 0 0-5.8H8.2v3.6L2.4 7.6z" />
  </Icon>
);
export const Loud = () => (
  <Icon>
    <path d="M2.5 7h3.2L10 3.2v13.6L5.7 13H2.5zM12 6.2c1.3.9 2 2.2 2 3.8s-.7 2.9-2 3.8v-2c.4-.5.6-1.1.6-1.8s-.2-1.3-.6-1.8z" />
    <path d="M13.7 3.2c2.3 1.5 3.7 3.9 3.7 6.8s-1.4 5.3-3.7 6.8v-2.1c1.3-1.2 2-2.8 2-4.7s-.7-3.5-2-4.7z" />
  </Icon>
);
export const Quiet = () => (
  <Icon>
    <path d="M2.5 7h3.2L10 3.2v13.6L5.7 13H2.5zM12.2 8.3l1.4-1.4 1.7 1.7 1.7-1.7 1.4 1.4-1.7 1.7 1.7 1.7-1.4 1.4-1.7-1.7-1.7 1.7-1.4-1.4 1.7-1.7z" />
  </Icon>
);
export const Bin = () => (
  <Icon>
    <path
      d="M7.5 2h5v1.7H17v2.4H3V3.7h4.5zM4.3 7.3h11.4l-.8 10.7H5.1zM8 9.2v6.8h1.3V9.2zm2.7 0v6.8H12V9.2z"
      fillRule="evenodd"
    />
  </Icon>
);
export const Fit = () => (
  <Icon>
    <path d="M2.5 2.5H8v2.7H5.2V8H2.5zM12 2.5h5.5V8h-2.7V5.2H12zM2.5 12h2.7v2.8H8v2.7H2.5zM14.8 12h2.7v5.5H12v-2.7h2.8z" />
    <circle cx={10} cy={10} r={2.2} />
  </Icon>
);
export const Plus = () => (
  <Icon>
    <path d="M8.5 3h3v5.5H17v3h-5.5V17h-3v-5.5H3v-3h5.5z" />
  </Icon>
);
export const Minus = () => (
  <Icon>
    <path d="M3 8.5h14v3H3z" />
  </Icon>
);
export const Down = () => (
  <Icon>
    <path d="m3 6.5 2-2 5 5.2 5-5.2 2 2-7 7.3z" />
  </Icon>
);
export const Tick = () => (
  <Icon>
    <path d="m2.5 10.7 2.2-2.2 3.4 3.3 7.3-7.6 2.2 2.2-9.5 9.8z" />
  </Icon>
);
export const Save = () => (
  <Icon>
    <path d="M8.5 2.5h3v6.2h3.3L10 13.6 5.2 8.7h3.3zM3 14h2.7v1.7h8.6V14H17v4H3z" />
  </Icon>
);
export const Link = () => (
  <Icon>
    <path d="M11 2.6h6.4V9L15 6.6l-5.2 5.2-1.6-1.6L13.4 5zM2.6 5h6v2.6H5.2v7.2h7.2v-3.4H15v6H2.6z" />
  </Icon>
);
/** the two big spoons you toss a salad with */
export const Servers = () => (
  <Icon>
    <path d="M3 2.2c1.7-.5 4 .9 4.7 3 .5 1.5.2 2.7-.5 3.3l5.5 8.6-1.9 1.2-5.5-8.6c-.9.2-2-.2-2.9-1.4C1 6.5 1.3 2.7 3 2.2z" />
    <path d="m17.6 3.9-2.5 4.6.7.4 2.2-3.8.8.5c.3 2-.6 4.3-2 5.1-.6.3-1.2.4-1.7.3l-3.5 6.6-1.9-1 3.7-6.7c-.7-.9-.8-2.2 0-3.8.8-1.4 2.7-2.8 4.2-2.2z" />
  </Icon>
);
/** the mark is githubs own, from their logo page */
export const GitHub = () => (
  <Icon viewBox="0 0 16 16">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
  </Icon>
);
