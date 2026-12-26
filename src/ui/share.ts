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

export async function shareLink(lab: Lab): Promise<{ url: string; short: boolean }> {
  const id = await rpc<string>("cablesalad_save", { lab });
  if (typeof id === "string" && /^[a-z0-9]{6,10}$/.test(id)) return { url: `${location.origin}/#${id}`, short: true };
  return { url: `${location.origin}/#lab=${await pack(lab)}`, short: false };
}

/** null = no lab in this link, "gone" = there was one but i cant open it */
export async function fromLink(hash: string): Promise<Lab | "gone" | null> {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("lab=")) return (await unpack(h.slice(4))) ?? "gone";
  if (!/^[a-z0-9]{6,10}$/.test(h)) return null;
  return read(await rpc("cablesalad_open", { id: h })) ?? "gone";
}
