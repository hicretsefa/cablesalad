import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const b = await chromium.launch({ channel: "chrome" });
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto("http://localhost:3102/#ticket=till");
await p.waitForTimeout(1500);
const out = await p.evaluate(() =>
  Object.fromEntries(
    [...document.querySelectorAll(".dev")].map((d) => [
      d.querySelector("button")?.getAttribute("aria-label")?.split(",")[0],
      d.querySelector("svg").outerHTML,
    ]),
  ),
);
for (const [k, v] of Object.entries(out)) writeFileSync(process.argv[2] + "/" + k + ".svg", v);
console.log(
  Object.entries(out)
    .map(([k, v]) => k + " " + v.length)
    .join("\n"),
);
await b.close();
