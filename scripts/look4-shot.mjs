// look v4 QA helper: screenshots of app pages in headless Chrome (GPU). Not part of the e2e.
//   node look4-shot.mjs <out.png> <path> [w=1440] [h=900] [waitMs=9000] [dsf=1] [js-to-eval-after-load]
import { chromium } from "playwright-core";
const [out, path, w = "1440", h = "900", wait = "9000", dsf = "1", js] = process.argv.slice(2);
const BASE = process.env.APP_URL ?? "http://localhost:3917";
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +dsf });
  await page.addInitScript(() => { window.__lcClawDebug = true; window.__lcGachaDebug = true; });
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => errors.push("pageerror " + e.message));
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(+wait);
  if (js) {
    const r = await page.evaluate(js);
    if (r !== undefined) console.log("eval:", JSON.stringify(r).slice(0, 2000));
    await page.waitForTimeout(3000);
  }
  await page.screenshot({ path: out, fullPage: process.env.FULL === "1" });
} finally {
  await browser.close();
}
console.log(out, errors.length ? `ERRORS: ${errors.join(" | ")}` : "0 console errors");
