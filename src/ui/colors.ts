import type { Flavour } from "../engine/packet.ts";

export const CABLE: Record<string, { skin: string; rim: string; name: string }> = {
  blue: { skin: "#2f7fd8", rim: "#174a86", name: "blue" },
  red: { skin: "#e2453c", rim: "#8c211c", name: "red" },
  yellow: { skin: "#f6c534", rim: "#9a7410", name: "yellow" },
  white: { skin: "#eceee9", rim: "#8f9791", name: "white" },
  orange: { skin: "#f5822e", rim: "#97470d", name: "orange" },
  purple: { skin: "#9a68d6", rim: "#573389", name: "purple" },
  black: { skin: "#3a4145", rim: "#14181a", name: "black" },
};

/** paper color of the little envelopes */
export const ENVELOPE: Record<Flavour, string> = {
  arp: "#ffd84d",
  icmp: "#ffffff",
  error: "#ff7a6b",
  tcp: "#a9dcff",
  http: "#6fb8ff",
  dns: "#ffb066",
  dhcp: "#ffa9d2",
  rip: "#cdbcff",
  stp: "#c9d3cd",
};

const VLANS = ["#ffffff", "#ffd84d", "#7fd0ff", "#ff9d8a", "#b9f08d", "#e3b6ff", "#ffb8dc"];
/** vlan 1 is white, everything else gets a color that stays the same */
export const vlanColor = (v: number) => (v === 1 ? VLANS[0] : VLANS[1 + ((Math.floor(v / 10) + (v % 10) * 3) % 6)]);
