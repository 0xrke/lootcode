// Pre-renders the 3D card stills of every non-draft machine on devnet into app/public/thumbs/.
//
// Usage (app dev server must be running, e.g. `pnpm --filter app dev -p 3917`):
//   cd scripts && node gen-thumbs.mjs [--force] [--keep]
//     --force  re-render stills whose file already exists
//     --keep   do not delete .webp files that no current machine uses
// Env:
//   APP_URL     default http://localhost:3917
//   CHROME_EXE  default: system Google Chrome (real GPU through ANGLE/Metal; SwiftShader also works, just slower)
//
// How: opens /dev/thumb?list=1 (the app lists machines through the sdk and computes each still's key from kind + style +
// title + THUMB_VERSION), then calls window.__renderThumb(spec) on that page for each key — the same offscreen renderer
// the cards use (lib/thumbs) — and writes <key>.webp + manifest.json. MachineThumb serves a key from the manifest as a
// static file and renders anything else in the browser.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "app/public/thumbs");
const BASE = process.env.APP_URL ?? "http://localhost:3917";
const FORCE = process.argv.includes("--force");
const KEEP = process.argv.includes("--keep");
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);

function chromeExe() {
  if (process.env.CHROME_EXE) return process.env.CHROME_EXE;
  for (const p of [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
  ]) {
    if (existsSync(p)) return p;
  }
  throw new Error("No system Chrome found; set CHROME_EXE");
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  executablePath: chromeExe(),
  headless: true,
  args: ["--enable-gpu", "--ignore-gpu-blocklist", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])],
});
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  page.on("pageerror", (e) => log("pageerror", e.message));
  page.on("console", (m) => m.type() === "error" && log("console.error", m.text().slice(0, 300)));
  await page.goto(`${BASE}/dev/thumb?list=1`, { waitUntil: "domcontentloaded" });
  const gpu = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const d = gl?.getExtension("WEBGL_debug_renderer_info");
    return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  log("renderer:", gpu);
  await page.waitForFunction(() => window.__thumbList && window.__renderThumb, null, { timeout: 180_000 });
  const list = await page.evaluate(() => window.__thumbList);
  if (!Array.isArray(list)) throw new Error(`machine list failed: ${list?.error}`);
  const byKey = new Map();
  for (const m of list) if (!byKey.has(m.key)) byKey.set(m.key, m);
  log(`${list.length} machines → ${byKey.size} distinct stills`);

  const keys = [];
  for (const [key, m] of byKey) {
    const file = join(OUT, `${key}.webp`);
    if (existsSync(file) && !FORCE) {
      keys.push(key);
      continue;
    }
    const t = Date.now();
    try {
      const dataUrl = await page.evaluate((spec) => window.__renderThumb(spec), m.spec);
      const [head, b64] = dataUrl.split(",");
      if (!head.includes("image/webp")) throw new Error(`unexpected format ${head}`);
      writeFileSync(file, Buffer.from(b64, "base64"));
      keys.push(key);
      log(`${key}  ${m.name}  ${Math.round(Buffer.byteLength(b64, "base64") / 1024)} KB  ${Date.now() - t} ms`);
    } catch (e) {
      failed++;
      log(`FAILED ${key} ${m.name}: ${e?.message ?? e}`);
    }
  }

  keys.sort();
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify({ version: 1, generated: new Date().toISOString(), keys }, null, 2) + "\n");
  if (!KEEP) {
    const live = new Set(keys.map((k) => `${k}.webp`));
    for (const f of readdirSync(OUT)) if (f.endsWith(".webp") && !live.has(f)) unlinkSync(join(OUT, f));
  }
  log(`manifest: ${keys.length} stills${failed ? `, ${failed} failed` : ""}`);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
