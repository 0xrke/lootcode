// Lootcade UI end-to-end test on devnet: drives the real web app in headless Chromium with the burner wallet.
//
// Usage (app dev server must be running, e.g. `pnpm --filter app dev -p 3917`):
//   cd scripts && node ui-e2e.mjs [phases]
//   phases: comma list of fund,faucet,create,explore,gacha,me,claw,sweep (default: all, in that order)
// Env:
//   APP_URL      default http://localhost:3917
//   CHROME_EXE   default: system Google Chrome (headless=new, GPU) when installed, else the newest cached
//                playwright chromium_headless_shell (SwiftShader software WebGL: the 3D machines render slowly)
//   FUND_SOL     SOL sent from the deployer to the burner when it holds less than 0.2 SOL (default 0.5)
//   NO_SWEEP=1   keep the burner's SOL at the end
//
// The burner wallet key lives in keys/test/ui-burner.json and is injected into localStorage before the app loads,
// so the run is reproducible and the SOL can be reclaimed. Screenshots go to shots/. Any console error fails the run
// (public-RPC 429 lines are tallied separately, see isRpcNoise; RPC_429_MAX env, default 12).
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBurnInstruction, createCloseAccountInstruction } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.APP_URL ?? "http://localhost:3917";
const SHOTS = join(ROOT, "shots");
const KEY_PATH = join(ROOT, "keys/test/ui-burner.json");
const STATE_PATH = join(ROOT, "keys/test/ui-e2e-state.json");
const DEPLOYER_PATH = join(ROOT, "keys/deployer.json");
const RPC = "https://api.devnet.solana.com";
const ALL = ["fund", "faucet", "create", "explore", "gacha", "me", "claw", "sweep"];
const phases = (process.argv[2] ?? ALL.join(",")).split(",");
mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const loadKp = (p) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const state = existsSync(STATE_PATH) ? JSON.parse(readFileSync(STATE_PATH, "utf8")) : {};
const saveState = () => writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));

const SYSTEM_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
function chromeExe() {
  if (process.env.CHROME_EXE) return process.env.CHROME_EXE;
  if (existsSync(SYSTEM_CHROME)) return SYSTEM_CHROME;
  const dir = join(homedir(), "Library/Caches/ms-playwright");
  const shells = readdirSync(dir).filter((d) => d.startsWith("chromium_headless_shell-")).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const s of shells) {
    for (const sub of ["chrome-headless-shell-mac-arm64", "chrome-headless-shell-mac-x64", "chrome-headless-shell-linux64"]) {
      const p = join(dir, s, sub, "chrome-headless-shell");
      if (existsSync(p)) return p;
    }
  }
  throw new Error("No cached chromium_headless_shell; set CHROME_EXE");
}

// ---------- node-side chain helpers (balance checks, funding, sweep) ----------
const l1 = new Connection(RPC, { commitment: "confirmed" });
async function rpcRetry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 6 || !/429|Too Many|fetch failed|ECONN|timed out/i.test(String(e?.message ?? e))) throw e;
      await sleep(1000 * 2 ** i);
    }
  }
}
if (!existsSync(KEY_PATH)) writeFileSync(KEY_PATH, JSON.stringify(Array.from(Keypair.generate().secretKey)));
const burner = loadKp(KEY_PATH);
const tokenProgram = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
/** { sol, tusdc (UI units), nfts (count of decimals-0 amount-1 tokens) } for the burner wallet. */
async function balances() {
  const [lamports, toks] = await rpcRetry(() =>
    Promise.all([l1.getBalance(burner.publicKey), l1.getParsedTokenAccountsByOwner(burner.publicKey, { programId: tokenProgram })]),
  );
  let tusdc = 0;
  let nfts = 0;
  for (const { account } of toks.value) {
    const info = account.data.parsed.info;
    if (info.mint === tusdcMint) tusdc += Number(info.tokenAmount.uiAmount ?? 0);
    else if (info.tokenAmount.decimals === 0 && info.tokenAmount.amount === "1") nfts++;
  }
  return { sol: lamports / LAMPORTS_PER_SOL, tusdc, nfts };
}
const PROGRAM_ID = new PublicKey("Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ");
const tusdcMint = PublicKey.findProgramAddressSync([Buffer.from("tusdc")], PROGRAM_ID)[0].toBase58();

async function transferAll(from, to) {
  const bal = await rpcRetry(() => l1.getBalance(from.publicKey));
  const send = bal - 5000;
  if (send <= 0) return 0;
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: send }));
  await rpcRetry(() => sendAndConfirmTransaction(l1, tx, [from], { commitment: "confirmed" }));
  return send;
}

// ---------- browser ----------
const consoleErrors = [];
const results = [];
const exe = chromeExe();
const browser = await chromium.launch({
  executablePath: exe,
  args: exe.includes("headless_shell")
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
    : ["--headless=new", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
await ctx.addInitScript((sk) => {
  if (!localStorage.getItem("lootcade:devnet-burner-wallet")) localStorage.setItem("lootcade:devnet-burner-wallet", JSON.stringify(sk));
  localStorage.setItem("walletName", JSON.stringify("Burner Wallet"));
}, Array.from(burner.secretKey));
// Session burners persist between phases/runs through this file (the browser profile is fresh each run).
const LS_PATH = join(ROOT, "keys/test/ui-e2e-localstorage.json");
if (existsSync(LS_PATH)) {
  await ctx.addInitScript((entries) => {
    for (const [k, v] of Object.entries(entries)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
  }, JSON.parse(readFileSync(LS_PATH, "utf8")));
}
const page = await ctx.newPage();
// Rate-limit noise from the public devnet RPC is tallied apart from app errors. The endpoint sheds load with
// 429s even when every x-ratelimit-* budget in the response is positive (see the "L1 429" lines). Chrome logs each
// one as "Failed to load resource" although the app's rpcFetch retries it transparently, and a websocket handshake
// 429 is logged by Chrome plus rpc-websockets ("ws error: undefined"). Any other console error fails the run, and
// so does an RPC that keeps rate-limiting (more than RPC_429_MAX of these lines).
const rpcNoise = [];
const RPC_429_MAX = Number(process.env.RPC_429_MAX ?? 12);
let lastWs429 = 0;
function isRpcNoise(text, url) {
  if (url?.startsWith(RPC) && /status of 429/.test(text)) return true;
  if (/WebSocket connection to 'wss:\/\/api\.devnet\.solana\.com\/' failed: .*429/.test(text)) {
    lastWs429 = Date.now();
    return true;
  }
  return /^ws error: undefined$/.test(text) && Date.now() - lastWs429 < 1000;
}
page.on("console", (m) => {
  if (m.type() !== "error") return;
  const loc = m.location();
  const msg = `${m.text().slice(0, 400)}${loc?.url ? ` @ ${loc.url}` : ""}`;
  if (isRpcNoise(m.text(), loc?.url)) {
    rpcNoise.push(msg);
    log("[rpc 429]", msg.slice(0, 160));
    return;
  }
  consoleErrors.push(msg);
  log("[console.error]", msg);
});
page.on("pageerror", (e) => {
  consoleErrors.push(`[pageerror] ${e.message}`);
  log("[pageerror]", e.message.slice(0, 400));
});
// RPC tally (public devnet L1): requests and 429s per JSON-RPC method.
const rpcTally = {};
const rpcMethods = (req) => {
  try {
    const body = JSON.parse(req.postData() ?? "{}");
    return (Array.isArray(body) ? body : [body]).map((x) => x.method ?? "?");
  } catch {
    return ["?"];
  }
};
page.on("response", (res) => {
  if (!res.url().startsWith(RPC)) return;
  for (const m of rpcMethods(res.request())) {
    const t = (rpcTally[m] ??= { n: 0, r429: 0 });
    t.n++;
    if (res.status() === 429) {
      t.r429++;
      const h = res.headers();
      log(`L1 429 on ${m}:`, Object.entries(h).filter(([k]) => /ratelimit|retry/.test(k)).map(([k, v]) => `${k.replace("x-ratelimit-", "")}=${v}`).join(" "));
    }
  }
});
// L1 websockets (the public RPC allows ~5 concurrent per IP): logged so a handshake 429 can be traced.
const l1Ws = new Set();
page.on("websocket", (ws) => {
  if (!ws.url().startsWith(RPC.replace(/^http/, "ws"))) return;
  l1Ws.add(ws);
  log(`L1 ws open (${l1Ws.size} in this page)`);
  ws.on("close", () => l1Ws.delete(ws));
});
const toastSeen = new Set();
const toastTimer = setInterval(async () => {
  try {
    for (const t of await page.locator("[aria-live=polite] > [role=status], [aria-live=polite] > [role=alert]").allInnerTexts()) {
      const k = t.replace(/\s+/g, " ").trim();
      if (k && !toastSeen.has(k)) {
        toastSeen.add(k);
        log("toast:", k.slice(0, 200));
      }
    }
  } catch {
    /* page navigating */
  }
}, 500);

let shotN = 0;
const shots = [];
async function shot(name, { fullPage = true } = {}) {
  const file = join(SHOTS, `${String(++shotN).padStart(2, "0")}-${name}.png`);
  await page.screenshot({ path: file, fullPage }).catch((e) => log("screenshot failed", e.message));
  shots.push(file);
  log("shot:", file);
}
async function persistLocalStorage() {
  try {
    const entries = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.includes("burner")).map((k) => [k, localStorage.getItem(k)])));
    writeFileSync(LS_PATH, JSON.stringify(entries, null, 2));
  } catch {
    /* page closed */
  }
}
const mainText = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ");
const assert = (cond, msg) => {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
};
/** Waits until no toast says an action failed, and fails fast if one appears. */
async function failOnErrorToast() {
  const t = await page.locator("[aria-live=polite] > [role=alert]").allInnerTexts().catch(() => []);
  if (t.length) throw new Error(`error toast: ${t.join(" | ").replace(/\s+/g, " ").slice(0, 300)}`);
}
async function waitFor(fn, what, timeout = 120_000, every = 500) {
  const end = Date.now() + timeout;
  for (;;) {
    await failOnErrorToast();
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for ${what}`);
    await sleep(every);
  }
}
const buttonEnabled = (re) => page.evaluate((src) => [...document.querySelectorAll("button")].some((b) => new RegExp(src).test(b.textContent ?? "") && !b.disabled), re.source);
const playCta = () => page.locator("[data-testid=play-cta]");
/** Closes the reveal modal that covers the page after every result (Escape), and waits until it is gone. */
async function closeReveal(shotName) {
  const modal = page.locator("[data-testid=reveal-modal]");
  await modal.waitFor({ timeout: 15_000 });
  if (shotName) await shot(shotName);
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached", timeout: 10_000 });
}
const stagePhase = () => page.locator("[data-testid=machine-stage]").getAttribute("data-phase");
async function goto(path) {
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
}
async function waitConnected() {
  await waitFor(async () => (await page.locator(".wallet-adapter-button").first().innerText()).includes(burner.publicKey.toBase58().slice(0, 4)), "burner wallet connected", 30_000);
}

async function phase(name, fn) {
  if (!phases.includes(name)) return;
  const s = Date.now();
  log(`=== ${name}`);
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - s });
    log(`=== ${name} PASS (${((Date.now() - s) / 1000).toFixed(1)}s)`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - s, error: e.message.split("\n")[0] });
    log(`=== ${name} FAIL: ${e.message.split("\n")[0]}`);
    await shot(`${name}-FAIL`);
    throw e;
  } finally {
    await persistLocalStorage();
  }
}

/** Fills the create wizard and launches the machine; returns its address. */
async function createMachine({ claw, name, price, nft, gripPct }) {
  await goto("/create");
  await waitConnected();
  await page.getByRole("button", { name: "1. Type" }).waitFor({ timeout: 30_000 });
  if (claw) await page.locator("button", { hasText: "Insert a coin, steer the claw" }).click();
  // look v4: the Look step is colours only (main colour + up to two accents); everything else is derived
  await page.getByRole("button", { name: "2. Look" }).click();
  const [main, accent] = claw ? ["Cobalt", "Sunshine"] : ["Mint", "Grape"];
  await page.getByRole("radiogroup", { name: "Main colour", exact: true }).getByRole("radio", { name: main, exact: true }).click();
  await page.getByRole("button", { name: "Add accent" }).click();
  await page.getByRole("radiogroup", { name: "Accent", exact: true }).getByRole("radio", { name: accent, exact: true }).click();
  const caption = `${main} + ${accent}`;
  await waitFor(async () => (await page.locator("aside[aria-label='Live preview']").innerText()).includes(caption), `preview caption "${caption}"`, 10_000, 250);
  assert((await page.getByRole("img", { name: claw ? "Ball shades" : "Capsule shades" }).locator("i").count()) === 6, "6 derived ball shades");
  await shot(`${claw ? "claw" : "gacha"}-create-look`, { fullPage: false });
  await page.getByRole("button", { name: "3. Basics" }).click();
  await page.getByPlaceholder("Critter Capsules").fill(name);
  await page.locator("select").first().selectOption("tUSDC");
  await page.getByLabel(/Price per pull/).fill(price);
  if (claw && gripPct) {
    await page.getByRole("button", { name: "4. Odds" }).click();
    await page.getByLabel(/Claw grip/).fill(gripPct);
  }
  await page.getByRole("button", { name: "5. Prizes" }).click();
  await page.getByRole("heading", { name: "Your wallet" }).waitFor();
  const tusdcBtn = page.locator("main button", { hasText: "tUSDC" }).first();
  await tusdcBtn.waitFor({ timeout: 60_000 });
  await tusdcBtn.click();
  if (nft) {
    const nftBtn = page.locator("main button:not([disabled])", { hasText: "NFT" }).first();
    await nftBtn.waitFor({ timeout: 30_000 });
    await nftBtn.click();
  }
  await shot(`${claw ? "claw" : "gacha"}-create-prizes`);
  await page.getByRole("button", { name: "6. Review" }).click();
  await shot(`${claw ? "claw" : "gacha"}-create-review`);
  await page.getByRole("button", { name: /Create, fund/ }).click();
  await page.waitForURL(/\/m\/[1-9A-HJ-NP-Za-km-z]{32,44}$/, { timeout: 180_000 });
  const addr = page.url().split("/m/")[1];
  log("created:", addr);
  return addr;
}

/**
 * Collects every session on the page (the active one in the play card plus "Your other sessions here", e.g. an
 * earlier ×1 purchase): clicks a "Collect prizes" button and waits until that session is gone (claimed + closed).
 */
async function collect() {
  const btns = () => page.getByRole("button", { name: /^Collect prizes/ });
  for (let n = await btns().count(), i = 0; n > 0; n = await btns().count(), i++) {
    assert(i < 6, "sessions keep coming back after collect");
    await btns().first().click();
    await waitFor(async () => (await btns().count()) < n, `session collected (${n} to go)`, 240_000, 1000);
  }
  await waitFor(async () => [...toastSeen].some((t) => /Claim/.test(t)), "claim toast", 30_000);
}

let exitCode = 0;
try {
  await phase("fund", async () => {
    const b = await balances();
    log("burner", burner.publicKey.toBase58(), b);
    const fund = Number(process.env.FUND_SOL ?? 0.5);
    if (b.sol < 0.2) {
      const deployer = loadKp(DEPLOYER_PATH);
      const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: burner.publicKey, lamports: Math.round(fund * LAMPORTS_PER_SOL) }));
      await rpcRetry(() => sendAndConfirmTransaction(l1, tx, [deployer], { commitment: "confirmed" }));
      log(`funded burner with ${fund} SOL`);
    }
  });

  await phase("faucet", async () => {
    await goto("/faucet");
    await page.getByText("Everything here is test money").waitFor({ timeout: 30_000 });
    await waitConnected();
    await shot("faucet-before");
    const before = await balances();
    await page.getByRole("button", { name: "Mint a starter pack" }).click();
    await waitFor(() => buttonEnabled(/^Mint a starter pack$/), "starter pack minted", 240_000, 1000);
    const after = await waitFor(async () => {
      const b = await balances();
      return b.tusdc >= before.tusdc + 1000 && b.nfts >= before.nfts + 3 ? b : null;
    }, "starter pack balances on chain", 60_000, 3000);
    log("balances after faucet:", after);
    await waitFor(async () => (await mainText()).includes(`You hold ${after.nfts} NFT`), "faucet UI shows the NFTs", 60_000, 1000);
    await shot("faucet-after");
  });

  await phase("create", async () => {
    state.gachaName = `UI E2E Gacha ${Date.now().toString(36).slice(-4)}`;
    const before = await balances();
    state.gacha = await createMachine({ claw: false, name: state.gachaName, price: "1", nft: true });
    saveState();
    await playCta().waitFor({ timeout: 60_000 });
    const after = await balances();
    log("balances after create:", after);
    assert(Math.abs(before.tusdc - 50 - after.tusdc) < 1e-6, `50 tUSDC moved into the vault (${before.tusdc} -> ${after.tusdc})`);
    assert(after.nfts === before.nfts - 1, "1 NFT moved into the vault");
    await shot("gacha-machine-page");
  });

  await phase("explore", async () => {
    await goto("/");
    const tile = page.locator(`a[href="/m/${state.gacha}"]`).first();
    await waitFor(async () => (await tile.count()) > 0, "new machine on the explore grid", 90_000, 1000);
    await tile.scrollIntoViewIfNeeded();
    await shot("explore");
    await tile.click();
    await page.waitForURL(new RegExp(`/m/${state.gacha}$`), { timeout: 30_000 });
    await page.getByRole("heading", { name: state.gachaName }).waitFor({ timeout: 60_000 });
  });

  await phase("gacha", async () => {
    if (!page.url().endsWith(state.gacha)) await goto(`/m/${state.gacha}`);
    await waitConnected();
    const before = await balances();
    // Paying only buys credits (one signature); every capsule is launched by the player: the "Turn the crank" button,
    // Space / Enter on the focused stage, or dragging the 3D crank. "Turn all" pulls what is left in one request.
    await playCta().waitFor({ timeout: 60_000 });
    const rows = () => page.locator("h3:has-text('Your results') + ul > li");
    const ctaText = async () => (await playCta().innerText()).replace(/\s+/g, " ").trim();
    const progress = async () => (await page.locator("[data-testid=turn-progress]").innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    const modal = page.locator("[data-testid=reveal-modal]");
    const won = [];

    /** Buys `n` credits and checks that nothing plays until the player turns the crank. */
    const buy = async (n) => {
      await page.getByRole("radio", { name: `×${n}`, exact: true }).click();
      const label = new RegExp(`^Buy ${n} pulls? · ${n} tUSDC`);
      await waitFor(async () => label.test(await ctaText()) && (await playCta().isEnabled()), `Buy ${n} · ${n} tUSDC ready`, 60_000);
      await shot(`gacha-buy${n}-cta`);
      const hist = await rows().count();
      await playCta().click();
      await waitFor(
        async () => new RegExp(`^Turn the crank \\(${n} left\\)`).test(await ctaText()) && (await playCta().isEnabled()),
        `bought ${n}: "Turn the crank (${n} left)"`,
        180_000,
        250,
      );
      await sleep(2500);
      assert((await stagePhase()) === "ready", `after paying the machine waits for the player (phase ${await stagePhase()})`);
      assert((await rows().count()) === hist, "paying alone pulls nothing");
      assert((await modal.count()) === 0, "no reveal after paying");
      if (n > 1) assert((await progress()).startsWith(`Turn 1 of ${n}`), `progress "Turn 1 of ${n}" (got "${await progress()}")`);
      await shot(`gacha-bought${n}`);
    };

    /** One turn of the crank (CTA click or Space on the focused stage) = one capsule; returns the result row. */
    const turnOnce = async (how, name) => {
      const hist = await rows().count();
      if (how === "space") {
        await page.locator("[data-testid=gacha-stage]").focus();
        await page.keyboard.press("Space");
      } else await playCta().click();
      await waitFor(async () => (await stagePhase()) === "playing", `${name}: crank turned -> pull in flight`, 60_000, 100);
      const animStart = Date.now();
      await sleep(1000);
      await shot(`gacha-${name}-anim`);
      assert((await rows().count()) === hist, `${name}: result not listed before the animation ends`);
      assert((await modal.count()) === 0, `${name}: no reveal before the animation ends`);
      await waitFor(async () => ["ready", "idle"].includes(await stagePhase()), `${name} animation finished`, 60_000, 100);
      log(`${name} animation: ${Date.now() - animStart} ms`);
      await waitFor(async () => (await rows().count()) > hist, `${name} result listed`, 10_000);
      const row = rows().first();
      const chips = await row.locator("div > span").count();
      assert(chips === 1, `${name}: one capsule per turn (got ${chips})`);
      const text = (await row.innerText()).replace(/\s+/g, " ");
      log(`${name} result:`, text);
      return (await row.locator("div > span").first().innerText()).trim();
    };

    // ×1: buy one pull, then turn the crank with the button -> the single reveal.
    await buy(1);
    won.push(await turnOnce("cta", "turn1x1"));
    await closeReveal("gacha-x1-reveal");
    assert((await page.locator("[data-testid=credits]").count()) === 0, "the ×1 credit is used");

    // ×5: buy five, turn #1 with Space on the stage and #2 with the button (quick reveals, no modal in between),
    // come back later (reload: the credits left need no new payment), then "Turn all" for the last three.
    await buy(5);
    await turnOnce("space", "turn1of5");
    assert((await modal.count()) === 0, "no modal between turns");
    await waitFor(async () => /^Turn the crank \(4 left\)/.test(await ctaText()) && (await playCta().isEnabled()), "Turn the crank (4 left)", 30_000);
    assert((await progress()).startsWith("Turn 2 of 5"), `progress "Turn 2 of 5" (got "${await progress()}")`);
    assert(/Turn 1 of 5/.test(await page.locator("[data-testid=last-pull]").first().innerText()), "quick reveal card shows Turn 1 of 5");
    await shot("gacha-turn2of5-ready");
    // phone (390×844, viewport shots): the play card, and the sticky bar once the card is scrolled away
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("[data-testid=play-card]").evaluate((el) => el.scrollIntoView({ block: "center" }));
    await sleep(800);
    await shot("gacha-phone-card", { fullPage: false });
    await page.evaluate(() => document.getElementById("odds")?.scrollIntoView());
    await sleep(800);
    await shot("gacha-phone-bar", { fullPage: false });
    await page.setViewportSize({ width: 1280, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await turnOnce("cta", "turn2of5");
    await waitFor(async () => /^Turn the crank \(3 left\)/.test(await ctaText()), "Turn the crank (3 left)", 30_000);

    await page.reload({ waitUntil: "domcontentloaded" });
    await waitConnected();
    await waitFor(async () => /^Turn the crank \(3 left\)/.test(await ctaText()) && (await playCta().isEnabled()), "after a reload: Turn the crank (3 left), no new payment", 90_000);
    const turnAll = page.locator("[data-testid=turn-all]");
    assert(/^Turn all \(3 left\)/.test((await turnAll.innerText()).trim()), "Turn all (3 left)");
    assert((await progress()).startsWith("Turn 3 of 5"), `progress "Turn 3 of 5" after reload (got "${await progress()}")`);
    await shot("gacha-resumed");
    await turnAll.click();
    await waitFor(async () => (await stagePhase()) === "playing", "Turn all: pull 3 in one request -> animation", 120_000, 100);
    await sleep(1200);
    await shot("gacha-turnall-anim");
    assert((await modal.count()) === 0, "Turn all: no reveal before the animation ends");
    await waitFor(async () => (await modal.count()) > 0, "session summary after the last capsule", 90_000, 250);
    const head = (await modal.innerText()).replace(/\s+/g, " ");
    assert(/all 5 pulls of your session/.test(head), `summary covers the whole session (got "${head.slice(0, 160)}")`);
    const cards = await modal.locator("ul > li p").allInnerTexts();
    assert(cards.length === 5, `summary shows 5 capsules (got ${cards.length})`);
    log("session summary:", cards.join(" | "));
    won.push(...cards.map((t) => t.trim()));
    await closeReveal("gacha-summary");
    assert((await page.locator("[data-testid=credits]").count()) === 0, "all 5 credits used (no prepaid credits left)");
    await shot("gacha-pulled");
    state.gachaPulls = 6;
    saveState();

    const prizes = won.filter((t) => !/^(no prize|Empty capsule)$/.test(t));
    const tusdcWins = prizes.filter((t) => /tUSDC/.test(t)).length;
    const nftWins = prizes.length - tusdcWins;
    log("won:", prizes, { tusdcWins, nftWins });

    await collect();
    const after = await waitFor(async () => {
      const b = await balances();
      return Math.abs(b.tusdc - (before.tusdc - 6 + 10 * tusdcWins)) < 1e-6 && b.nfts === before.nfts + nftWins ? b : null;
    }, "collected prizes on chain", 60_000, 3000);
    log("balances after collect:", after);
    await shot("gacha-collected");
    // The faucet page shows wallet balances: they must reflect the prizes.
    await goto("/faucet");
    await waitFor(async () => (await mainText()).includes(`You hold ${after.nfts} NFT`) && (await mainText()).includes(`${after.tusdc.toLocaleString("en-US", { maximumFractionDigits: 2 })}`), "UI balances updated", 60_000, 1000).catch(async (e) => {
      log("faucet text:", (await mainText()).slice(0, 300));
      throw e;
    });
    await shot("balances-after-collect");
  });

  await phase("me", async () => {
    await goto("/me");
    await waitConnected();
    const row = page.locator("div.flex.flex-wrap.items-center.gap-4", { has: page.locator(`a[href="/m/${state.gacha}"]`) }).first();
    await waitFor(async () => (await row.count()) > 0, "machine listed on /me", 90_000, 1000);
    const withdraw = row.getByRole("button", { name: /^Withdraw .*tUSDC/ });
    await waitFor(async () => (await withdraw.count()) > 0 && (await withdraw.isEnabled()), "revenue to withdraw", 90_000, 1000);
    log("me row:", (await row.innerText()).replace(/\s+/g, " "));
    await shot("me-revenue");
    const before = await balances();
    await withdraw.click();
    await waitFor(async () => [...toastSeen].some((t) => /Withdraw revenue/.test(t) && !/fail/i.test(t)) && (await row.getByRole("button", { name: /^Withdraw revenue$/ }).count()) > 0, "revenue withdrawn", 90_000, 1000);
    const after = await waitFor(async () => {
      const b = await balances();
      return b.tusdc > before.tusdc ? b : null;
    }, "revenue on chain", 60_000, 3000);
    log(`revenue received: ${(after.tusdc - before.tusdc).toFixed(6)} tUSDC`);
    const pulls = state.gachaPulls ?? 6;
    assert(Math.abs(after.tusdc - before.tusdc - 0.95 * pulls) < 1e-6, `creator received 95% of ${pulls} tUSDC`);
    log("me row after:", (await row.innerText()).replace(/\s+/g, " "));
    await shot("me-withdrawn");
  });

  await phase("claw", async () => {
    // The claw machine is reused between runs (its 5 balls are won over time); a new one is made once it no longer plays.
    if (state.claw) {
      await goto(`/m/${state.claw}`);
      const cta = page.locator("[data-testid=play-cta], button:has-text('Sold out'), button:has-text('This machine has ended'), button:has-text('Not live yet')").first();
      const label = await waitFor(async () => {
        const t = await cta.innerText({ timeout: 1000 });
        return /Play ×|Next round|Sold out|ended|Not live/.test(t) ? t : null;
      }, "claw CTA state", 60_000, 500);
      if (!/Play ×|Next round/.test(label)) {
        log(`claw ${state.claw} no longer plays (${label.trim()}), creating a new one`);
        delete state.claw;
      }
    }
    if (!state.claw) {
      state.clawName = `UI E2E Claw ${Date.now().toString(36).slice(-4)}`;
      state.claw = await createMachine({ claw: true, name: state.clawName, price: "1", nft: false, gripPct: "60" });
      saveState();
    }
    await waitConnected();
    const before = await balances();
    const coin = playCta();
    await coin.waitFor({ timeout: 60_000 });
    await page.getByRole("radio", { name: "×1", exact: true }).click();
    await waitFor(async () => /^Play ×1 · 1 tUSDC/.test(await coin.innerText()) && (await coin.isEnabled()), "Play ×1 · 1 tUSDC enabled", 60_000);
    await shot("claw-machine-page");
    await coin.click();
    await page.getByText("Steer the claw, then DROP!").first().waitFor({ timeout: 120_000 });
    await waitFor(async () => (await stagePhase()) === "ready", "claw ready to steer", 30_000);
    // the 3D round is live (steering unlocked) once the DROP button shows
    await page.locator("[data-testid=claw-drop]").waitFor({ timeout: 60_000 });
    // Steer with the keyboard (focus the stage first) and the on-screen pad.
    await page.locator("[data-testid=machine-stage]").click({ position: { x: 20, y: 20 } }).catch(() => {});
    for (const k of ["ArrowLeft", "ArrowUp", "ArrowRight"]) {
      await page.keyboard.down(k);
      await sleep(500);
      await page.keyboard.up(k);
    }
    // on-screen joystick (touch): drag the knob towards the back-left for a moment
    const js = await page.locator("[data-testid=claw-joystick]").boundingBox();
    await page.mouse.move(js.x + js.width / 2, js.y + js.height / 2);
    await page.mouse.down();
    await page.mouse.move(js.x + js.width * 0.2, js.y + js.height * 0.25, { steps: 5 });
    await sleep(700);
    await page.mouse.up();
    await shot("claw-steered");
    assert((await page.locator("h3:has-text('Your results') + ul > li").count()) === 0, "claw result not revealed before DROP");
    // DROP fires the ER pull; the claw holds its grip until the VRF result lands
    await page.locator("[data-testid=claw-drop]").click();
    await waitFor(async () => (await stagePhase()) === "playing", "claw drop -> pull in flight", 60_000, 100);
    const animStart = Date.now();
    // Film strip of the outcome animation (stage only): 4 frames, 1.2 s apart.
    for (let i = 0; i < 4; i++) {
      const file = join(SHOTS, `${String(++shotN).padStart(2, "0")}-claw-anim-${i}.png`);
      await page.locator("[data-testid=machine-stage]").screenshot({ path: file }).catch(() => {});
      shots.push(file);
      await sleep(1200);
    }
    await waitFor(async () => (await stagePhase()) === "idle", "claw animation finished", 60_000, 250);
    log(`claw outcome animation: ${Date.now() - animStart} ms`);
    await waitFor(async () => (await page.locator("h3:has-text('Your results') + ul > li").count()) > 0, "claw result in the panel", 10_000);
    const row = (await page.locator("h3:has-text('Your results') + ul > li").first().innerText()).replace(/\s+/g, " ");
    log("claw result:", row);
    const win = /tUSDC/.test(row);
    await closeReveal("claw-reveal");
    await shot("claw-result");
    await collect();
    const after = await waitFor(async () => {
      const b = await balances();
      return Math.abs(b.tusdc - (before.tusdc - 1 + (win ? 10 : 0))) < 1e-6 ? b : null;
    }, "claw prize/refund on chain", 60_000, 3000);
    log("balances after claw collect:", after, win ? "(won)" : "(missed)");
    await shot("claw-collected");
  });

  await phase("sweep", async () => {
    if (process.env.NO_SWEEP) return;
    // Session burners that were not reclaimed by the app (e.g. after a failed run).
    if (existsSync(LS_PATH)) {
      for (const [k, v] of Object.entries(JSON.parse(readFileSync(LS_PATH, "utf8")))) {
        if (k === "lootcade:devnet-burner-wallet") continue;
        const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(v)));
        const sent = await transferAll(kp, burner.publicKey).catch(() => 0);
        if (sent) log(`reclaimed ${sent / LAMPORTS_PER_SOL} SOL from ${k}`);
      }
    }
    // Burn the burner's test tokens/NFTs and close its token accounts (rent back to the burner), in chunks.
    const toks = await rpcRetry(() => l1.getParsedTokenAccountsByOwner(burner.publicKey, { programId: tokenProgram }));
    const ixs = toks.value.flatMap(({ pubkey, account }) => {
      const info = account.data.parsed.info;
      const amount = BigInt(info.tokenAmount.amount);
      const mint = new PublicKey(info.mint);
      return [
        ...(amount > 0n ? [createBurnInstruction(pubkey, mint, burner.publicKey, amount)] : []),
        createCloseAccountInstruction(pubkey, burner.publicKey, burner.publicKey),
      ];
    });
    for (let i = 0; i < ixs.length; i += 10) {
      const tx = new Transaction().add(...ixs.slice(i, i + 10));
      await rpcRetry(() => sendAndConfirmTransaction(l1, tx, [burner], { commitment: "confirmed" }));
    }
    if (toks.value.length) log(`closed ${toks.value.length} token accounts of the burner`);
    const deployer = loadKp(DEPLOYER_PATH);
    const sent = await transferAll(burner, deployer.publicKey);
    log(`returned ${sent / LAMPORTS_PER_SOL} SOL from the burner to the deployer`);
  });
} catch {
  exitCode = 1;
} finally {
  clearInterval(toastTimer);
  await browser.close();
}

console.log("\n==== UI E2E SUMMARY");
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(8)} ${(r.ms / 1000).toFixed(1)}s${r.error ? `  ${r.error}` : ""}`);
console.log("L1 RPC requests (method: total / 429):", Object.entries(rpcTally).map(([m, t]) => `${m}: ${t.n}/${t.r429}`).join(", "));
console.log(`console errors: ${consoleErrors.length}`);
console.log(`public RPC rate-limit lines (not app errors, max ${RPC_429_MAX}): ${rpcNoise.length}`);
if (rpcNoise.length > RPC_429_MAX) {
  console.log("  too many: the app is hammering the RPC or the endpoint is unusable right now");
  exitCode = 1;
}
for (const e of consoleErrors) console.log("  -", e.slice(0, 300));
console.log("screenshots:");
for (const s of shots) console.log("  ", s);
if (consoleErrors.length) exitCode = 1;
process.exit(exitCode);
