import type { Lab } from "../engine/file.ts";
import { lab } from "./build.ts";

const up = (port: string, addr: string, mask = "255.255.255.0", more = "") =>
  `interface ${port}\nip address ${addr} ${mask}\n${more}\nno shutdown\n`;
const P30 = "255.255.255.252";

export type Recipe = { id: string; name: string; says: string; lab: Lab };

/** what you see when you open the site */
export const WELCOME: Lab = lab(
  "Small office",
  {
    PC1: ["pc", 640, 960, "ip 10.0.1.10/24 10.0.1.1\ndns 10.0.2.5"],
    PC2: ["pc", 850, 1000, "ip 10.0.1.11/24 10.0.1.1\ndns 10.0.2.5"],
    SW1: ["switch", 770, 730],
    R1: ["router", 1120, 540, up("g0/0", "10.0.1.1") + up("g0/1", "10.0.2.1")],
    SRV: [
      "server",
      1330,
      850,
      "ip 10.0.2.5/24 10.0.2.1\nservice http You found the intranet. There's not much here.\nservice dns\nrecord intranet.local 10.0.2.5",
    ],
  },
  ["PC1 SW1:f0/1 yellow", "PC2 SW1:f0/2 white", "SW1:f0/8 R1:g0/0 blue", "R1:g0/1 SRV red"],
);

/** same idea for a phone that stands up. one switch, everything hangs from it, and you can read the labels */
export const POCKET: Lab = lab(
  "Pocket office",
  {
    PC1: ["pc", 576, 950, "ip 10.0.1.10/24\ndns 10.0.1.5"],
    PC2: ["pc", 728, 1010, "ip 10.0.1.11/24\ndns 10.0.1.5"],
    SW1: ["switch", 725, 715],
    SRV: [
      "server",
      881,
      965,
      "ip 10.0.1.5/24\nservice http You found the intranet. There's not much here.\nservice dns\nrecord intranet.local 10.0.1.5",
    ],
  },
  ["PC1 SW1:f0/1 yellow", "PC2 SW1:f0/5 white", "SRV SW1:f0/8 red"],
);

const rip = (a: string, b: string, c: string) =>
  `${up("g0/0", a) + up("g0/1", b, P30) + up("g0/2", c, P30)}router rip\nnetwork 10.0.0.0`;

export const RECIPES: Recipe[] = [
  { id: "office", name: "Small office", says: "One switch, one router, a web server with DNS.", lab: WELCOME },
  {
    id: "home",
    name: "Your house",
    says: "DHCP, NAT and an internet provider. What your router at home does all day.",
    lab: lab(
      "Your house",
      {
        LAPTOP: ["pc", 640, 960, "ip dhcp"],
        TV: ["pc", 850, 1000, "ip dhcp"],
        SW1: ["switch", 780, 740],
        HOME: [
          "router",
          1090,
          540,
          `${up("g0/0", "192.168.0.1", undefined, "ip nat inside") + up("g0/1", "203.0.113.2", P30, "ip nat outside")}ip route 0.0.0.0 0.0.0.0 203.0.113.1\naccess-list 1 permit 192.168.0.0 0.0.0.255\nip nat inside source list 1 interface g0/1 overload\nip dhcp excluded-address 192.168.0.1 192.168.0.99\nip dhcp pool HOUSE\nnetwork 192.168.0.0 255.255.255.0\ndefault-router 192.168.0.1\ndns-server 198.51.100.53`,
        ],
        ISP: ["router", 1390, 700, up("g0/0", "203.0.113.1", P30) + up("g0/1", "198.51.100.1")],
        SW9: ["switch", 1540, 930],
        CATS: ["server", 1420, 1160, "ip 198.51.100.80/24 198.51.100.1\nservice http 10 hours of cats"],
        DNS: ["server", 1650, 1160, "ip 198.51.100.53/24 198.51.100.1\nservice dns\nrecord cats.com 198.51.100.80"],
      },
      [
        "LAPTOP SW1:f0/1",
        "TV SW1:f0/2",
        "SW1:f0/8 HOME:g0/0",
        "HOME:g0/1 ISP:g0/0 red",
        "ISP:g0/1 SW9:f0/8 purple",
        "CATS SW9:f0/1",
        "DNS SW9:f0/3",
      ],
    ),
  },
  {
    id: "square",
    name: "Four routers",
    says: "They tell each other the way with RIP. Pull out a cable and see what happens.",
    lab: lab(
      "Four routers",
      {
        A: ["pc", 520, 700, "ip 10.0.1.10/24 10.0.1.1"],
        R1: ["router", 800, 560, rip("10.0.1.1", "10.9.1.1", "10.9.4.2")],
        R2: ["router", 1300, 560, rip("10.0.2.1", "10.9.2.1", "10.9.1.2")],
        R3: ["router", 1300, 920, rip("10.0.3.1", "10.9.3.1", "10.9.2.2")],
        R4: ["router", 800, 920, rip("10.0.4.1", "10.9.4.1", "10.9.3.2")],
        B: ["server", 1580, 1060, "ip 10.0.3.10/24 10.0.3.1\nservice http you made it"],
      },
      [
        "A R1:g0/0",
        "R1:g0/1 R2:g0/2 blue",
        "R2:g0/1 R3:g0/2 yellow",
        "R3:g0/1 R4:g0/2 orange",
        "R4:g0/1 R1:g0/2 red",
        "B R3:g0/0 white",
      ],
    ),
  },
  {
    id: "triangle",
    name: "Three switches",
    says: "A loop on purpose. Spanning tree keeps one port asleep, turn it off if you dare.",
    lab: lab(
      "Three switches",
      {
        PC1: ["pc", 560, 900, "ip 10.0.1.10/24"],
        SW1: ["switch", 720, 660],
        SW2: ["switch", 1060, 460],
        SW3: ["switch", 1400, 660],
        PC2: ["pc", 1540, 900, "ip 10.0.1.11/24"],
      },
      ["PC1 SW1:f0/1", "SW1:f0/5 SW2:f0/4 blue", "SW2:f0/5 SW3:f0/4 yellow", "SW3:f0/3 SW1:f0/6 red", "PC2 SW3:f0/8"],
    ),
  },
  { id: "empty", name: "Nothing", says: "Only the mat.", lab: lab("", {}, []) },
];
