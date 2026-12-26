import { type Lab, read } from "../engine/file.ts";

// a lab fits into a link: json, squeezed with deflate, in letters that urls like.
// if the database is awake you get a short link instead

const API = "https://lmadtqswztlycxhrlfmy.supabase.co/rest/v1/rpc";
// this one is allowed to be public, it can only call the two functions below
const KEY = "sb_publishable_BtA-iVjigWEHLoj5lnDjJg_KjTKlFaG";

async function pipe(
  data: Uint8Array,
  by: CompressionStream | DecompressionStream,
  max = Infinity,
): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(by as ReadableWritablePair<Uint8Array, Uint8Array>)
    .getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // a tiny link can unpack to gigabytes if somebody is mean
    if (size > max) {
      await reader.cancel();
      throw new Error("too big");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const toUrl = (b: Uint8Array) =>
  btoa(Array.from(b, (x) => String.fromCharCode(x)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fromUrl = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export async function pack(lab: Lab): Promise<string> {
  return toUrl(await pipe(new TextEncoder().encode(JSON.stringify(lab)), new CompressionStream("deflate-raw")));
}

export async function unpack(s: string): Promise<Lab | null> {
  try {
    const raw = await pipe(fromUrl(s), new DecompressionStream("deflate-raw"), 400_000);
    return read(JSON.parse(new TextDecoder().decode(raw)));
  } catch {
    return null;
  }
}

async function rpc<T>(name: string, args: object): Promise<T | null> {
  try {
    const r = await fetch(`${API}/${name}`, {
      method: "POST",
      headers: { apikey: KEY, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(6000),
    });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

const ID = /^[a-z0-9]{6,10}$/;

/** with a seed its a dare: whoever opens it gets the same lab, broken the same way */
export async function shareLink(lab: Lab, seed?: number): Promise<{ url: string; short: boolean }> {
  const id = await rpc<string>("cablesalad_save", { lab });
  const short = typeof id === "string" && ID.test(id);
  const what = short ? id : `lab=${await pack(lab)}`;
  return { url: `${location.origin}/#${what}${seed ? `~${seed}` : ""}`, short };
}

export const ticketLink = (id: string) => `${location.origin}/#ticket=${id}`;

/** null = nothing in this link, "gone" = there was something but i cant open it */
export type Found = { lab: Lab; seed?: number } | { ticket: string } | "gone" | null;

export async function fromLink(hash: string): Promise<Found> {
  const [what, tail] = hash.replace(/^#/, "").replace(/%7e/i, "~").split("~");
  if (what.startsWith("ticket=")) return { ticket: what.slice(7) };
  const long = what.startsWith("lab=");
  if (!long && !ID.test(what)) return null;
  const lab = long ? await unpack(what.slice(4)) : read(await rpc("cablesalad_open", { id: what }));
  if (!lab) return "gone";
  return /^[1-9]\d{0,6}$/.test(tail ?? "") ? { lab, seed: Number(tail) } : { lab };
}

/** phones have a proper share sheet, computers get it on the clipboard. false = nothing worked */
export async function give(url: string, text = ""): Promise<"sent" | "copied" | false> {
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ url, text: text || undefined });
      return "sent";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "sent";
    }
  }
  try {
    await navigator.clipboard.writeText(text ? `${text} ${url}` : url);
    return "copied";
  } catch {
    return false;
  }
}
