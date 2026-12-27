import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { gear, office, phone, pick, port, recipe, settled, start, type } from "./lab.ts";

const ticket = (page: Page, id: string) => start(page, `#ticket=${id}`);

test("opens and somebody is already using the network", async ({ page }) => {
  const bad = await start(page);
  await expect(page).toHaveTitle(/Cablesalad/);
  await expect(gear(page, /,/)).toHaveCount(phone(page) ? 4 : 5);
  if (phone(page)) await page.getByRole("button", { name: "Show the packet list" }).click();
  await expect(page.locator(".rows").getByRole("button", { name: "get" }).first()).toBeVisible({ timeout: 15_000 });
  expect(bad).toEqual([]);
});

test("ticket 1: drag a cable from the till to the switch", async ({ page }) => {
  await ticket(page, "till");
  if (phone(page)) await page.getByRole("button", { name: "Let me look" }).click();
  await settled(page);
  const [from, to] = [await port(page, "TILL"), await port(page, "SW1", 0)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 30, from.y - 40, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect(gear(page, "TILL")).toHaveAttribute("aria-label", /plugged into SW1 f0\/1/);
  if (phone(page)) await page.getByRole("button", { name: /THE TILL IS OFFLINE/ }).click();
  await expect(page.locator(".stamp")).toBeVisible();
  await page.getByRole("button", { name: "Next ticket" }).click();
  await expect(page.getByRole("heading", { name: "new laptop, half of it works" })).toBeVisible();
  // and it remembers
  await page.goto("/");
  await page.reload();
  if (phone(page)) await page.getByRole("button", { name: "Tickets" }).click();
  await expect(page.getByText("1/11")).toBeVisible();
});

test("a cable also works with two clicks, and esc drops it", async ({ page }) => {
  await ticket(page, "till");
  if (phone(page)) await page.getByRole("button", { name: "Let me look" }).click();
  await settled(page);
  const tap = async (p: { x: number; y: number }) =>
    phone(page) ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y);
  await tap(await port(page, "TILL"));
  await page.keyboard.press("Escape");
  await tap(await port(page, "SW1", 3));
  await tap(await port(page, "TILL"));
  await expect(gear(page, "TILL")).toHaveAttribute("aria-label", /plugged into SW1 f0\/4/);
});

test("pull a plug out, put it somewhere else, undo both", async ({ page }) => {
  await office(page);
  await settled(page);
  const [from, to] = [await port(page, "SW1", 1), await port(page, "SW1", 5)];
  await page.mouse.move(from.x, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 60, { steps: 5 });
  await expect(gear(page, "PC2")).toHaveAttribute("aria-label", /not plugged in/);
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(gear(page, "PC2")).toHaveAttribute("aria-label", /SW1 f0\/6/);
  await page.keyboard.press("Control+z");
  await expect(gear(page, "PC2")).toHaveAttribute("aria-label", /not plugged in/);
  await page.keyboard.press("Control+z");
  await expect(gear(page, "PC2")).toHaveAttribute("aria-label", /SW1 f0\/2/);
  await page.keyboard.press("Control+Shift+z");
  await expect(gear(page, "PC2")).toHaveAttribute("aria-label", /not plugged in/);
});

test("parts come out of the tray, by click and by drag", async ({ page }) => {
  await start(page);
  await recipe(page, /Nothing/);
  await expect(gear(page, /,/)).toHaveCount(0);
  await page.getByRole("button", { name: "Computer" }).click();
  await expect(gear(page, /,/)).toHaveCount(1);
  const part = await page.getByRole("button", { name: "Router" }).boundingBox();
  if (!part) throw new Error("no router in the tray");
  await page.mouse.move(part.x + part.width / 2, part.y + 20);
  await page.mouse.down();
  await page.mouse.move(200, 200, { steps: 8 });
  await page.mouse.up();
  // one, not two
  await expect(gear(page, /,/)).toHaveCount(2);
  await expect(gear(page, "R1")).toBeVisible();
  await page.reload();
  await expect(gear(page, /,/)).toHaveCount(2);
});

test("click a computer and its card opens", async ({ page }) => {
  await start(page);
  await settled(page);
  const pc = gear(page, "PC1");
  const [drawn, button] = [await pc.locator("xpath=..").locator("svg").first().boundingBox(), await pc.boundingBox()];
  if (!drawn || !button) throw new Error("PC1 is not on the mat");
  // the button is invisible, so nobody noticed that it was half a computer too far to the right
  expect(Math.abs(drawn.x - button.x) + Math.abs(drawn.y - button.y)).toBeLessThan(2);
  const [x, y] = [button.x + button.width / 2, button.y + button.height / 2];
  const tap = () => (phone(page) ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  await tap();
  const card = page.getByRole("region", { name: "PC1", exact: true });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Close" }).click();
  await expect(card).toHaveCount(0);
});

test("a tap opens the card and presses nothing inside it", async ({ page }) => {
  test.skip(!phone(page), "a mouse only clicks once");
  await start(page);
  await settled(page);
  // PC2 is the lowest one, the card comes up right under the finger
  const box = await gear(page, "PC2").boundingBox();
  if (!box) throw new Error("no PC2");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.6);
  await expect(page.getByRole("region", { name: "PC2", exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await expect(gear(page, "PC2")).toHaveAttribute("aria-label", /10\.0\.1\.11/);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("type commands like on a real router", async ({ page }) => {
  await office(page);
  await pick(page, "R1", "Terminal");
  await type(page, "en", "conf t", "int g0/2", "ip address 10.0.9.1 255.255.255.0", "no shut", "end");
  const log = page.getByRole("log");
  await type(page, "sh ip int br");
  await expect(log).toContainText("10.0.9.1");
  const line = page.locator(".termline input");
  await line.fill("sh run");
  await line.press("Tab");
  await expect(line).toHaveValue("sh running-config ");
  await line.fill("show ip ");
  await line.press("?");
  await expect(log).toContainText("route");
  await line.fill("");
  await line.press("ArrowUp");
  await expect(line).toHaveValue("sh ip int br");
  await type(page, "pnig 10.0.1.10");
  await expect(log).toContainText(/ping/);
});

test("the forms type the commands for you", async ({ page }) => {
  await office(page);
  await pick(page, "PC1", "Setup");
  await page.getByLabel("IP address / mask").fill("10.0.1.300");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("IP address / mask").fill("10.0.1.42/24");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(gear(page, "PC1")).toHaveAttribute("aria-label", /10\.0\.1\.42/);
  await page.getByRole("tab", { name: "Terminal" }).click();
  await expect(page.getByRole("log")).toContainText("ip 10.0.1.42/24 10.0.1.1");
});

test("a packet that dies tells you why", async ({ page }) => {
  await office(page);
  await pick(page, "PC2", "Terminal");
  await type(page, "ping -n 1 192.168.7.7");
  await expect(page.locator(".note")).toContainText(/no route|route to/i, { timeout: 20_000 });
});

test("the browser opens the page on the server", async ({ page }) => {
  await start(page);
  await pick(page, "PC2", "Browser");
  await page.getByRole("textbox", { name: "Address" }).fill("intranet.local");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await expect(page.getByRole("heading", { name: "You found the intranet" })).toBeVisible({ timeout: 20_000 });
});

test("look into a packet and take it home as a pcapng", async ({ page }) => {
  await start(page);
  if (phone(page)) await page.getByRole("button", { name: "Show the packet list" }).click();
  const get = page.locator(".rows").getByRole("button", { name: "get" }).first();
  await expect(get).toBeVisible({ timeout: 15_000 });
  await get.click();
  const inside = page.locator(".inspector");
  await expect(inside).toContainText("HTTP");
  await expect(inside.locator(".hex")).toContainText("474554"); // G E T
  await inside.getByRole("button", { name: "Close" }).click();
  if (phone(page)) return; // no save button there
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: ".pcapng" }).click();
  const file = await wait;
  expect(file.suggestedFilename()).toMatch(/\.pcapng$/);
  const bytes = readFileSync(await file.path());
  expect(bytes.readUInt32LE(0)).toBe(0x0a0d0d0a);
  expect(bytes.length).toBeGreaterThan(500);
});

test("a loop without spanning tree goes crazy", async ({ page }) => {
  await start(page);
  await recipe(page, /Three switches/);
  for (const sw of ["SW1", "SW2", "SW3"]) {
    await pick(page, sw, "Setup");
    await page.getByRole("switch", { name: "On, loops are fine" }).click();
  }
  await pick(page, "PC1", "Terminal");
  await type(page, "ping 10.0.1.99");
  await page.keyboard.press("Escape");
  await expect(page.locator(".lcd")).toContainText(/LOOP|STORM/, { timeout: 30_000 });
});

test("toss it, then send the same broken lab to a friend", async ({ page, browser }) => {
  await start(page);
  await page.getByRole("button", { name: "Toss it" }).click();
  await expect(page.getByRole("heading", { name: / lost / })).toBeVisible();
  const mine = await page.locator(".receipt").innerText();
  if (phone(page)) await page.evaluate(() => Object.assign(navigator, { share: undefined }));
  await page.getByRole("button", { name: "Ask a friend" }).click();
  await expect(page.locator(".toast")).toContainText("Copied");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const url = new URL(text.match(/https?:\S+/)?.[0] ?? "");
  const other = await browser.newContext();
  const friend = await other.newPage();
  await start(friend, url.hash);
  await expect(friend.locator(".receipt")).toContainText(mine.match(/.+ lost .+/)?.[0] ?? "nope");
  await other.close();
});

test("a link that got cut off is not the end of the world", async ({ page }) => {
  const bad = await start(page, "#lab=rubbish");
  await expect(page.locator(".toast")).toContainText("couldn't open that link");
  await expect(gear(page, /,/)).toHaveCount(phone(page) ? 4 : 5);
  expect(bad).toEqual([]);
});

test("everything works without a mouse", async ({ page }) => {
  test.skip(phone(page), "phones have no keyboard");
  await start(page);
  const pc = gear(page, "PC2");
  const before = await pc.boundingBox();
  await pc.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await pc.boundingBox())?.x).toBeGreaterThan(before?.x ?? 0);
  await page.keyboard.press("Enter");
  await page.getByLabel("port is plugged into").or(page.locator(".picker")).first().selectOption({ label: "SW1 f0/7" });
  await expect(pc).toHaveAttribute("aria-label", /SW1 f0\/7/);
  await pc.focus();
  await page.keyboard.press("Delete");
  await expect(gear(page, /,/)).toHaveCount(4);
});

test("nothing for axe to complain about", async ({ page }) => {
  await office(page);
  const found: string[] = [];
  const look = async (what: string) => {
    await page.waitForTimeout(400);
    const { violations } = await new AxeBuilder({ page }).analyze();
    for (const v of violations) found.push(`${what}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
  };
  if (phone(page)) await page.getByRole("button", { name: "Tickets" }).click();
  await look("tickets");
  await page.getByRole("button", { name: "Take the first one" }).click();
  await page.getByRole("button", { name: "I need a hint" }).click();
  await look("a ticket");
  await page.getByRole("button", { name: "Back to my own lab" }).click();
  await page.getByRole("button", { name: "Recipes" }).click();
  await look("the menu");
  await page.keyboard.press("Escape");
  for (const [dev, tabs] of [
    ["PC1", ["Setup", "Terminal", "Browser", "Memory"]],
    ["SRV", ["Setup"]],
    ["SW1", ["Setup", "Memory"]],
    ["R1", ["Setup", "Terminal", "Memory"]],
  ] as const) {
    for (const tab of tabs) {
      await pick(page, dev, tab);
      await look(`${dev} ${tab}`);
    }
  }
  expect(found).toEqual([]);
});
