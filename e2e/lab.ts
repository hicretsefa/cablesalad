import { expect, type Locator, type Page } from "@playwright/test";
import type { Kind } from "../src/engine/world.ts";
import { portSpot, SIZE } from "../src/ui/geometry.ts";

/** opens the app. the database is off in tests, so nobody fills it with junk */
export async function start(page: Page, hash = "") {
  const bad: string[] = [];
  page.on("pageerror", (e) => bad.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) bad.push(m.text());
  });
  await page.route("**/rest/v1/rpc/**", (r) => r.abort());
  await page.goto(`/${hash}`);
  await expect(gear(page, /./).first()).toBeVisible();
  return bad;
}

/** phones start with a smaller lab. this one has the router in it */
export async function office(page: Page) {
  await start(page);
  if (phone(page)) await recipe(page, /Small office/);
}

export const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 760;

/** a device on the mat */
export const gear = (page: Page, name: string | RegExp): Locator =>
  page.locator(".dev").getByRole("button", { name: typeof name === "string" ? new RegExp(`^${name},`) : name });

const KIND: [RegExp, Kind][] = [
  [/computer/, "pc"],
  [/server/, "server"],
  [/switch/, "switch"],
  [/router/, "router"],
  [/hub/, "hub"],
];

/** where port n is on the screen right now */
export async function port(page: Page, name: string, n = 0) {
  const dev = gear(page, name);
  const about = (await dev.getAttribute("aria-label")) ?? "";
  const kind = KIND.find(([r]) => r.test(about.split(",")[1]))?.[1];
  const box = await dev.locator("xpath=..").locator("svg").first().boundingBox();
  if (!kind || !box) throw new Error(`cant find ${name}`);
  const z = box.width / SIZE[kind].w;
  const p = portSpot(kind, n);
  return { x: box.x + box.width / 2 + p.x * z, y: box.y + box.height / 2 + p.y * z };
}

/** the camera glides after most things */
export async function settled(page: Page) {
  const at = () => page.locator(".world").evaluate((e) => (e as HTMLElement).style.transform);
  await expect
    .poll(async () => {
      const a = await at();
      await page.waitForTimeout(120);
      return a === (await at());
    })
    .toBe(true);
}

export async function pick(page: Page, name: string, tab?: string) {
  // enter on an open one would close it again
  if (!(await page.getByRole("region", { name, exact: true }).isVisible())) {
    await gear(page, name).focus();
    await page.keyboard.press("Enter");
  }
  if (tab) await page.getByRole("tab", { name: tab }).click();
}

export async function type(page: Page, ...lines: string[]) {
  const line = page.locator(".termline input");
  for (const l of lines) {
    await line.fill(l);
    await line.press("Enter");
  }
}

export const recipe = async (page: Page, name: RegExp) => {
  await page.getByRole("button", { name: "Recipes" }).click();
  await page.getByRole("button", { name }).click();
  await settled(page);
};
