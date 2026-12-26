// ip addresses are plain unsigned 32 bit numbers in here, macs are lowercase strings

export type Ip = number;
export type Mac = string;

export const EVERYONE: Mac = "ff:ff:ff:ff:ff:ff";
export const ALL_ONES: Ip = 0xffffffff;

export function parseIp(s: string): Ip | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s.trim());
  if (!m) return null;
  let n = 0;
  for (let i = 1; i < 5; i++) {
    const byte = Number(m[i]);
    if (byte > 255) return null;
    n = n * 256 + byte;
  }
  return n;
}

/** for addresses that are typed in the code, not by a person */
export function ip(s: string): Ip {
  const n = parseIp(s);
  if (n === null) throw new Error(`not an ip: ${s}`);
  return n;
}

export const showIp = (n: Ip) => `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;

export const maskOf = (bits: number): Ip => (bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0);

/** 255.255.255.0 -> 24, and null for masks with a hole in them */
export function bitsOf(mask: Ip): number | null {
  for (let bits = 0; bits <= 32; bits++) if (maskOf(bits) === mask) return bits;
  return null;
}

export const netOf = (a: Ip, bits: number): Ip => (a & maskOf(bits)) >>> 0;
export const sameNet = (a: Ip, b: Ip, bits: number) => netOf(a, bits) === netOf(b, bits);
export const broadcastOf = (a: Ip, bits: number): Ip => (netOf(a, bits) | ~maskOf(bits)) >>> 0;
export const isMulticast = (a: Ip) => a >>> 28 === 14;
export const showNet = (a: Ip, bits: number) => `${showIp(netOf(a, bits))}/${bits}`;

/** can you give this address to a computer? /31 and /32 are allowed to use every address */
export function usable(a: Ip, bits: number): boolean {
  if (a === 0 || a >>> 24 === 127 || a >>> 24 >= 224) return false;
  return bits > 30 || (a !== netOf(a, bits) && a !== broadcastOf(a, bits));
}

/** old school A/B/C sizes, rip still thinks like this */
export const classBits = (a: Ip) => (a >>> 31 === 0 ? 8 : a >>> 30 === 2 ? 16 : 24);

/** 02 = made up address. ca:b1:e5 = cables */
export const macFor = (dev: number, port: number): Mac =>
  `02:ca:b1:e5:${dev.toString(16).padStart(2, "0")}:${port.toString(16).padStart(2, "0")}`;

export const isGroup = (m: Mac) => (Number.parseInt(m.slice(0, 2), 16) & 1) === 1;
