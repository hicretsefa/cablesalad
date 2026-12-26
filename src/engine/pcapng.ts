// a capture file wireshark can open. pcapng and not plain pcap because this one can name every cable
// and put a comment on a packet, so the reason it died shows up inside wireshark too

const LE = true;

function block(type: number, body: Uint8Array): Uint8Array {
  const len = 12 + body.length;
  const out = new Uint8Array(len);
  const v = new DataView(out.buffer);
  v.setUint32(0, type, LE);
  v.setUint32(4, len, LE);
  out.set(body, 8);
  v.setUint32(len - 4, len, LE);
  return out;
}

const pad = (n: number) => (4 - (n % 4)) % 4;

function options(list: [code: number, text: string][]): Uint8Array {
  const enc = new TextEncoder();
  const parts = list.map(([code, text]) => {
    const t = enc.encode(text);
    const b = new Uint8Array(4 + t.length + pad(t.length));
    const v = new DataView(b.buffer);
    v.setUint16(0, code, LE);
    v.setUint16(2, t.length, LE);
    b.set(t, 4);
    return b;
  });
  return join([...parts, new Uint8Array(parts.length ? 4 : 0)]);
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export type Shot = { ms: number; cable: number; bytes: Uint8Array; comment?: string };

export function pcapng(cables: string[], shots: Shot[], startedAt = Date.now()): Uint8Array {
  const head = new Uint8Array(16);
  const h = new DataView(head.buffer);
  h.setUint32(0, 0x1a2b3c4d, LE);
  h.setUint16(4, 1, LE);
  h.setBigInt64(8, -1n, LE);

  const ifaces = cables.map((name) => {
    const b = new Uint8Array(8);
    const v = new DataView(b.buffer);
    v.setUint16(0, 1, LE); // ethernet
    v.setUint32(4, 262144, LE);
    return block(1, join([b, options([[2, name]])]));
  });

  const packets = shots.map((s) => {
    const b = new Uint8Array(20 + s.bytes.length + pad(s.bytes.length));
    const v = new DataView(b.buffer);
    const us = BigInt(Math.round((startedAt + s.ms) * 1000));
    v.setUint32(0, s.cable, LE);
    v.setUint32(4, Number(us >> 32n), LE);
    v.setUint32(8, Number(us & 0xffffffffn), LE);
    v.setUint32(12, s.bytes.length, LE);
    v.setUint32(16, s.bytes.length, LE);
    b.set(s.bytes, 20);
    return block(6, s.comment ? join([b, options([[1, s.comment]])]) : b);
  });

  const app = options([[4, "cablesalad.vercel.app"]]);
  return join([block(0x0a0d0d0a, join([head, app])), ...ifaces, ...packets]);
}
