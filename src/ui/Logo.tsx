/** a fork that picked up some ethernet instead of spaghetti */
export const Fork = () => (
  <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <path d="M24 26v19" stroke="#16211d" strokeWidth={5.4} />
    <path d="M15 3v11c0 6 3 9 9 9s9-3 9-9V3M21 3v12M27 3v12" stroke="#16211d" strokeWidth={3.4} />
    <g stroke="#97470d" strokeWidth={6.6}>
      <path d="M10 13.500c5-4 23-4 28 0" />
      <path d="M9.500 19.500c6-4.500 23-4.500 29 0" />
      <path d="M38 13.500c3 2-1 4-28 6" />
      <path d="M38.500 19.500c2 5-9 6.500-14.500 6.500-9 0-13 4-13 9v3" />
    </g>
    <g stroke="#f5822e" strokeWidth={4.2}>
      <path d="M10 13.500c5-4 23-4 28 0" />
      <path d="M38 13.500c3 2-1 4-28 6" />
      <path d="M9.500 19.500c6-4.500 23-4.500 29 0" />
      <path d="M38.500 19.500c2 5-9 6.500-14.500 6.500-9 0-13 4-13 9v3" />
    </g>
    <path d="M7 37.500h8v8.500H7z" fill="#e9f1ef" stroke="#16211d" strokeWidth={1.8} />
    <path d="M9.300 43v3M11 43v3M12.700 43v3" stroke="#c9971f" strokeWidth={1} />
  </g>
);

export function Logo() {
  return (
    <svg className="logo" viewBox="0 0 236 50" width={236} height={50} aria-hidden="true">
      <Fork />
      <text x={50} y={34}>
        cablesalad
      </text>
    </svg>
  );
}
