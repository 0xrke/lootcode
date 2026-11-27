/**
 * Seeds the 8 demo machines of the design brief (§2) on devnet. Idempotent: machines use fixed ids under the
 * creator key, so a re-run only prints the ones that already exist (LIVE/ENDED), and rebuilds a DRAFT left by an
 * interrupted run (unfund + close_draft, then create again). Minted NFTs are recorded in keys/seed-demo-state.json
 * and reused.
 *
 *   cd scripts && npx tsx seed-demo.ts --dry-run    # plan + cost estimate, sends nothing
 *   cd scripts && npx tsx seed-demo.ts              # create what is missing
 *
 * env: SEED_KEYPAIR (default keys/deployer.json), APP_URL (NFT metadata host, default https://lootcade.fun:
 *      metadata uri = `${APP_URL}/api/nft/<critter-id>`), RPC_URL / ER_RPC_URL.
 *
 * Scaling vs the brief: prices and token prizes × 0.1 (tUSDC from the devnet faucet), at most 20 wins per machine;
 * BONK (m7) is replaced by SOL; NFT prizes are "Capsule Critters" Metaplex NFTs (supply 1, one prize per NFT).
 * Declared values (EV/RTP) are in tUSDC base units, SOL valued at SOL_USD (150). With ≤ 20 wins the brief's prize
 * sizes would pay out 1.5–4.5× the revenue, so each machine's token/SOL amounts and NFT values are scaled by one
 * factor to hit the brief's RTP (91% Cherry Pop … 96% Gold Rush at launch); tier ratios are kept.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { generateSigner, keypairIdentity, percentAmount } from "@metaplex-foundation/umi";
import { createNft, mplTokenMetadata } from "@metaplex-foundation/mpl-token-metadata";
import { fromWeb3JsKeypair } from "@metaplex-foundation/umi-web3js-adapters";
import { base58 } from "@metaplex-foundation/umi/serializers";
import {
  DEFAULT_RPC,
  KIND,
  LootcadeClient,
  ODDS,
  PRIZE_KIND,
  STATUS,
  ata,
  machineEV,
  machinePda,
  statePda,
  tusdcMintPda,
  type MachineStyle,
  type PrizeInput,
} from "@lootcade/sdk";
import { ROOT, addrLink, loadKp, makeConnections, retry, walletOf } from "./lib/devnet";

const DRY = process.argv.includes("--dry-run");
const APP_URL = (process.env.APP_URL ?? "https://lootcade.fun").replace(/\/$/, "");
const SOL_USD = 150;
const TUSDC = tusdcMintPda();
const STATE_FILE = join(ROOT, "keys/seed-demo-state.json");
/** Fixed machine ids: ID_BASE + n (n = 1..8). */
const ID_BASE = BigInt(0x5eed_0000);

const usdc = (x: number) => BigInt(Math.round(x * 1_000_000));

type CritterId =
  | "star-dragon" | "nebula-fox" | "thunder-axolotl" | "astro-hamster" | "rain-duck" | "sushi-seal" | "boba-panda"
  | "toast-bunny" | "cloud-sheep" | "mochi-cat" | "sprout-frog" | "acorn-hedgehog";
const titleCase = (id: string) => id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

/** A tier row: tUSDC, SOL or one Capsule Critter NFT (qty 1 per NFT). */
type Tier =
  | { t: "usdc"; amount: number; qty: number; rarity: number }
  | { t: "sol"; amount: number; qty: number; rarity: number }
  | { t: "nft"; critter: CritterId; rarity: number; value: number };

interface DemoMachine {
  n: number;
  name: string;
  kind: number;
  grip?: number;
  price: number; // tUSDC
  /** Target RTP from the brief: every prize amount / declared value is scaled by one factor to reach it. */
  rtp: number;
  style: MachineStyle;
  tiers: Tier[];
}

const R = { C: 0, R: 1, E: 2, L: 3 } as const;
const style = (s: Omit<MachineStyle, "version">): MachineStyle => ({ version: 1, ...s });

const MACHINES: DemoMachine[] = [
  {
    n: 1, name: "Cherry Pop", kind: KIND.GACHA, price: 0.1, rtp: 0.91,
    style: style({ body: "#c8102e", accent: "#f4f4f4", trim: 0, size: 1, led: "#ffffff", globe: 0,
      palette: ["#ff4d6d", "#ffb703", "#8ecae6", "#90e0a0", "#c77dff", "#ffffff"] }),
    tiers: [
      { t: "usdc", amount: 5, qty: 1, rarity: R.L },
      { t: "usdc", amount: 0.8, qty: 2, rarity: R.E },
      { t: "nft", critter: "astro-hamster", rarity: R.R, value: 0.15 },
      { t: "nft", critter: "rain-duck", rarity: R.R, value: 0.15 },
      { t: "nft", critter: "sushi-seal", rarity: R.R, value: 0.15 },
      { t: "nft", critter: "boba-panda", rarity: R.R, value: 0.15 },
      { t: "usdc", amount: 0.03, qty: 12, rarity: R.C },
    ],
  },
  {
    n: 2, name: "Midnight Grab", kind: KIND.CLAW, grip: 4000, price: 0.2, rtp: 0.89,
    style: style({ body: "#141b3c", accent: "#8a5cff", trim: 0, size: 2, led: "#22e6ff", globe: 0,
      palette: ["#7b3fe4", "#2f6bff", "#c0c6d0", "#a98bff", "#ffffff"] }),
    tiers: [
      { t: "usdc", amount: 15, qty: 1, rarity: R.L },
      { t: "nft", critter: "thunder-axolotl", rarity: R.E, value: 1.2 },
      { t: "usdc", amount: 0.5, qty: 4, rarity: R.R },
      { t: "usdc", amount: 0.1, qty: 12, rarity: R.C },
    ],
  },
  {
    n: 3, name: "Matcha Mini", kind: KIND.GACHA, price: 0.025, rtp: 0.9,
    style: style({ body: "#8cae68", accent: "#c9a55a", trim: 1, size: 0, led: "#fff5e0", globe: 0,
      palette: ["#f3eedd", "#7fa35b", "#b9d39a"] }),
    tiers: [
      { t: "nft", critter: "nebula-fox", rarity: R.L, value: 0.5 },
      { t: "sol", amount: 0.001, qty: 3, rarity: R.R },
      { t: "usdc", amount: 0.01, qty: 14, rarity: R.C },
    ],
  },
  {
    n: 4, name: "Tangerine Tower", kind: KIND.CLAW, grip: 3500, price: 0.5, rtp: 0.9,
    style: style({ body: "#ff7a1a", accent: "#ffffff", trim: 3, size: 3, led: "#fff1d6", globe: 0,
      palette: ["#ff8c32", "#ffffff", "#ffd23f", "#ffb36b"] }),
    tiers: [
      { t: "usdc", amount: 25, qty: 1, rarity: R.L },
      { t: "sol", amount: 0.01, qty: 2, rarity: R.E },
      { t: "usdc", amount: 1, qty: 4, rarity: R.R },
      { t: "usdc", amount: 0.3, qty: 10, rarity: R.C },
    ],
  },
  {
    n: 5, name: "Bubblegum Cloud", kind: KIND.GACHA, price: 0.05, rtp: 0.92,
    style: style({ body: "#ff9ec7", accent: "#fff6fb", trim: 3, size: 2, led: "#ffd1e8", globe: 0,
      palette: ["#ffb3d1", "#c8a2ff", "#a8d8ff", "#aef0d1", "#fff1a8"] }),
    tiers: [
      { t: "nft", critter: "star-dragon", rarity: R.L, value: 1.2 },
      { t: "nft", critter: "nebula-fox", rarity: R.E, value: 0.25 },
      { t: "nft", critter: "thunder-axolotl", rarity: R.E, value: 0.25 },
      { t: "nft", critter: "astro-hamster", rarity: R.R, value: 0.06 },
      { t: "nft", critter: "rain-duck", rarity: R.R, value: 0.06 },
      { t: "nft", critter: "sushi-seal", rarity: R.R, value: 0.06 },
      { t: "nft", critter: "boba-panda", rarity: R.R, value: 0.06 },
      { t: "nft", critter: "toast-bunny", rarity: R.C, value: 0.02 },
      { t: "nft", critter: "cloud-sheep", rarity: R.C, value: 0.02 },
      { t: "nft", critter: "mochi-cat", rarity: R.C, value: 0.02 },
      { t: "nft", critter: "sprout-frog", rarity: R.C, value: 0.02 },
      { t: "nft", critter: "acorn-hedgehog", rarity: R.C, value: 0.02 },
    ],
  },
  {
    n: 6, name: "Blue Chip", kind: KIND.CLAW, grip: 3000, price: 1, rtp: 0.945,
    style: style({ body: "#1f3fbf", accent: "#d4af37", trim: 2, size: 3, led: "#fff1d6", globe: 0,
      palette: ["#d4af37", "#e6e9ee", "#f5d77a", "#b8bec7"] }),
    tiers: [
      { t: "nft", critter: "star-dragon", rarity: R.L, value: 12 },
      { t: "usdc", amount: 5, qty: 1, rarity: R.E },
      { t: "nft", critter: "nebula-fox", rarity: R.R, value: 2.5 },
      { t: "nft", critter: "nebula-fox", rarity: R.R, value: 2.5 },
      { t: "usdc", amount: 0.8, qty: 4, rarity: R.C },
    ],
  },
  {
    n: 7, name: "Mint Condition", kind: KIND.CLAW, grip: 4500, price: 0.05, rtp: 0.9,
    style: style({ body: "#7fe0c0", accent: "#ffffff", trim: 0, size: 0, led: "#f5fffb", globe: 0,
      palette: ["#7fe0c0", "#ffffff", "#b8f2e6", "#5fd3bc"] }),
    tiers: [
      { t: "sol", amount: 0.05, qty: 1, rarity: R.L },
      { t: "usdc", amount: 0.1, qty: 3, rarity: R.R },
      { t: "usdc", amount: 0.02, qty: 12, rarity: R.C },
    ],
  },
  {
    n: 8, name: "Gold Rush", kind: KIND.GACHA, price: 2.5, rtp: 0.96,
    style: style({ body: "#0b0b0d", accent: "#d4af37", trim: 2, size: 3, led: "#ffd77a", globe: 0,
      palette: ["#d4af37", "#1a1a1a", "#f5d77a", "#3a3a3a"] }),
    tiers: [
      { t: "usdc", amount: 100, qty: 1, rarity: R.L },
      { t: "usdc", amount: 15, qty: 2, rarity: R.E },
      { t: "usdc", amount: 2.5, qty: 4, rarity: R.R },
      { t: "usdc", amount: 0.5, qty: 10, rarity: R.C },
    ],
  },
];

// ───────────────────────────── state file (minted NFTs) ─────────────────────────────

interface SeedState { nfts: Record<string, string> } // `${n}:${tierIndex}` → mint
function loadState(): SeedState {
  try {
    return existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as SeedState) : { nfts: {} };
  } catch {
    return { nfts: {} };
  }
}
function saveState(s: SeedState) {
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

// ───────────────────────────── main ─────────────────────────────

async function main() {
  const keyPath = process.env.SEED_KEYPAIR ?? join(ROOT, "keys/deployer.json");
  const creator = loadKp(keyPath);
  const { l1, er } = makeConnections();
  const client = new LootcadeClient({ l1, er, wallet: walletOf(creator) });
  const umi = createUmi(DEFAULT_RPC, { commitment: "confirmed" }).use(mplTokenMetadata()).use(keypairIdentity(fromWeb3JsKeypair(creator)));
  const state = loadState();
  const solBal = await retry(() => l1.getBalance(creator.publicKey, "confirmed"));
  console.log(`creator ${creator.publicKey.toBase58()}  ${solBal / LAMPORTS_PER_SOL} SOL  ${DRY ? "(dry run)" : ""}`);
  if (!(await retry(() => client.fetchConfig()))) throw new Error("config not initialized (run admin-init.ts first)");

  // Which machines are missing?
  const addrs = MACHINES.map((d) => machinePda(creator.publicKey, ID_BASE + BigInt(d.n)));
  const existing = await retry(() => client.fetchMachines(addrs));
  const todo = MACHINES.filter((_, i) => !existing[i] || existing[i]!.status === STATUS.DRAFT);

  // Budget estimate for the missing machines.
  const needUsdc = todo.reduce((a, d) => a + d.tiers.reduce((b, t) => b + (t.t === "usdc" ? tierToPrize(t, scaleOf(d)).amount * BigInt(t.qty) : BigInt(0)), BigInt(0)), BigInt(0));
  const needSolPrizes = todo.reduce((a, d) => a + d.tiers.reduce((b, t) => b + (t.t === "sol" ? tierToPrize(t, scaleOf(d)).amount * BigInt(t.qty) : BigInt(0)), BigInt(0)), BigInt(0));
  const nftCount = todo.reduce((a, d) => a + d.tiers.filter((t, i) => t.t === "nft" && !state.nfts[`${d.n}:${i}`]).length, 0);
  const estSol = Number(needSolPrizes) / LAMPORTS_PER_SOL + nftCount * 0.0125 + todo.length * 0.03 +
    todo.reduce((a, d) => a + d.tiers.filter((t) => t.t !== "sol").length * 0.00204, 0);
  console.log(`missing machines: ${todo.map((d) => d.name).join(", ") || "none"}`);
  console.log(`needs ≈ ${estSol.toFixed(3)} SOL (incl. ${Number(needSolPrizes) / LAMPORTS_PER_SOL} SOL prizes, ${nftCount} NFT mints), ${Number(needUsdc) / 1e6} tUSDC`);

  if (DRY) {
    for (const d of MACHINES) {
      const wins = d.tiers.reduce((a, t) => a + (t.t === "nft" ? 1 : t.qty), 0);
      const k = scaleOf(d);
      const ev = machineEV(
        { kind: d.kind, oddsMode: ODDS.BOX, gripBps: d.grip ?? 10_000, price: usdc(d.price), prizes: d.tiers.map((t) => tierToOdds(t, k)) },
        null,
      );
      const top = tierToPrize(d.tiers[0], k);
      console.log(`  m${d.n} ${d.name.padEnd(16)} ${d.kind === KIND.CLAW ? `claw grip ${(d.grip ?? 0) / 100}%` : "gacha"}`.padEnd(42) +
        ` ${d.price} tUSDC  ${wins} wins  ${d.tiers.length} prizes  RTP ${(ev.rtp * 100).toFixed(1)}%  scale ${k.toFixed(3)}  top prize ${top.kind === PRIZE_KIND.SOL ? Number(top.amount) / LAMPORTS_PER_SOL + " SOL" : d.tiers[0].t === "nft" ? "NFT (value " + Number(top.value) / 1e6 + ")" : Number(top.amount) / 1e6 + " tUSDC"}`);
    }
  } else {
    if (solBal / LAMPORTS_PER_SOL < estSol + 0.05) throw new Error(`not enough SOL: need ≈ ${estSol.toFixed(3)} + 0.05 margin`);
    // tUSDC for the token prizes (faucet cap 1000 tUSDC per call).
    const have = BigInt((await l1.getTokenAccountBalance(ata(creator.publicKey, TUSDC)).catch(() => null))?.value.amount ?? "0");
    let missing = needUsdc - have;
    while (missing > BigInt(0)) {
      const amt = missing > usdc(1000) ? usdc(1000) : missing;
      console.log(`faucet ${Number(amt) / 1e6} tUSDC`, await client.sendL1(await client.buildFaucetTx(amt)));
      missing -= amt;
    }
  }

  for (let j = 0; j < MACHINES.length; j++) {
    const d = MACHINES[j];
    const addr = addrs[j];
    const ex = existing[j];
    if (ex && ex.status !== STATUS.DRAFT) {
      console.log(`m${d.n} ${d.name}: exists (${["DRAFT", "LIVE", "ENDED"][ex.status]})  ${addr.toBase58()}`);
      continue;
    }
    if (DRY) {
      console.log(`m${d.n} ${d.name}: would ${ex ? "rebuild draft" : "create"}  ${addr.toBase58()}`);
      continue;
    }
    if (ex) {
      console.log(`m${d.n} ${d.name}: leftover DRAFT → cancelling`);
      for (const s of await client.sendL1All(await client.buildCancelDraftTxs(addr))) console.log("   cancel", s);
    }
    // NFTs (minted once, recorded in the state file before use).
    const prizes: PrizeInput[] = [];
    const k = scaleOf(d);
    for (let i = 0; i < d.tiers.length; i++) {
      const t = d.tiers[i];
      if (t.t !== "nft") prizes.push(tierToPrize(t, k));
      else {
        const key = `${d.n}:${i}`;
        let mint = state.nfts[key];
        const held = mint
          ? (await l1.getTokenAccountBalance(ata(creator.publicKey, new PublicKey(mint))).catch(() => null))?.value.amount === "1"
          : false;
        if (!held) {
          const signer = generateSigner(umi);
          const res = await createNft(umi, {
            mint: signer,
            name: titleCase(t.critter),
            symbol: "CRIT",
            uri: `${APP_URL}/api/nft/${t.critter}`,
            sellerFeeBasisPoints: percentAmount(0),
          }).sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
          mint = signer.publicKey.toString();
          state.nfts[key] = mint;
          saveState(state);
          console.log(`   minted ${titleCase(t.critter)} ${mint}  ${base58.deserialize(res.signature)[0]}`);
        }
        prizes.push(tierToPrize(t, k, new PublicKey(mint)));
      }
    }
    const { machine, txs } = await client.buildCreateMachineTxs(
      {
        id: ID_BASE + BigInt(d.n),
        kind: d.kind,
        oddsMode: ODDS.BOX,
        gripBps: d.kind === KIND.CLAW ? d.grip : undefined,
        paymentMint: TUSDC,
        price: usdc(d.price),
        endsAt: 0,
        name: d.name,
        style: d.style,
      },
      prizes,
    );
    const sigs = await client.sendL1All(txs);
    await client.waitForDelegation(statePda(machine));
    console.log(`m${d.n} ${d.name}: LIVE  ${machine.toBase58()}  (${sigs.length} txs, last ${sigs[sigs.length - 1]})`);
  }

  console.log("\nDemo machines:");
  const after = await retry(() => client.fetchMachines(addrs));
  after.forEach((m, i) =>
    console.log(`  m${MACHINES[i].n} ${MACHINES[i].name.padEnd(16)} ${m ? ["DRAFT", "LIVE", "ENDED"][m.status].padEnd(6) : "—".padEnd(6)} ${addrs[i].toBase58()}  ${addrLink(addrs[i])}`),
  );
  console.log(`creator balance: ${(await retry(() => l1.getBalance(creator.publicKey, "confirmed"))) / LAMPORTS_PER_SOL} SOL`);
}

/** Scale factor so that EV per pull = price × rtp (box odds, claw grip included). */
function scaleOf(d: DemoMachine): number {
  const raw = machineEV(
    { kind: d.kind, oddsMode: ODDS.BOX, gripBps: d.grip ?? 10_000, price: usdc(d.price), prizes: d.tiers.map((t) => tierToOdds(t, 1)) },
    null,
  );
  return raw.rtp > 0 ? d.rtp / raw.rtp : 1;
}
/** Scaled amount with a floor of one base unit; values in tUSDC base units. */
const sig2 = (x: number) => (x > 0 ? Number(x.toPrecision(2)) : 0); // 2 significant digits → readable amounts
const scaledUsdc = (x: number, k: number) => BigInt(Math.max(1, Math.round(sig2(x * k) * 1_000_000)));
const scaledSol = (x: number, k: number) => BigInt(Math.max(1000, Math.round(sig2(x * k) * LAMPORTS_PER_SOL)));
function tierToPrize(t: Tier, k: number, mint?: PublicKey): PrizeInput {
  if (t.t === "usdc") return { kind: PRIZE_KIND.TOKEN, mint: TUSDC, amount: scaledUsdc(t.amount, k), qty: t.qty, rarity: t.rarity, value: scaledUsdc(t.amount, k) };
  if (t.t === "sol") {
    const lamports = scaledSol(t.amount, k);
    return { kind: PRIZE_KIND.SOL, amount: lamports, qty: t.qty, rarity: t.rarity, value: BigInt(Math.round((Number(lamports) / LAMPORTS_PER_SOL) * SOL_USD * 1_000_000)) };
  }
  return { kind: PRIZE_KIND.TOKEN, mint: mint ?? PublicKey.default, amount: BigInt(1), qty: 1, rarity: t.rarity, value: scaledUsdc(t.value, k) };
}

function tierToOdds(t: Tier, k: number) {
  const p = tierToPrize(t, k);
  return { totalQty: p.qty, oddsBps: 0, value: p.value ?? BigInt(0) };
}


main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
