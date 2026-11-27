// look v4 QA: the create wizard's Look step and its live preview for 1 / 2 / 3 colours, both machine kinds.
// Usage (dev server running): cd scripts && node look4-wizard.mjs
// Writes shots/look4/wizard-*.png and shots/look4/preview/<kind>-<n>-<swatches>.png (the preview panel only).
// Read-only: connects the e2e burner wallet (keys/test/ui-burner.json) but never signs anything.
import { chromium } from "playwright-core";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "shots/look4");
const BASE = process.env.APP_URL ?? "http://localhost:3917";
mkdirSync(join(OUT, "preview"), { recursive: true });
const sk = JSON.parse(readFileSync(join(ROOT, "keys/test/ui-burner.json"), "utf8"));

// combos: [main, accent?, accent2?] by swatch label
const COMBOS = [
  ["Bubblegum"],
  ["Cobalt"],
  ["Mint"],
  ["Sunshine"],
  ["Grape", "Ice"],
  ["Cherry", "Gold"],
  ["Mint", "Grape"],
  ["Black & gold"],
  ["Magenta", "Cobalt", "Sunshine"],
  ["Ice", "Mint", "Bubblegum"],
  ["Tangerine", "Cherry", "Lime"],
  ["Lime", "Cobalt", "Sunshine"],
];

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"],
});
const errors = [];
async function newPage(viewport, dsf = 1) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: dsf });
  await ctx.addInitScript((k) => {
    if (!localStorage.getItem("lootcade:devnet-burner-wallet")) localStorage.setItem("lootcade:devnet-burner-wallet", JSON.stringify(k));
    localStorage.setItem("walletName", JSON.stringify("Burner Wallet"));
    sessionStorage.removeItem("lootcade:create-draft:v1");
  }, sk);
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 300)));
  page.on("pageerror", (e) => errors.push("pageerror " + e.message));
  await page.goto(`${BASE}/create`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "2. Look" }).waitFor({ timeout: 60_000 });
  return page;
}
const group = (page, label) => page.getByRole("radiogroup", { name: label, exact: true });

/** Sets the Look step to a combo through the UI (main swatch, then "Add accent" + swatch per accent). */
async function setCombo(page, combo) {
  // drop extra accents
  for (let n = await page.getByRole("button", { name: /^Remove / }).count(); n > 0; n--) await page.getByRole("button", { name: /^Remove / }).last().click();
  await group(page, "Main colour").getByRole("radio", { name: combo[0], exact: true }).click();
  const labels = ["Accent", "Second accent"];
  for (let i = 1; i < combo.length; i++) {
    if (!(await group(page, labels[i - 1]).count())) await page.getByRole("button", { name: "Add accent" }).click();
    await group(page, labels[i - 1]).getByRole("radio", { name: combo[i], exact: true }).click();
  }
}

try {
  // desktop Look step + previews
  const page = await newPage({ width: 1440, height: 900 });
  for (const kind of ["gacha", "claw"]) {
    await page.getByRole("button", { name: "1. Type" }).click();
    if (kind === "claw") await page.locator("button", { hasText: "Insert a coin, steer the claw" }).click();
    else await page.locator("button", { hasText: "Players buy credits and pull capsules" }).click();
    await page.getByRole("button", { name: "2. Look" }).click();
    await page.waitForTimeout(9000); // 3D mount
    for (const combo of COMBOS) {
      await setCombo(page, combo);
      await page.waitForTimeout(1800); // live restyle + env re-capture
      const name = `${kind}-${combo.length}-${combo.join("-").replace(/[^a-z0-9-]+/gi, "").toLowerCase()}`;
      await page.locator("aside[aria-label='Live preview'] > div").first().screenshot({ path: join(OUT, "preview", `${name}.png`) });
      console.log("preview", name);
    }
    await setCombo(page, ["Grape", "Ice"]);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(OUT, `wizard-look-desktop-${kind}.png`) });
  }
  await page.getByRole("button", { name: "6. Review" }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, "wizard-review-desktop.png"), fullPage: true });

  // phone
  const phone = await newPage({ width: 390, height: 844 }, 3);
  await phone.getByRole("button", { name: "2. Look" }).click();
  await setCombo(phone, ["Cherry", "Gold"]);
  await phone.waitForTimeout(8000);
  await phone.screenshot({ path: join(OUT, "wizard-look-phone.png"), fullPage: true });
} finally {
  await browser.close();
}
console.log(errors.length ? `ERRORS (${errors.length}): ${errors.join(" | ")}` : "0 console errors");
