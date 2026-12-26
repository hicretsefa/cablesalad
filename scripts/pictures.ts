// makes the icons, the link preview and everything you see in the readme, from the real app.
// needs the app running (npm run dev), then:  npm run pictures  or only one of them:  npm run pictures gif
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { port } from "../e2e/lab.ts";

const base = process.env.BASE_URL ?? "http://localhost:3102";
const what = process.argv.slice(2);
const want = (n: string) => !what.length || what.includes(n);
const browser = await chromium.launch({ channel: "chrome" });
mkdirSync("docs", { recursive: true });

const open = async (hash: string, width: number, height: number, scale = 1) => {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
    hasTouch: width < 700,
    isMobile: width < 700,
  });
  const page = await ctx.newPage();
  await page.goto(`${base}/${hash}`);
  await page.waitForTimeout(600);
  return page;
};

const save = async (page: Page, path: string) => {
  const jpg = path.endsWith(".jpg");
  await page.screenshot({ path, type: jpg ? "jpeg" : "png", quality: jpg ? 88 : undefined });
  console.log("saved", path);
  await page.context().close();
};

if (want("icons")) {
  const svg = readFileSync("public/icon.svg", "utf8").replace(/ rx="11"/, "");
  for (const [size, path] of [
    [180, "public/apple-icon.png"],
    [192, "public/icon-192.png"],
    [512, "public/icon-512.png"],
  ] as const) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<body style="margin:0">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}`);
    await page.screenshot({ path });
    await page.close();
    console.log("saved", path);
  }
}

if (want("og")) {
  const page = await open("", 1200, 630);
  // only the mat, closer, with room for the headline
  await page.addStyleTag({
    content:
      ".side,.recorder,.tray,.top>:not(h1){display:none!important}.top h1{position:fixed;right:64px;bottom:40px;scale:1.75;transform-origin:100% 100%}",
  });
  await page.keyboard.press("0");
  await page.waitForTimeout(700);
  await page.mouse.move(600, 330);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -17);
  await page.keyboard.up("Control");
  await page.mouse.move(1150, 20);
  await page.waitForTimeout(2650);
  await save(page, "public/og.png");
}

if (want("stills")) {
  const lab = await open("", 1440, 900, 1.5);
  await lab.getByRole("button", { name: /^PC1,/ }).press("Enter");
  await lab.getByRole("tab", { name: "Terminal" }).click();
  await lab.waitForTimeout(3500);
  await lab.keyboard.type("ping 10.0.2.99");
  await lab.keyboard.press("Enter");
  await lab.waitForTimeout(8500);
  await save(lab, "docs/lab.jpg");

  const inside = await open("", 1440, 900, 1.5);
  await inside.waitForTimeout(7000);
  await inside.locator(".rows").getByRole("button", { name: "get" }).first().click();
  await inside.waitForTimeout(400);
  await inside.locator(".inspector dd", { hasText: "GET" }).first().hover();
  await inside.waitForTimeout(200);
  await save(inside, "docs/packet.jpg");

  const phone = await open("#ticket=vlan", 390, 844, 2);
  await save(phone, "docs/phone.jpg");
}

if (want("gif")) {
  const ctx = await browser.newContext({ viewport: { width: 1120, height: 700 } });
  const page = await ctx.newPage();
  // time stands still between frames, so it never stutters
  await page.clock.install();
  await page.goto(`${base}/#ticket=till`);
  await page.clock.runFor(1500);
  await page.addStyleTag({
    content: "#fake{position:fixed;z-index:99;width:26px;pointer-events:none;filter:drop-shadow(1px 2px 1px #0008)}",
  });
  await page.evaluate(() => {
    const el = document.createElement("div");
    el.id = "fake";
    el.innerHTML =
      '<svg viewBox="0 0 20 24"><path d="M2 1v18l4.5-4 3 7 3.5-1.5-3-6.8H16z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.append(el);
    addEventListener("pointermove", (e) => {
      el.style.left = `${e.clientX - 2}px`;
      el.style.top = `${e.clientY - 1}px`;
    });
  });
  const frames: Buffer[] = [];
  const MS = 70;
  const film = async (n: number, each?: (part: number) => Promise<void>) => {
    for (let i = 1; i <= n; i++) {
      await each?.(i / n);
      await page.clock.runFor(MS);
      frames.push(await page.screenshot());
    }
  };
  const ease = (t: number) => t * t * (3 - 2 * t);
  let at = { x: 620, y: 420 };
  const go = async (to: { x: number; y: number }, n: number) => {
    const from = at;
    await film(n, (t) =>
      page.mouse.move(
        from.x + (to.x - from.x) * ease(t),
        from.y + (to.y - from.y) * ease(t) - Math.sin(t * Math.PI) * 12,
      ),
    );
    at = to;
  };
  const [till, sw] = [await port(page, "TILL"), await port(page, "SW1", 0)];
  await page.mouse.move(at.x, at.y);
  await film(9);
  await go(till, 9);
  await film(3);
  await page.mouse.down();
  await go({ x: till.x - 40, y: till.y - 70 }, 6);
  await go(sw, 11);
  await film(2);
  await page.mouse.up();
  await film(8);
  await go({ x: 560, y: 380 }, 8);
  await film(88);
  await ctx.close();
  console.log(frames.length, "frames");

  // the gif gets put together in a browser too, so i dont need a png decoder
  const maker = await browser.newPage();
  await maker.goto(base);
  const lib = `data:text/javascript;base64,${readFileSync("node_modules/gifenc/dist/gifenc.esm.js").toString("base64")}`;
  const samples = [0, 30, 60, frames.length - 1].map((i) => frames[i].toString("base64"));
  await maker.evaluate(
    async ([lib, samples, MS]) => {
      const { GIFEncoder, quantize, applyPalette } = await import(lib as string);
      const pixels = async (png: string) => {
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const img = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const c = new OffscreenCanvas(img.width, img.height).getContext("2d");
        if (!c) throw new Error("no canvas");
        c.drawImage(img, 0, 0);
        return c.getImageData(0, 0, img.width, img.height);
      };
      const some = await Promise.all((samples as string[]).map(pixels));
      const all = new Uint8ClampedArray(some.reduce((n, s) => n + s.data.length, 0));
      some.reduce((n, s) => {
        all.set(s.data, n);
        return n + s.data.length;
      }, 0);
      // 255 colors, and the last one means: same as the frame before
      const palette = [...quantize(all, 255), [0, 0, 0]];
      const gif = GIFEncoder();
      let old: Uint8Array | null = null;
      Object.assign(window, {
        add: async (png: string, hold: number) => {
          const { data, width, height } = await pixels(png);
          const now: Uint8Array = applyPalette(data, palette.slice(0, 255));
          const out = old ? now.map((v, i) => (v === old?.[i] ? 255 : v)) : now;
          gif.writeFrame(out, width, height, {
            palette: old ? undefined : palette,
            delay: (MS as number) + hold,
            transparent: old !== null,
            transparentIndex: 255,
            dispose: 1,
          });
          old = now;
        },
        done: () => {
          gif.finish();
          let s = "";
          for (const b of gif.bytes() as Uint8Array) s += String.fromCharCode(b);
          return btoa(s);
        },
      });
    },
    [lib, samples, MS],
  );
  type Maker = { add: (png: string, hold: number) => Promise<void>; done: () => string };
  for (const [i, f] of frames.entries()) {
    await maker.evaluate(
      ([png, hold]) => (window as unknown as Maker).add(png as string, hold as number),
      [f.toString("base64"), i === frames.length - 1 ? 2500 : 0],
    );
  }
  const out = Buffer.from(await maker.evaluate(() => (window as unknown as Maker).done()), "base64");
  writeFileSync("docs/cablesalad.gif", out);
  console.log("saved docs/cablesalad.gif", Math.round(out.length / 1024), "kB");
}
await browser.close();
