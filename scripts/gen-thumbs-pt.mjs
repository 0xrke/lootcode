// Path-traced card stills (photoreal plan WP5). Offline tool: it never touches app/public/thumbs (the cards keep
// their raster stills until the user picks PT after the comparison).
//
// Usage (app dev server running, e.g. `pnpm --filter app dev -p 3917`):
//   cd scripts && node gen-thumbs-pt.mjs --compare [--only cherry,gold] [--spp 64] [--ss 2] [--exp 1]
//       renders the 4 comparison machines (2 gachas, 2 claws from the demo seed) → <out>/compare-<name>.png
//       (raster | PT side by side), <name>-pt.webp, <name>-raster.webp and stats.json.
//       Default out: shots/photoreal/impl/pt/
//   cd scripts && node gen-thumbs-pt.mjs [--out DIR] [--force]
//       every non-draft machine on devnet (same list / keys as gen-thumbs.mjs) → DIR/<key>.webp + manifest.json.
//       Default out: shots/photoreal/impl/pt/thumbs/   --limit N renders only the first N (smoke test).
// Env: APP_URL (default http://localhost:3917), CHROME_EXE (default: system Google Chrome; needs WebGPU).
//
// How: /dev/thumb-pt exposes window.__renderThumbPt(spec, opts): it mounts the production embed exactly like the
// card renderer, takes the raster card still, flattens the very same frame for three-gpu-pathtracer (WebGPU,
// wavefront) and traces 64 spp at 1200×1600 + OIDN, then downsamples to 600×800 webp (lib/pt).
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.APP_URL ?? "http://localhost:3917";
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const arg = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};
const COMPARE = flag("compare");
const OUT = resolve(arg("out", join(ROOT, COMPARE ? "shots/photoreal/impl/pt" : "shots/photoreal/impl/pt/thumbs")));
if (OUT.startsWith(join(ROOT, "app/public/thumbs"))) throw new Error("refusing to write into app/public/thumbs (production stills)");
const OPTS = { spp: Number(arg("spp", 64)), ss: Number(arg("ss", 2)), exposureTrim: arg("exp") ? Number(arg("exp")) : undefined, debugFlat: flag("debug-flat") };
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);

// demo-seed styles (scripts/seed-demo.ts): 2 gachas (red Cherry Pop, Gold Rush pedestal) + 2 claws
const COMPARE_SET = [
  { name: "cherry-pop", spec: { kind: 0, title: "Cherry Pop", style: { body: "#c8102e", accent: "#f4f4f4", trim: 0, size: 1, led: "#ffffff", globe: 0, palette: ["#ff4d6d", "#ffb703", "#8ecae6", "#90e0a0", "#c77dff", "#ffffff"] } } },
  { name: "gold-rush", spec: { kind: 0, title: "Gold Rush", style: { body: "#0b0b0d", accent: "#d4af37", trim: 2, size: 3, led: "#ffd77a", globe: 0, palette: ["#d4af37", "#1a1a1a", "#f5d77a", "#3a3a3a"] } } },
  { name: "midnight-grab", spec: { kind: 1, title: "Midnight Grab", style: { body: "#141b3c", accent: "#8a5cff", trim: 0, size: 2, led: "#22e6ff", globe: 0, palette: ["#7b3fe4", "#2f6bff", "#c0c6d0", "#a98bff", "#ffffff"] } } },
  { name: "blue-chip", spec: { kind: 1, title: "Blue Chip", style: { body: "#1f3fbf", accent: "#d4af37", trim: 2, size: 3, led: "#fff1d6", globe: 0, palette: ["#d4af37", "#e6e9ee", "#f5d77a", "#b8bec7"] } } },
];

function chromeExe() {
  if (process.env.CHROME_EXE) return process.env.CHROME_EXE;
  for (const p of ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium"]) {
    if (existsSync(p)) return p;
  }
  throw new Error("No system Chrome found; set CHROME_EXE");
}

const save = (file, dataUrl) => writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  executablePath: chromeExe(),
  headless: true,
  args: ["--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])],
});
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => log("pageerror", e.message));
  page.on("console", (m) => m.type() === "error" && log("console.error", m.text().slice(0, 300)));
  await page.goto(`${BASE}/dev/thumb-pt${COMPARE ? "" : "?list=1"}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__renderThumbPt, null, { timeout: 180_000 });
  const gpu = await page.evaluate(async () => {
    const a = await navigator.gpu?.requestAdapter();
    return a ? `${a.info?.vendor ?? "?"} ${a.info?.architecture ?? ""}`.trim() : "no WebGPU adapter";
  });
  log("webgpu:", gpu);

  let jobs;
  if (COMPARE) {
    const only = arg("only", "").split(",").filter(Boolean);
    jobs = COMPARE_SET.filter((j) => !only.length || only.some((o) => j.name.includes(o)));
  } else {
    // the machine list + keys come from /dev/thumb (same sdk listing as gen-thumbs.mjs)
    const lp = await browser.newPage();
    await lp.goto(`${BASE}/dev/thumb?list=1`, { waitUntil: "domcontentloaded" });
    await lp.waitForFunction(() => window.__thumbList, null, { timeout: 180_000 });
    const list = await lp.evaluate(() => window.__thumbList);
    await lp.close();
    if (!Array.isArray(list)) throw new Error(`machine list failed: ${list?.error}`);
    const byKey = new Map();
    for (const m of list) if (!byKey.has(m.key)) byKey.set(m.key, m);
    jobs = [...byKey.values()].map((m) => ({ name: m.key, spec: m.spec, label: m.name }))
    log(`${list.length} machines → ${jobs.length} distinct stills`);
    jobs = jobs.slice(0, Number(arg("limit", 1e9)));
  }

  const all = {};
  for (const job of jobs) {
    const file = join(OUT, COMPARE ? `${job.name}-pt.webp` : `${job.name}.webp`);
    if (!COMPARE && existsSync(file) && !flag("force")) continue;
    const t = Date.now();
    try {
      const r = await page.evaluate(([spec, opts]) => window.__renderThumbPt(spec, opts), [job.spec, OPTS]);
      save(file, r.pt);
      if (COMPARE) {
        save(join(OUT, `${job.name}-raster.webp`), r.raster);
        save(join(OUT, `compare-${job.name}.png`), r.compare);
        if (r.flat) r.flat.forEach((u, i) => save(join(OUT, `${job.name}-${i ? "live" : "flat"}-preview.png`), u));
      }
      all[job.name] = { key: r.key, rig: r.rig, look: r.look, stats: r.stats, timings: r.timings, report: { ...r.report, lights: r.report.lights } };
      const s = r.stats;
      log(`${job.name}  rig=${r.rig}  meanL raster ${s.raster.subject.meanL} / PT ${s.pt.subject.meanL} (${s.subjectMeanLDiffPct}%)  ${JSON.stringify(r.timings)}  ${Date.now() - t} ms`);
    } catch (e) {
      failed++;
      log(`FAILED ${job.name}: ${e?.message ?? e}`);
    }
  }
  writeFileSync(join(OUT, COMPARE ? "stats.json" : "manifest.json"), JSON.stringify({ generated: new Date().toISOString(), opts: OPTS, stills: all }, null, 2) + "\n");
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
