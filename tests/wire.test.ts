import { describe, expect, it } from "vitest";
import { ip } from "../src/engine/addr.ts";
import type { Frame, Ipv4 } from "../src/engine/packet.ts";
import { pcapng } from "../src/engine/pcapng.ts";
import { checksum, encode } from "../src/engine/wire.ts";
import { net } from "./help.ts";

const A = "02:ca:b1:e5:01:01";
const B = "02:ca:b1:e5:02:01";
const frame = (body: Ipv4["body"]): Frame => ({
  trace: 1,
  src: A,
  dst: B,
  body: { is: "ip", src: ip("192.168.0.1"), dst: ip("192.168.0.199"), ttl: 64, id: 0, body },
});
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join(" ");

describe("bytes on the wire", () => {
  it("the checksum matches the example from wikipedia", () => {
    const b = [0x45, 0, 0, 0x73, 0, 0, 0x40, 0, 0x40, 0x11, 0, 0, 0xc0, 0xa8, 0, 1, 0xc0, 0xa8, 0, 0xc7];
    expect(checksum(b)).toBe(0xb861);
  });

  it("an arp question looks exactly like the rfc says", () => {
    const w = encode({
      trace: 1,
      src: A,
      dst: "ff:ff:ff:ff:ff:ff",
      body: { is: "arp", op: 1, sha: A, spa: ip("10.0.0.1"), tha: "00:00:00:00:00:00", tpa: ip("10.0.0.2") },
    });
    expect(hex(w.bytes.subarray(0, 42))).toBe(
      "ff ff ff ff ff ff 02 ca b1 e5 01 01 08 06 00 01 08 00 06 04 00 01 02 ca b1 e5 01 01 0a 00 00 01 00 00 00 00 00 00 0a 00 00 02",
    );
    expect(w.bytes.length).toBe(60);
  });

  it("checksums add up to zero when you check them the way a real computer does", () => {
    const frames = [
      frame({ is: "icmp", type: 8, code: 0, id: 7, seq: 1 }),
      frame({
        is: "udp",
        sport: 5000,
        dport: 53,
        body: { is: "dns", id: 9, reply: false, name: "a.bc", answer: null },
      }),
      frame({
        is: "tcp",
        sport: 5000,
        dport: 80,
        seq: 1,
        ack: 2,
        syn: false,
        fin: false,
        rst: false,
        psh: true,
        acks: true,
        data: new TextEncoder().encode("odd"),
      }),
    ];
    for (const f of frames) {
      const { bytes } = encode(f);
      expect(checksum(bytes, 14, 34)).toBe(0);
      const len = ((bytes[16] << 8) | bytes[17]) - 20;
      const pseudo =
        f.body.is === "ip" && f.body.body.is !== "icmp"
          ? [...bytes.subarray(26, 34), 0, bytes[23], len >> 8, len & 255]
          : [];
      expect(checksum([...pseudo, ...bytes.subarray(34, 34 + len)])).toBe(0);
    }
  });

  it("every byte of every header belongs to one line in the inspector", () => {
    const n = net(
      {
        A: ["pc", 0, 0, "ip dhcp"],
        B: ["pc", 0, 0],
        SW: ["switch", 0, 0],
        SW2: ["switch", 0, 0],
        R1: [
          "router",
          0,
          0,
          "interface g0/0\nip address 10.0.1.1 255.255.255.0\nno shutdown\ninterface g0/1\nip address 10.0.2.1 255.255.255.0\nno shutdown\nip dhcp pool L\nnetwork 10.0.1.0 255.255.255.0\ndefault-router 10.0.1.1\nrouter rip\nnetwork 10.0.0.0",
        ],
        SRV: ["server", 0, 0, "ip 10.0.1.250/24\nservice http hi\nservice dns\nrecord x.y 10.0.1.250"],
      },
      ["A SW:f0/1", "SW:f0/7 SW2:f0/7", "SW2:f0/1 R1:g0/0", "SRV SW:f0/2", "R1:g0/1 B"],
    );
    n.type("A", "dns 10.0.1.250");
    n.page("A", "x.y");
    n.type("A", "ipconfig /renew");
    n.world.run(n.world.now + 12_000);
    const kinds = new Set<string>();
    for (const s of n.world.seen) {
      const w = encode(s.frame);
      const last = w.layers[w.layers.length - 1];
      kinds.add(last.name);
      const covered = w.layers.flatMap((l) => l.fields).reduce((sum, f) => sum + f.to - f.from, 0);
      expect(covered + (w.bytes.length === 60 ? 60 - Math.max(...last.fields.map((f) => f.to)) : 0)).toBe(
        w.bytes.length,
      );
    }
    expect([...kinds].sort()).toEqual(["ARP", "DHCP", "DNS", "HTTP", "RIP", "Spanning tree", "TCP"]);
  });

  it("the capture file has a name for every cable and the reason of death as a comment", () => {
    const file = pcapng(
      ["PC1 to SW1"],
      [{ ms: 1, cable: 0, bytes: new Uint8Array(61), comment: "R1: no route" }],
      1_700_000_000_000,
    );
    const v = new DataView(file.buffer);
    expect(v.getUint32(0, true)).toBe(0x0a0d0d0a);
    let at = 0;
    const types: number[] = [];
    while (at < file.length) {
      const len = v.getUint32(at + 4, true);
      expect(len % 4).toBe(0);
      expect(v.getUint32(at + len - 4, true)).toBe(len);
      types.push(v.getUint32(at, true));
      at += len;
    }
    expect(types).toEqual([0x0a0d0d0a, 1, 6]);
    expect(new TextDecoder().decode(file)).toMatch(/PC1 to SW1[\s\S]*R1: no route/);
  });
});
