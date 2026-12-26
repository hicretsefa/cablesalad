import type { Lab } from "../engine/file.ts";
import { cannot, type Goal, gotDhcp, opens, reaches } from "./bench.ts";
import { lab } from "./build.ts";

export type Ticket = {
  id: string;
  from: string;
  subject: string;
  body: string;
  lab: Lab;
  goals: Goal[];
  hints: string[];
  /** one line each. "TILL SW1:f0/2" on its own means plug a cable */
  solution: { dev?: string; lines: string[] }[];
  learned: string;
};

/** name -> device id, so renaming something doesnt break the check */
export const idsOf = (l: Lab): Record<string, string> =>
  Object.fromEntries(l.devices.map((d) => [/^hostname (\S+)/.exec(d.cfg)?.[1] ?? d.id, d.id]));

const ORDERS = "service http Baklava & Sons, today: 214 orders";
const up = (port: string, addr: string, mask = "255.255.255.0", more = "") =>
  `interface ${port}\nip address ${addr} ${mask}\n${more}\nno shutdown\n`;
const P30 = "255.255.255.252";

export const TICKETS: Ticket[] = [
  {
    id: "till",
    from: "Aunt Nermin, front counter",
    subject: "THE TILL IS OFFLINE",
    body: "I moved the till a little to the left to make space for the new cookies and now it says NO NETWORK. I did not touch anything else. There are 14 people in line.",
    lab: lab(
      "The till is offline",
      {
        TILL: ["pc", 760, 980, "ip 10.0.1.10/24"],
        KITCHEN: ["pc", 1010, 1010, "ip 10.0.1.11/24"],
        SW1: ["switch", 960, 760],
        ORDERS: ["server", 1280, 960, `ip 10.0.1.5/24\n${ORDERS}`],
      },
      ["KITCHEN SW1:f0/3 yellow", "ORDERS SW1:f0/8 blue"],
    ),
    goals: [opens("TILL", "10.0.1.5", "TILL can open the orders page on 10.0.1.5")],
    hints: [
      "The kitchen screen still works. What does it have that the till doesn't?",
      "Pull from the port of the TILL to any free port on SW1.",
    ],
    solution: [{ lines: ["TILL SW1:f0/1"] }],
    learned: "Always look at the cable first. Even the pros forget this one.",
  },
  {
    id: "gateway",
    from: "Dilek, accounting",
    subject: "new laptop, half of it works",
    body: "Hi, got my new laptop today. I can print but the orders page never loads. Berk sits next to me and his works fine. I typed in the numbers from the paper on the wall, I think.",
    lab: lab(
      "New laptop, half of it works",
      {
        DILEK: ["pc", 720, 980, "ip 10.0.1.20/24 10.0.1.254"],
        BERK: ["pc", 930, 1010, "ip 10.0.1.21/24 10.0.1.1"],
        PRINTER: ["pc", 1130, 1000, "ip 10.0.1.50/24 10.0.1.1"],
        SW1: ["switch", 900, 770],
        R1: ["router", 1230, 600, up("g0/0", "10.0.1.1") + up("g0/1", "10.0.2.1")],
        ORDERS: ["server", 1440, 850, `ip 10.0.2.5/24 10.0.2.1\n${ORDERS}`],
      },
      ["DILEK SW1:f0/1", "BERK SW1:f0/2", "PRINTER SW1:f0/3", "SW1:f0/8 R1:g0/0", "R1:g0/1 ORDERS"],
    ),
    goals: [
      opens("DILEK", "10.0.2.5", "DILEK can open the orders page on 10.0.2.5"),
      reaches("DILEK", "10.0.1.50", "DILEK can still reach the printer"),
    ],
    hints: [
      "Printer: same network. Orders: another network. So what does a computer need to leave its own network?",
      "Compare the settings of DILEK and BERK.",
      "The gateway has to be an address of the router. Click R1 to see which one.",
    ],
    solution: [{ dev: "DILEK", lines: ["ip 10.0.1.20/24 10.0.1.1"] }],
    learned: "The gateway is the door out of your network. Wrong door = you only see your own room.",
  },
  {
    id: "mask",
    from: "Berk, marketing (sort of)",
    subject: "orders page thinks im not there??",
    body: "my turn lol. IT guy from my cousin's place helped me set it up, he said the mask doesnt matter. now the orders page is dead but i can still print. dilek is laughing at me",
    lab: lab(
      "The mask doesn't matter, he said",
      {
        DILEK: ["pc", 720, 980, "ip 10.0.1.20/24 10.0.1.1"],
        BERK: ["pc", 930, 1010, "ip 10.0.1.21/16 10.0.1.1"],
        PRINTER: ["pc", 1130, 1000, "ip 10.0.1.50/24 10.0.1.1"],
        SW1: ["switch", 900, 770],
        R1: ["router", 1230, 600, up("g0/0", "10.0.1.1") + up("g0/1", "10.0.2.1")],
        ORDERS: ["server", 1440, 850, `ip 10.0.2.5/24 10.0.2.1\n${ORDERS}`],
      },
      ["DILEK SW1:f0/1", "BERK SW1:f0/2", "PRINTER SW1:f0/3", "SW1:f0/8 R1:g0/0", "R1:g0/1 ORDERS"],
    ),
    goals: [opens("BERK", "10.0.2.5", "BERK can open the orders page on 10.0.2.5")],
    hints: [
      "Ping 10.0.2.5 from BERK and watch. Does the packet even go to the router?",
      "The mask decides who is a neighbour. With /16, every 10.0.x.x looks like a neighbour.",
    ],
    solution: [{ dev: "BERK", lines: ["ip 10.0.1.21/24 10.0.1.1"] }],
    learned: "The mask decides between shouting down the hall and asking the router.",
  },
  {
    id: "vlan",
    from: "Murat, night shift",
    subject: "kitchen screen empty since the desk move",
    body: "They moved the desks last night and now the kitchen screen shows no orders. I'm baking from memory here. PS the guest wifi must stay away from the office stuff, the boss was very clear about that.",
    lab: lab(
      "After the desk move",
      {
        KITCHEN: ["pc", 720, 980, "ip 10.0.10.11/24"],
        TILL: ["pc", 920, 1010, "ip 10.0.10.10/24"],
        GUEST: ["pc", 1120, 1000, "ip 10.0.10.66/24"],
        SW1: [
          "switch",
          960,
          740,
          "vlan 10\nname office\nvlan 20\nname guests\ninterface f0/1\nswitchport access vlan 20\ninterface f0/2\nswitchport access vlan 10\ninterface f0/4\nswitchport access vlan 20\ninterface f0/8\nswitchport access vlan 10",
        ],
        ORDERS: ["server", 1360, 940, `ip 10.0.10.5/24\n${ORDERS}`],
      },
      ["KITCHEN SW1:f0/1", "TILL SW1:f0/2", "GUEST SW1:f0/4 white", "ORDERS SW1:f0/8"],
    ),
    goals: [
      opens("KITCHEN", "10.0.10.5", "KITCHEN can open the orders page on 10.0.10.5"),
      opens("TILL", "10.0.10.5", "TILL still can"),
      cannot("GUEST", "10.0.10.5", "GUEST still can't"),
    ],
    hints: [
      "All addresses are fine and all cables are in. So something in the middle keeps them apart.",
      "On SW1: show vlan. Which port is the kitchen on, and which VLAN is that port in?",
      "interface f0/1, then switchport access vlan 10",
    ],
    solution: [{ dev: "SW1", lines: ["interface f0/1", "switchport access vlan 10"] }],
    learned: "VLANs are a few switches living in one box. The port decides which one you talk to.",
  },
  {
    id: "trunk",
    from: "Dilek, accounting",
    subject: "2nd floor is cut off, all of us",
    body: "Since they put in the new switch upstairs nobody up here sees the orders page, and the guests complain that their tablet can't reach the music box downstairs. The electrician says the cable is 100% fine and wants to be paid.",
    lab: lab(
      "Second floor is cut off",
      {
        DILEK: ["pc", 660, 700, "ip 10.0.10.20/24"],
        TABLET: ["pc", 860, 660, "ip 10.0.20.20/24"],
        SW2: [
          "switch",
          960,
          460,
          "vlan 10\nname office\nvlan 20\nname guests\ninterface f0/1\nswitchport access vlan 10\ninterface f0/2\nswitchport access vlan 20",
        ],
        SW1: [
          "switch",
          1260,
          760,
          "vlan 10\nname office\nvlan 20\nname guests\ninterface f0/1\nswitchport access vlan 10\ninterface f0/2\nswitchport access vlan 20\ninterface f0/8\nswitchport mode trunk",
        ],
        ORDERS: ["server", 1160, 1000, `ip 10.0.10.5/24\n${ORDERS}`],
        MUSIC: ["server", 1400, 1010, "ip 10.0.20.5/24\nservice http now playing: Tarkan"],
      },
      [
        "DILEK SW2:f0/1",
        "TABLET SW2:f0/2 white",
        "SW2:f0/8 SW1:f0/8 orange",
        "ORDERS SW1:f0/1",
        "MUSIC SW1:f0/2 white",
      ],
    ),
    goals: [
      opens("DILEK", "10.0.10.5", "DILEK can open the orders page on 10.0.10.5"),
      opens("TABLET", "10.0.20.5", "TABLET can open the music box on 10.0.20.5"),
    ],
    hints: [
      "One cable between the floors, two VLANs. Can a normal port carry both?",
      "Compare show interfaces trunk on SW1 and SW2.",
      "SW2, interface f0/8, switchport mode trunk",
    ],
    solution: [{ dev: "SW2", lines: ["interface f0/8", "switchport mode trunk"] }],
    learned:
      "A trunk puts a little tag on every frame, so one cable can carry all VLANs. Both ends have to play along.",
  },
  {
    id: "loop",
    from: "Uncle Orhan, owner",
    subject: "EVERYTHING IS SLOW",
    body: "I paid for TWO cables between the switches so I want TWO cables plugged in. For safety. But when both are in, nothing works and the lights blink like a disco. Berk says unplug one. No. Fix it properly.",
    lab: lab(
      "Two cables, for safety",
      {
        TILL: ["pc", 700, 980, "ip 10.0.1.10/24"],
        SW1: ["switch", 820, 720, "no spanning-tree"],
        SW2: ["switch", 1280, 720, "no spanning-tree"],
        ORDERS: ["server", 1400, 980, `ip 10.0.1.5/24\n${ORDERS}`],
      },
      ["TILL SW1:f0/1", "SW1:f0/7 SW2:f0/1 red", "SW1:f0/8 SW2:f0/2 orange", "ORDERS SW2:f0/8"],
    ),
    goals: [
      { text: "Both cables stay plugged in", test: (b) => b.cablesBetween("SW1", "SW2") >= 2 },
      opens("TILL", "10.0.1.5", "TILL can open the orders page on 10.0.1.5"),
      { text: "The disco stops", test: (b) => b.noise() < 100 },
    ],
    hints: [
      "Ping something and look at the cables between the switches. The same broadcast goes round and round.",
      "Frames don't have a TTL like packets do, so nothing ever stops them. Something has to block one of the two cables.",
      "There's a protocol for exactly this and somebody turned it off: spanning-tree",
    ],
    solution: [
      { dev: "SW1", lines: ["spanning-tree"] },
      { dev: "SW2", lines: ["spanning-tree"] },
    ],
    learned: "Spanning tree blocks one cable and keeps it as a spare. Pull the other one out and watch it take over.",
  },
  {
    id: "return",
    from: "Selin, the new branch",
    subject: "orders page doesnt load at the new place",
    body: "Hii so the new branch opened today, yay. But the orders page just keeps loading. The guy who set up our router swears it's perfect and that he checked it three times. Can it be something on your side?",
    lab: lab(
      "It's perfect on our side",
      {
        SELIN: ["pc", 640, 900, "ip 10.0.3.10/24 10.0.3.1"],
        R2: [
          "router",
          800,
          640,
          `${up("g0/0", "10.0.3.1") + up("g0/1", "10.0.12.2", P30)}ip route 0.0.0.0 0.0.0.0 10.0.12.1`,
        ],
        R1: ["router", 1180, 600, up("g0/0", "10.0.2.1") + up("g0/1", "10.0.12.1", P30)],
        ORDERS: ["server", 1360, 880, `ip 10.0.2.5/24 10.0.2.1\n${ORDERS}`],
      },
      ["SELIN R2:g0/0", "R2:g0/1 R1:g0/1 red", "R1:g0/0 ORDERS"],
    ),
    goals: [opens("SELIN", "10.0.2.5", "SELIN can open the orders page on 10.0.2.5")],
    hints: [
      "Follow the packet. Does it arrive at ORDERS? And then what happens?",
      "Every answer needs a way back. Which router doesn't know where 10.0.3.0 is?",
      "On R1: ip route 10.0.3.0 255.255.255.0 and then the address of the next router.",
    ],
    solution: [{ dev: "R1", lines: ["ip route 10.0.3.0 255.255.255.0 10.0.12.2"] }],
    learned: 'Half of all "it doesn\'t work" is the way back, not the way there.',
  },
  {
    id: "dhcp",
    from: "Selin, the new branch",
    subject: "30 tablets, all with a weird address",
    body: "Me again. The new tablets all have an address that starts with 169.254 and none of them work. Please don't tell me to type numbers into 30 tablets. At the main shop they get their address on their own.",
    lab: lab(
      "169.254 something",
      {
        TABLET1: ["pc", 660, 960, "ip dhcp"],
        TABLET2: ["pc", 860, 1000, "ip dhcp"],
        SW3: ["switch", 820, 740],
        R1: ["router", 1160, 560, up("g0/0", "10.0.3.1") + up("g0/1", "10.0.2.1")],
        SW1: ["switch", 1400, 780],
        BRAIN: [
          "server",
          1330,
          1010,
          `ip 10.0.2.5/24 10.0.2.1\n${ORDERS}\nservice dhcp 10.0.3.100 10.0.3.150 255.255.255.0 10.0.3.1 10.0.2.5`,
        ],
      },
      ["TABLET1 SW3:f0/1", "TABLET2 SW3:f0/2", "SW3:f0/8 R1:g0/0", "R1:g0/1 SW1:f0/8", "BRAIN SW1:f0/1"],
      [{ x: 1500, y: 960, text: "BRAIN gives out addresses for both shops. 10.0.3.100 to .150 are for the tablets" }],
    ),
    goals: [
      gotDhcp("TABLET1", "10.0.3.0/24", "TABLET1 gets an address in 10.0.3.0/24 on its own"),
      opens("TABLET2", "10.0.2.5", "TABLET2 can open the orders page on 10.0.2.5"),
    ],
    hints: [
      "169.254 means: I asked for an address and nobody answered, so I made one up.",
      "Asking is a broadcast. What does a router do with broadcasts?",
      "There's a command that makes the router pass the question on. It goes on the interface where the tablets are: ip helper-address",
    ],
    solution: [{ dev: "R1", lines: ["interface g0/0", "ip helper-address 10.0.2.5"] }],
    learned: "Broadcasts stop at the router. A helper address turns the shout into a letter.",
  },
  {
    id: "acl",
    from: "Uncle Orhan, owner",
    subject: "WHERE IS MY WEBSITE",
    body: "I pay for a website and customers say it doesn't open!! Dilek made some security rules yesterday because of the hackers. Good girl. Keep the hackers out of accounting but let people see the menu please.",
    lab: lab(
      "Some security rules",
      {
        CUSTOMER: ["pc", 660, 900, "ip 198.51.100.7/24 198.51.100.1"],
        R1: [
          "router",
          960,
          620,
          `${up("g0/1", "198.51.100.1", "255.255.255.0", "ip access-group 110 in") + up("g0/0", "10.0.2.1")}access-list 110 deny ip any 10.0.2.0 0.0.0.255\naccess-list 110 permit tcp any host 10.0.2.5 eq www\naccess-list 110 permit ip any any`,
        ],
        SW1: ["switch", 1300, 780],
        MENU: ["server", 1190, 1030, "ip 10.0.2.5/24 10.0.2.1\nservice http Menu: baklava, more baklava, tea"],
        DILEK: ["pc", 1430, 1030, "ip 10.0.2.20/24 10.0.2.1"],
      },
      ["CUSTOMER R1:g0/1 red", "R1:g0/0 SW1:f0/8", "MENU SW1:f0/1", "DILEK SW1:f0/2"],
    ),
    goals: [
      opens("CUSTOMER", "10.0.2.5", "CUSTOMER can open the menu on 10.0.2.5"),
      cannot("CUSTOMER", "10.0.2.20", "CUSTOMER can't reach DILEK in accounting"),
    ],
    hints: [
      "Open the page from CUSTOMER and read the note at R1. Which rule did it?",
      "Rules are read from top to bottom and the first match wins. Is the web rule ever reached?",
      "You can't reorder a list, only delete it (no access-list 110) and type it again in the right order.",
    ],
    solution: [
      {
        dev: "R1",
        lines: [
          "no access-list 110",
          "access-list 110 permit tcp any host 10.0.2.5 eq www",
          "access-list 110 deny ip any 10.0.2.0 0.0.0.255",
          "access-list 110 permit ip any any",
        ],
      },
    ],
    learned: 'Exceptions first, big rules after. And the last line is always an invisible "deny everything".',
  },
  {
    id: "nat",
    from: "Berk, marketing (sort of)",
    subject: "switched internet providers, saved $12, no internet",
    body: "so i found a cheaper provider and plugged it into the next port. gave the router the address from the letter they sent. router can ping the outside, computers cant. boss doesnt know yet. pls hurry",
    lab: lab(
      "The cheaper provider",
      {
        TILL: ["pc", 640, 940, "ip 192.168.1.10/24 192.168.1.1"],
        BERK: ["pc", 840, 980, "ip 192.168.1.21/24 192.168.1.1"],
        SW1: ["switch", 800, 730],
        R1: [
          "router",
          1100,
          540,
          `interface g0/0\nip address 192.168.1.1 255.255.255.0\nip nat inside\nno shutdown\ninterface g0/1\ndescription old provider\nip address 192.0.2.2 ${P30}\nip nat outside\ninterface g0/2\ndescription new provider\nip address 203.0.113.2 ${P30}\nno shutdown\nip route 0.0.0.0 0.0.0.0 203.0.113.1\naccess-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface g0/1 overload`,
        ],
        ISP: ["router", 1400, 700, up("g0/0", "203.0.113.1", P30) + up("g0/1", "198.51.100.1")],
        FLOUR: ["server", 1500, 960, "ip 198.51.100.80/24 198.51.100.1\nservice http Flour shop, order before 5 pm"],
      },
      ["TILL SW1:f0/1", "BERK SW1:f0/2", "SW1:f0/8 R1:g0/0", "R1:g0/2 ISP:g0/0 red", "ISP:g0/1 FLOUR purple"],
    ),
    goals: [
      opens("BERK", "198.51.100.80", "BERK can open the flour shop on 198.51.100.80"),
      opens("TILL", "198.51.100.80", "TILL can too"),
      cannot("FLOUR", "192.168.1.10", "Nobody outside can reach TILL directly"),
    ],
    hints: [
      "The packet gets out, but look at who it says it's from. Would you know how to answer 192.168.1.21?",
      "NAT swaps the address, but only between an inside and an outside port. Look at the config of R1: which port is outside?",
      "Two things still point at the old port g0/1: ip nat outside, and the rule with overload.",
    ],
    solution: [
      { dev: "R1", lines: ["interface g0/2", "ip nat outside", "ip nat inside source list 1 interface g0/2 overload"] },
    ],
    learned: "NAT is the reason your whole house shares one address. It has to know which side is which.",
  },
  {
    id: "boss",
    from: "Uncle Orhan, owner",
    subject: "I BOUGHT THE SHOP NEXT DOOR",
    body: "The boxes are on the table and the cables are in, the rest is your job. Office goes in VLAN 30 and guests in VLAN 40. The office needs the orders page. Guests get nothing from us, not even hello. The computers already have their addresses. You have until lunch.",
    lab: lab(
      "The shop next door",
      {
        OFFICE: ["pc", 600, 960, "ip 10.0.30.10/24 10.0.30.1"],
        GUEST: ["pc", 820, 1000, "ip 10.0.40.10/24 10.0.40.1"],
        SW3: ["switch", 720, 740],
        R3: ["router", 1000, 500],
        R1: [
          "router",
          1340,
          620,
          `${up("g0/0", "10.0.2.1") + up("g0/1", "10.0.13.1", P30)}router rip\nnetwork 10.0.0.0`,
        ],
        ORDERS: ["server", 1480, 900, `ip 10.0.2.5/24 10.0.2.1\n${ORDERS}`],
      },
      ["OFFICE SW3:f0/1", "GUEST SW3:f0/2 white", "SW3:f0/8 R3:g0/0 orange", "R3:g0/1 R1:g0/1 red", "R1:g0/0 ORDERS"],
      [
        { x: 1180, y: 380, text: "R3 g0/1 should be 10.0.13.2 with mask 255.255.255.252. R1 already talks RIP" },
        { x: 460, y: 620, text: "gateways: 10.0.30.1 for the office, 10.0.40.1 for guests" },
      ],
    ),
    goals: [
      reaches("OFFICE", "10.0.30.1", "OFFICE reaches its gateway 10.0.30.1"),
      reaches("GUEST", "10.0.40.1", "GUEST reaches its gateway 10.0.40.1"),
      opens("OFFICE", "10.0.2.5", "OFFICE can open the orders page on 10.0.2.5"),
      cannot("GUEST", "10.0.2.5", "GUEST can't reach ORDERS"),
      cannot("GUEST", "10.0.30.10", "GUEST can't reach OFFICE"),
    ],
    hints: [
      "One step at a time. First SW3: two VLANs, two access ports, and a trunk to the router.",
      "One cable, two networks: R3 needs subinterfaces like g0/0.30 with encapsulation dot1q 30. And g0/0 itself needs no shutdown.",
      "Then R3 g0/1 and router rip, so R1 learns the way back. An access list on g0/0.40 keeps the guests out, but let them ping their own gateway.",
    ],
    solution: [
      {
        dev: "SW3",
        lines: [
          "vlan 30",
          "vlan 40",
          "interface f0/1",
          "switchport access vlan 30",
          "interface f0/2",
          "switchport access vlan 40",
          "interface f0/8",
          "switchport mode trunk",
        ],
      },
      {
        dev: "R3",
        lines: [
          "interface g0/0",
          "no shutdown",
          "interface g0/0.30",
          "encapsulation dot1q 30",
          "ip address 10.0.30.1 255.255.255.0",
          "interface g0/0.40",
          "encapsulation dot1q 40",
          "ip address 10.0.40.1 255.255.255.0",
          "ip access-group 140 in",
          "interface g0/1",
          "ip address 10.0.13.2 255.255.255.252",
          "no shutdown",
          "router rip",
          "network 10.0.0.0",
          "access-list 140 permit ip any host 10.0.40.1",
          "access-list 140 deny ip any 10.0.0.0 0.255.255.255",
          "access-list 140 permit ip any any",
        ],
      },
    ],
    learned:
      "VLANs, trunk, router on a stick, RIP and an access list. That's most of a networking course, before lunch.",
  },
];
