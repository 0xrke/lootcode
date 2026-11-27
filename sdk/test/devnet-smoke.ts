/**
 * Manual devnet smoke test of the SDK (NOT part of `vitest run`):
 *   pnpm --filter @lootcade/sdk smoke
 *
 * creator (keys/deployer.json): create SOL gacha (2 tiny SOL prizes) → fund → go live (+delegate)
 * player  (keys/test/sdk-player.json, funded from the deployer): buy 3 → pulls in ER until sold out / credits gone
 *        → finish → claim + close
 * creator: end_machine (ER) → withdraw leftovers → withdraw revenue
 * Finally sweeps the player + burner back to the deployer.
 *
 * SMOKE=token: claw machine paid in test-USDC (faucet), prizes = 2 × 1 tUSDC (token) + 1 × 0.0005 SOL,
 * grip 50%; player buys 4 credits (unused credits are refunded at close).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import {
  DEFAULT_STYLE,
  KIND,
  LootcadeClient,
  ODDS,
  PRIZE_KIND,
  ata,
  tusdcMintPda,
  createConnections,
  creditsLeft,
  machineEV,
  prizeOdds,
  statePda,
  type AnchorWallet,
} from "../src/index";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../..");
const t0 = Date.now();
const log = (step: string, o: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ t: ((Date.now() - t0) / 1000).toFixed(1), step, ...o }, (_, v) => (typeof v === "bigint" ? v.toString() : v)));

function loadKp(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}
function walletOf(kp: Keypair): AnchorWallet {
  const w: AnchorWallet = {
    publicKey: kp.publicKey,
    async signTransaction<T extends Transaction | VersionedTransaction>(tx: T) {
      if (tx instanceof Transaction) tx.partialSign(kp);
      else tx.sign([kp]);
      return tx;
    },
    async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]) {
      for (const tx of txs) await w.signTransaction(tx);
      return txs;
    },
  };
  return w;
}

async function main() {
  const { l1, er } = createConnections();
  const deployer = loadKp(join(ROOT, "keys/deployer.json"));
  const testDir = join(ROOT, "keys/test");
  mkdirSync(testDir, { recursive: true });
  const playerPath = join(testDir, "sdk-player.json");
  if (!existsSync(playerPath)) writeFileSync(playerPath, JSON.stringify(Array.from(Keypair.generate().secretKey)));
  const player = loadKp(playerPath);

  const creatorC = new LootcadeClient({ l1, er, wallet: walletOf(deployer) });
  const playerC = new LootcadeClient({ l1, er, wallet: walletOf(player) });
  log("start", { deployer: deployer.publicKey.toBase58(), bal: (await l1.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL, player: player.publicKey.toBase58() });

  const cfg = await creatorC.fetchConfig();
  log("config", { cfg });
  if (!cfg) throw new Error("config not initialized");

  // fund player
  const pbal = await l1.getBalance(player.publicKey);
  if (pbal < 0.08 * LAMPORTS_PER_SOL) {
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: player.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL - pbal }));
    log("fund_player", { sig: await creatorC.sendL1(tx) });
  }

  const token = process.env.SMOKE === "token";
  const tusdc = tusdcMintPda();
  const tokBal = async (owner: PublicKey) =>
    (await l1.getTokenAccountBalance(ata(owner, tusdc)).catch(() => null))?.value.amount ?? "0";
  if (token) {
    log("faucet_creator", { sig: await creatorC.sendL1(await creatorC.buildFaucetTx(5_000_000n)), bal: await tokBal(deployer.publicKey) });
    log("faucet_player", { sig: await playerC.sendL1(await playerC.buildFaucetTx(5_000_000n)), bal: await tokBal(player.publicKey) });
  }

  // ── creator: create machine
  const { machine, txs } = await creatorC.buildCreateMachineTxs(
    token
      ? { kind: KIND.CLAW, oddsMode: ODDS.BOX, gripBps: 5000, paymentMint: tusdc, price: 100_000n, endsAt: Math.floor(Date.now() / 1000) + 90, name: "SDK smoke claw", style: DEFAULT_STYLE }
      : { kind: KIND.GACHA, oddsMode: ODDS.BOX, price: 1_000_000n, name: "SDK smoke", style: DEFAULT_STYLE },
    token
      ? [
          { kind: PRIZE_KIND.TOKEN, mint: tusdc, amount: 1_000_000n, qty: 2, rarity: 1, value: 1_000_000n },
          { kind: PRIZE_KIND.SOL, amount: 500_000n, qty: 1, rarity: 0, value: 50_000n },
        ]
      : [
          { kind: PRIZE_KIND.SOL, amount: 1_000_000n, qty: 1, rarity: 2, value: 1_000_000n },
          { kind: PRIZE_KIND.SOL, amount: 500_000n, qty: 1, rarity: 0, value: 500_000n },
        ],
  );
  const sigs = await creatorC.sendL1All(txs);
  log("create_machine", { machine: machine.toBase58(), txs: sigs.length, sigs });
  await creatorC.waitForDelegation(statePda(machine));
  const m = (await creatorC.fetchMachine(machine))!;
  const st0 = await creatorC.fetchMachineState(machine);
  log("machine_live", { status: m.status, prizes: m.prizes.length, delegated: st0?.delegated, remaining: st0?.remaining.slice(0, 2), odds: prizeOdds(m, st0), ev: machineEV(m, st0) });

  // ── player: buy + pulls
  const { tx, session, burner } = await playerC.buildBuyTx(machine, token ? 4 : 3);
  log("buy", { sig: await playerC.sendL1(tx), session: session.toBase58() });
  await playerC.waitForDelegation(session);
  log("session_delegated");
  let s = (await playerC.fetchSessionEr(session))!;
  while (creditsLeft(s) > 0) {
    const st = await playerC.fetchMachineStateEr(machine);
    if (st?.soldOut) break;
    const wait = playerC.waitForResolve(session, s.requestId);
    const ts = Date.now();
    const sig = await playerC.pull(s, burner, 1);
    const sent = Date.now() - ts;
    s = await wait;
    log("pull", { sig, msSend: sent, msResolve: Date.now() - ts, used: s.used, results: s.results.slice(0, s.used) });
  }
  const mine = await playerC.fetchPlayerSessions(player.publicKey);
  log("player_sessions", { n: mine.length, found: mine.some((x) => x.address.equals(session)), delegated: mine.find((x) => x.address.equals(session))?.delegated });
  const deliveries = await playerC.fetchResolveDeliveries(session);
  log("vrf_deliveries", { n: deliveries.length, requestIds: deliveries.map((d) => d.requestId) });
  log("finish", { sig: await playerC.finish(session, burner) });
  await playerC.waitForUndelegation(session);
  const sL1 = (await playerC.fetchSession(session))!;
  log("session_on_l1", { delegated: sL1.delegated, used: sL1.used, results: sL1.results.slice(0, sL1.used) });
  const claimTxs = await playerC.buildClaimTxs(session);
  log("claim", { txs: claimTxs.length, sigs: await playerC.sendL1All(claimTxs), closed: (await l1.getAccountInfo(session)) === null, playerTusdc: token ? await tokBal(player.publicKey) : undefined });

  // ── creator: end + leftovers + revenue
  const st1 = (await creatorC.fetchMachineStateEr(machine))!;
  log("state_before_end", { soldOut: st1.soldOut, remaining: st1.remaining.slice(0, 2), totalPulls: st1.totalPulls, recent: st1.recent.filter((r) => !r.player.equals(PublicKey.default)).length });
  const mEnd = (await creatorC.fetchMachine(machine))!;
  if (!st1.soldOut && mEnd.endsAt) {
    const waitS = mEnd.endsAt + 3 - Math.floor(Date.now() / 1000);
    log("waiting_for_end_date", { waitS });
    if (waitS > 0) await new Promise((r) => setTimeout(r, waitS * 1000));
  }
  if (st1.soldOut || mEnd.endsAt) {
    log("end_machine", { sig: await creatorC.endMachine(machine, deployer) });
    await creatorC.waitForUndelegation(statePda(machine));
    const lo = await creatorC.buildWithdrawLeftoverTxs(machine);
    log("withdraw_leftover", { sigs: lo.length ? await creatorC.sendL1All(lo) : [] });
  } else {
    log("not_sold_out_skip_end");
  }
  const mAfter = (await creatorC.fetchMachine(machine))!;
  log("machine_after", { status: mAfter.status, revenueSettled: mAfter.revenueSettled, sessionsOpen: mAfter.sessionsOpen });
  if (mAfter.revenueSettled > mAfter.revenueWithdrawn) {
    log("withdraw_revenue", { sig: await creatorC.sendL1(await creatorC.buildWithdrawRevenueTx(machine)), creatorTusdc: token ? await tokBal(deployer.publicKey) : undefined });
  }

  // ── sweep
  log("reclaim_burner", { sig: await playerC.reclaimBurner(burner, deployer.publicKey) });
  log("reclaim_player", { sig: await playerC.reclaimBurner(player, deployer.publicKey) });
  log("done", { deployerBal: (await l1.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL });
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
