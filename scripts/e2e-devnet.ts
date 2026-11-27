/**
 * Lootcade end-to-end test on devnet (L1 + MagicBlock ER + VRF), against the deployed program.
 *   cd scripts && npx tsx e2e-devnet.ts        (env: RPC_URL, ER_RPC_URL, KEEP_KEYS=1 to skip the final sweep)
 *
 * Keys: deployer (keys/deployer.json) funds two throwaway keys under keys/test/ and is the treasury;
 *       e2e-creator creates the machines, e2e-player plays. Everything is swept back to the deployer at the end.
 *
 * A  BOX gacha paid in tUSDC; prizes SOL ×2 + tUSDC ×2 + 2 plain SPL test NFTs (decimals 0, supply 1).
 *    buy 5 → pulls ×1 then ×4 in the ER (burner) → outcomes replayed from the VRF randomness with
 *    sdk.resolveOutcomes → finish → claim (exact balance deltas) → close (refund 0) → withdraw_revenue (5% fee).
 * B  FIXED claw paid in SOL (grip forced to 10000), SOL ×2 @3000 bps + tUSDC ×1 @2000 bps, ends_at = now+120 s.
 *    buy 3 → pull ×2 rejected (TooManyPulls) → 2 single pulls → finish with 1 unused credit → claim → close refunds
 *    1 × price → withdraw_leftover / end_machine fail before the end → wait → end_machine → leftovers → revenue.
 * C  BOX claw, grip 5000: 1 credit, 1 pull (catch or miss), finish, claim/close.
 * Cleanup: end A and C after their end dates, withdraw leftovers + revenue, check every vault is back to the rent
 * minimum with empty token accounts.
 */
import { join } from "node:path";
import { LAMPORTS_PER_SOL, PublicKey, Transaction, type Keypair } from "@solana/web3.js";
import {
  KIND,
  LOSE,
  LootcadeClient,
  ODDS,
  PRIZE_KIND,
  SOL_MINT,
  STATUS,
  DEFAULT_STYLE,
  TxError,
  ata,
  simulateResolve,
  statePda,
  tusdcMintPda,
  vaultAta,
  vaultPda,
  type MachineAccount,
  type MachineStateAccount,
  type PrizeInput,
  type SessionAccount,
} from "@lootcade/sdk";
import {
  ROOT,
  deltas,
  makeConnections,
  erLink,
  get,
  getTxs,
  l1Link,
  loadKp,
  mintPlainNft,
  retry,
  sleep,
  sweepKey,
  testKey,
  tokKey,
  topUp,
  walletOf,
} from "./lib/devnet";

// ───────────────────────────── bookkeeping ─────────────────────────────

const t0 = Date.now();
const big = (v: number | bigint) => BigInt(v);
const ZERO = BigInt(0);
function log(scn: string, step: string, o: Record<string, unknown> = {}) {
  const s = JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v instanceof PublicKey ? v.toBase58() : v));
  console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${scn.padEnd(5)} ${step}${s === "{}" ? "" : " " + s}`);
}

interface SigRow { scn: string; step: string; layer: "L1" | "ER"; sig: string }
interface LatRow { scn: string; metric: string; ms: number }
const sigs: SigRow[] = [];
const lats: LatRow[] = [];
const checks: { scn: string; what: string }[] = [];
const recSig = (scn: string, step: string, layer: "L1" | "ER", sig: string | string[]) => {
  for (const s of Array.isArray(sig) ? sig : [sig]) sigs.push({ scn, step, layer, sig: s });
};
const recLat = (scn: string, metric: string, ms: number) => {
  lats.push({ scn, metric, ms });
  log(scn, `latency ${metric}`, { ms });
};

class AssertionError extends Error {}
function check(scn: string, cond: unknown, what: string, detail?: Record<string, unknown>): void {
  if (!cond) {
    log(scn, `ASSERT FAILED: ${what}`, detail ?? {});
    throw new AssertionError(`[${scn}] ${what} ${detail ? JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : ""}`);
  }
  checks.push({ scn, what });
}
const eq = (scn: string, actual: unknown, expected: unknown, what: string) =>
  check(scn, String(actual) === String(expected), what, { actual, expected });

/** Runs `fn` and expects it to fail with an error whose message/logs match `re`. */
async function expectFail(scn: string, what: string, re: RegExp, fn: () => Promise<unknown>): Promise<void> {
  let ok = false;
  let text = "";
  try {
    await fn();
    ok = true;
  } catch (e) {
    const err = e as Error & { logs?: string[]; transactionLogs?: string[] };
    text = [err.message, ...(err.logs ?? []), ...(err.transactionLogs ?? [])].join("\n");
    if (e instanceof TxError) recSig(scn, `${what} (expected fail)`, "ER", e.signature);
  }
  check(scn, !ok, `${what}: must fail`);
  check(scn, re.test(text), `${what}: fails with ${re}`, { error: text.split("\n").filter((l) => /Error|error/.test(l)).slice(0, 3).join(" | ") });
  log(scn, `expected failure ok: ${what}`, { matched: re.source });
}

// ───────────────────────────── setup ─────────────────────────────

const { l1, er } = makeConnections();
const deployer = loadKp(join(ROOT, "keys/deployer.json"));
const creator = testKey("e2e-creator");
const player = testKey("e2e-player");
const dep = new LootcadeClient({ l1, er, wallet: walletOf(deployer) });
const cre = new LootcadeClient({ l1, er, wallet: walletOf(creator) });
const ply = new LootcadeClient({ l1, er, wallet: walletOf(player) });
const TUSDC = tusdcMintPda();
const burners: Keypair[] = [];
const now = () => Math.floor(Date.now() / 1000);
let rentMin0 = 890_880;

interface Created { machine: PublicKey; m: MachineAccount }
async function createMachine(scn: string, args: Parameters<LootcadeClient["buildCreateMachineTxs"]>[0], prizes: PrizeInput[]): Promise<Created> {
  const { machine, txs } = await cre.buildCreateMachineTxs(args, prizes);
  const t = Date.now();
  const s = await cre.sendL1All(txs);
  recSig(scn, "create/add/fund/go_live+delegate", "L1", s);
  await cre.waitForDelegation(statePda(machine));
  recLat(scn, "create (txs) → state delegated", Date.now() - t);
  const m = (await retry(() => cre.fetchMachine(machine)))!;
  log(scn, "machine live", { machine, txs: s.length, status: m.status, gripBps: m.gripBps, endsAt: m.endsAt });
  eq(scn, m.status, STATUS.LIVE, "machine status LIVE");
  eq(scn, m.prizes.length, prizes.length, "all prizes added");
  check(scn, m.prizes.every((p) => p.fundedQty === p.totalQty), "all prizes fully funded");
  eq(scn, m.feeBps, 500, "fee_bps snapshot = 500");
  return { machine, m };
}

interface Bought { session: PublicKey; burner: Keypair; s: SessionAccount; buySig: string }
async function buy(scn: string, machine: PublicKey, credits: number): Promise<Bought> {
  const { tx, session, burner } = await ply.buildBuyTx(machine, credits);
  burners.push(burner);
  const t = Date.now();
  const sig = await ply.sendL1(tx);
  recSig(scn, `buy ×${credits} + delegate_session + dust`, "L1", sig);
  await ply.waitForDelegation(session);
  recLat(scn, "buy sent → session delegated", Date.now() - t);
  const s = (await ply.fetchSessionEr(session))!;
  eq(scn, s.credits, credits, "session credits");
  eq(scn, s.used, 0, "session used = 0");
  check(scn, s.pullAuthority.equals(burner.publicKey), "pull_authority = burner");
  const burnerBal = await retry(() => l1.getBalance(burner.publicKey, "confirmed"));
  eq(scn, burnerBal, 2_000_000, "burner received 0.002 SOL dust");
  return { session, burner, s, buySig: sig };
}

/** One ER pull of `count`; returns the resolved session. */
async function pull(scn: string, b: Bought, count: number): Promise<SessionAccount> {
  const prev = b.s.requestId;
  const wait = ply.waitForResolve(b.session, prev, 60_000);
  const t = Date.now();
  const sig = await ply.pull(b.s, b.burner, count);
  const sent = Date.now() - t;
  recSig(scn, `pull ×${count}`, "ER", sig);
  const s = await wait;
  recLat(scn, `pull ×${count} → resolved`, Date.now() - t);
  log(scn, `pull ×${count} resolved`, { sendMs: sent, used: s.used, requestId: s.requestId, results: s.results.slice(0, s.used) });
  eq(scn, s.requestId, prev + BigInt(1), "request_id incremented");
  eq(scn, s.pending, 0, "pending cleared");
  b.s = s;
  return s;
}

/**
 * Replays every VRF delivery of the session with sdk.simulateResolve, starting from `initialRemaining`
 * (the machine has no other players), and checks results + remaining against the chain.
 */
async function verifyOutcomes(
  scn: string,
  m: MachineAccount,
  session: PublicKey,
  batches: number[],
  initialRemaining: number[],
  final: SessionAccount,
  st: MachineStateAccount,
): Promise<void> {
  let deliveries = await retry(() => ply.fetchResolveDeliveries(session));
  for (let i = 0; i < 5 && new Set(deliveries.map((d) => d.requestId)).size < batches.length; i++) {
    await sleep(1000);
    deliveries = await retry(() => ply.fetchResolveDeliveries(session));
  }
  const first = new Map<string, (typeof deliveries)[number]>();
  for (const d of deliveries) if (!first.has(d.requestId.toString())) first.set(d.requestId.toString(), d);
  log(scn, "vrf deliveries", { total: deliveries.length, distinctRequests: first.size, duplicates: deliveries.length - first.size });
  eq(scn, first.size, batches.length, "one applied VRF delivery per pull request");
  let rem = initialRemaining.slice();
  const all: number[] = [];
  // v1.1: request ids start at (machine.session_seq << 16), unique per session incarnation.
  const base = final.requestId - BigInt(batches.length);
  check(scn, base > ZERO && (base & BigInt(0xffff)) === ZERO, `request_id base ${base} = session_seq << 16`);
  for (let r = 0; r < batches.length; r++) {
    const rid = base + BigInt(r + 1);
    const d = first.get(rid.toString());
    check(scn, !!d, `VRF delivery for request_id ${rid} found`);
    recSig(scn, `VRF callback (resolve) req ${r + 1}`, "ER", d!.signature);
    const sim = simulateResolve(d!.randomness, batches[r], m, { remaining: rem });
    all.push(...sim.results);
    rem = sim.remaining;
  }
  eq(scn, JSON.stringify(final.results.slice(0, final.used)), JSON.stringify(all), "on-chain results == sdk.resolveOutcomes(VRF randomness)");
  eq(scn, JSON.stringify(st.remaining.slice(0, m.prizes.length)), JSON.stringify(rem), "machine_state.remaining == simulated remaining");
  log(scn, "outcomes verified against VRF randomness", { results: all });
}

/** Common session invariants against the live ER MachineState. */
function checkInvariants(scn: string, m: MachineAccount, s: SessionAccount, st: MachineStateAccount, initial: number[]) {
  const wins = s.results.slice(0, s.used).filter((c) => c !== LOSE).length;
  const remSum = st.remaining.slice(0, m.prizes.length).reduce((a, b) => a + b, 0);
  const initSum = initial.reduce((a, b) => a + b, 0);
  eq(scn, initSum - remSum, wins, "Σremaining decreased by exactly the number of wins");
  for (let i = 0; i < m.prizes.length; i++) {
    const w = s.results.slice(0, s.used).filter((c) => c === i).length;
    eq(scn, initial[i] - st.remaining[i], w, `remaining[${i}] decreased by its wins`);
  }
  eq(scn, st.totalPulls, s.used, "state.total_pulls == session.used");
  eq(scn, st.totalWins, wins, "state.total_wins == wins");
  const recentMine = st.recent.filter((r) => r.player.equals(player.publicKey)).length;
  eq(scn, recentMine, Math.min(s.used, 16), "recent ring holds the player's pulls");
}

async function finish(scn: string, b: Bought): Promise<SessionAccount> {
  const t = Date.now();
  const sig = await ply.finish(b.session, b.burner);
  recSig(scn, "finish (commit_and_undelegate session)", "ER", sig);
  await ply.waitForUndelegation(b.session, 90_000);
  recLat(scn, "finish sent → session undelegated on L1", Date.now() - t);
  const s = (await retry(() => ply.fetchSession(b.session)))!;
  check(scn, !s.delegated, "session owned by the program on L1");
  eq(scn, JSON.stringify(s.results.slice(0, s.used)), JSON.stringify(b.s.results.slice(0, b.s.used)), "L1 session == ER session after commit");
  return s;
}

/**
 * Claims every win + closes the session and checks exact balance deltas from the tx metas:
 * tokens: player gets wins × amount (+ refund in the payment mint);
 * SOL: player Δ = SOL prizes + SOL refund + session rent − fees − rent of ATAs created for him.
 */
async function claimAndClose(scn: string, m: MachineAccount, s: SessionAccount, expectRefundCredits: number): Promise<void> {
  const txs = await ply.buildClaimTxs(s.address);
  const sg = await ply.sendL1All(txs);
  recSig(scn, `claim_prize ×${new Set(s.results.slice(0, s.used).filter((c) => c !== LOSE)).size} + close_session`, "L1", sg);
  const closed = await retry(() => l1.getAccountInfo(s.address, "confirmed"));
  check(scn, closed === null, "session account closed");
  const d = deltas(await getTxs(l1, sg));
  const refund = s.price * big(expectRefundCredits);
  eq(scn, s.credits - s.used, expectRefundCredits, "unused credits");
  const paySol = m.paymentMint.equals(SOL_MINT);
  let solPrizes = ZERO;
  const tokenExpect = new Map<string, bigint>();
  for (let i = 0; i < m.prizes.length; i++) {
    const n = big(s.results.slice(0, s.used).filter((c) => c === i).length);
    if (n === ZERO) continue;
    const p = m.prizes[i];
    if (p.mint.equals(SOL_MINT)) solPrizes += p.amount * n;
    else tokenExpect.set(p.mint.toBase58(), (tokenExpect.get(p.mint.toBase58()) ?? ZERO) + p.amount * n);
  }
  if (!paySol && refund > ZERO) tokenExpect.set(m.paymentMint.toBase58(), (tokenExpect.get(m.paymentMint.toBase58()) ?? ZERO) + refund);
  for (const [mint, amt] of tokenExpect) {
    eq(scn, get(d.tokens, `${player.publicKey.toBase58()}:${mint}`), amt, `player received exactly ${amt} of ${mint.slice(0, 6)}…`);
  }
  // No other token movement for the player.
  for (const [k, v] of d.tokens) {
    if (k.startsWith(player.publicKey.toBase58() + ":") && !tokenExpect.has(k.split(":")[1])) eq(scn, v, 0, `no unexpected token delta ${k}`);
  }
  const sessionRent = -get(d.lamports, s.address);
  const createdForPlayer = [...d.created.entries()]
    .filter(([k]) => [...tokenExpect.keys()].some((mint) => ata(player.publicKey, new PublicKey(mint)).toBase58() === k))
    .reduce((a, [, v]) => a + v, ZERO);
  const expectSol = solPrizes + (paySol ? refund : ZERO) + sessionRent - get(d.fees, player.publicKey) - createdForPlayer;
  eq(scn, get(d.lamports, player.publicKey), expectSol, "player SOL Δ == SOL prizes + SOL refund + session rent − fees − new ATA rent");
  eq(scn, -get(d.lamports, vaultPda(m.address)), solPrizes + (paySol ? refund : ZERO), "vault paid exactly the SOL prizes + SOL refund");
  log(scn, "claimed + closed", { solPrizes, tokens: Object.fromEntries(tokenExpect), refund, sessionRent, playerSolDelta: get(d.lamports, player.publicKey) });
  const m2 = (await retry(() => cre.fetchMachine(m.address)))!;
  eq(scn, m2.revenueSettled - m.revenueSettled, s.price * big(s.used), "revenue_settled += used × price");
  eq(scn, m2.sessionsOpen, 0, "sessions_open back to 0");
}

/** withdraw_revenue: treasury (deployer) gets exactly fee_bps, the creator the rest. */
async function withdrawRevenue(scn: string, machine: PublicKey): Promise<void> {
  const m = (await retry(() => cre.fetchMachine(machine)))!;
  const gross = m.revenueSettled - m.revenueWithdrawn;
  const sig = await cre.sendL1(await cre.buildWithdrawRevenueTx(machine));
  recSig(scn, "withdraw_revenue", "L1", sig);
  const d = deltas(await getTxs(l1, [sig]));
  // Fee on cumulative revenue (v1.1): fee_of(settled) − fee_of(withdrawn).
  const feeOf = (x: bigint) => (x * big(m.feeBps)) / big(10_000);
  const fee = feeOf(m.revenueSettled) - feeOf(m.revenueWithdrawn);
  if (m.paymentMint.equals(SOL_MINT)) {
    eq(scn, get(d.lamports, deployer.publicKey), fee, "treasury got 5% (SOL)");
    eq(scn, get(d.lamports, creator.publicKey), gross - fee - get(d.fees, creator.publicKey), "creator got 95% (SOL, minus tx fee)");
  } else {
    eq(scn, get(d.tokens, tokKey(deployer.publicKey, m.paymentMint)), fee, "treasury got 5% (token)");
    eq(scn, get(d.tokens, tokKey(creator.publicKey, m.paymentMint)), gross - fee, "creator got 95% (token)");
  }
  const m2 = (await retry(() => cre.fetchMachine(machine)))!;
  eq(scn, m2.revenueWithdrawn, m2.revenueSettled, "revenue_withdrawn == revenue_settled");
  log(scn, "revenue withdrawn", { gross, fee, creator: gross - fee });
  await expectFail(scn, "second withdraw_revenue", /NothingToWithdraw/, async () => cre.sendL1(await cre.buildWithdrawRevenueTx(machine)));
}

/** end_machine (ER) → undelegated → withdraw_leftover for each prize; creator gets exactly remaining × amount. */
async function endAndWithdrawLeftovers(scn: string, machine: PublicKey): Promise<void> {
  const m = (await retry(() => cre.fetchMachine(machine)))!;
  const stEr = (await cre.fetchMachineStateEr(machine))!;
  if (!stEr.soldOut && m.endsAt) {
    const wait = m.endsAt + 3 - now();
    if (wait > 0) {
      log(scn, "waiting for ends_at", { waitS: wait });
      await sleep(wait * 1000);
    }
  }
  const t = Date.now();
  const sig = await cre.endMachine(machine, creator);
  recSig(scn, "end_machine (commit_and_undelegate state)", "ER", sig);
  await cre.waitForUndelegation(statePda(machine), 90_000);
  recLat(scn, "end_machine sent → state undelegated on L1", Date.now() - t);
  const st = (await retry(() => cre.fetchMachineState(machine)))!;
  check(scn, !st.delegated, "machine_state owned by the program on L1");
  eq(scn, JSON.stringify(st.remaining), JSON.stringify(stEr.remaining), "L1 remaining == ER remaining after commit");
  const txs = await cre.buildWithdrawLeftoverTxs(machine);
  const sg = await cre.sendL1All(txs);
  recSig(scn, "withdraw_leftover", "L1", sg);
  const d = deltas(await getTxs(l1, sg));
  let sol = ZERO;
  const tok = new Map<string, bigint>();
  m.prizes.forEach((p, i) => {
    const amt = p.amount * big(st.remaining[i]);
    if (p.mint.equals(SOL_MINT)) sol += amt;
    else tok.set(p.mint.toBase58(), (tok.get(p.mint.toBase58()) ?? ZERO) + amt);
  });
  for (const [mint, amt] of tok) eq(scn, get(d.tokens, `${creator.publicKey.toBase58()}:${mint}`), amt, `creator got leftover ${amt} of ${mint.slice(0, 6)}…`);
  const created = [...d.created.entries()]
    .filter(([k]) => [...tok.keys()].some((mint) => ata(creator.publicKey, new PublicKey(mint)).toBase58() === k))
    .reduce((a, [, v]) => a + v, ZERO);
  eq(scn, get(d.lamports, creator.publicKey), sol - get(d.fees, creator.publicKey) - created, "creator got leftover SOL (minus fees)");
  const m2 = (await retry(() => cre.fetchMachine(machine)))!;
  const st2 = (await retry(() => cre.fetchMachineState(machine)))!;
  eq(scn, m2.status, STATUS.ENDED, "status ENDED");
  check(scn, st2.remaining.every((r) => r === 0), "all remaining zeroed");
  log(scn, "leftovers withdrawn", { remaining: st.remaining.slice(0, m.prizes.length), sol, tokens: Object.fromEntries(tok) });
}

/** After everything: vault holds exactly the rent minimum and every vault token account is empty. */
async function checkVaultEmpty(scn: string, machine: PublicKey): Promise<void> {
  const m = (await retry(() => cre.fetchMachine(machine)))!;
  const vault = vaultPda(machine);
  eq(scn, await retry(() => l1.getBalance(vault, "confirmed")), rentMin0, "vault back to the rent minimum");
  const mints = new Set([...m.prizes.map((p) => p.mint.toBase58()), m.paymentMint.toBase58()]);
  mints.delete(SOL_MINT.toBase58());
  for (const mint of mints) {
    const bal = await retry(() => l1.getTokenAccountBalance(vaultAta(machine, new PublicKey(mint)), "confirmed"));
    eq(scn, bal.value.amount, "0", `vault ATA ${mint.slice(0, 6)}… empty`);
  }
}

// ───────────────────────────── scenarios ─────────────────────────────

async function scenarioA(): Promise<PublicKey> {
  const S = "A";
  const nft1 = await mintPlainNft(cre, creator.publicKey);
  const nft2 = await mintPlainNft(cre, creator.publicKey);
  recSig(S, "mint test NFT ×2", "L1", [nft1.sig, nft2.sig]);
  log(S, "test NFTs minted", { nft1: nft1.mint, nft2: nft2.mint });
  const price = BigInt(500_000); // 0.5 tUSDC
  const prizes: PrizeInput[] = [
    { kind: PRIZE_KIND.SOL, amount: BigInt(2_000_000), qty: 2, rarity: 0, value: BigInt(300_000) },
    { kind: PRIZE_KIND.TOKEN, mint: TUSDC, amount: BigInt(1_000_000), qty: 2, rarity: 1, value: BigInt(1_000_000) },
    { kind: PRIZE_KIND.TOKEN, mint: nft1.mint, amount: BigInt(1), qty: 1, rarity: 2, value: BigInt(2_000_000) },
    { kind: PRIZE_KIND.TOKEN, mint: nft2.mint, amount: BigInt(1), qty: 1, rarity: 3, value: BigInt(5_000_000) },
  ];
  const { machine, m } = await createMachine(
    S,
    { kind: KIND.GACHA, oddsMode: ODDS.BOX, paymentMint: TUSDC, price, endsAt: now() + 90, name: "E2E A gacha", style: DEFAULT_STYLE },
    prizes,
  );
  const initial = prizes.map((p) => p.qty);
  const b = await buy(S, machine, 5);
  const sessionPaid = deltas(await getTxs(l1, [b.buySig]));
  eq(S, get(sessionPaid.tokens, tokKey(player.publicKey, TUSDC)), -price * BigInt(5), "player paid 5 × price in tUSDC");
  eq(S, get(sessionPaid.tokens, tokKey(vaultPda(machine), TUSDC)), price * BigInt(5), "vault received 5 × price");
  await pull(S, b, 1);
  const s = await pull(S, b, 4);
  eq(S, s.used, s.credits, "used == credits (5)");
  const st = (await cre.fetchMachineStateEr(machine))!;
  eq(S, s.results.slice(0, 5).filter((c) => c !== LOSE).length, 5, "BOX gacha: every pull wins");
  checkInvariants(S, m, s, st, initial);
  await verifyOutcomes(S, m, b.session, [1, 4], initial, s, st);
  await expectFail(S, "pull with no credits left", /NotEnoughCredits/, () => ply.pull(b.s, b.burner, 1));
  const sL1 = await finish(S, b);
  await expectFail(S, "claim by a stranger before expiry", /Unauthorized/, async () => {
    const txs = await dep.buildClaimTxs(b.session, { skipClose: true });
    return dep.sendL1(txs[0]);
  });
  await claimAndClose(S, m, sL1, 0);
  await withdrawRevenue(S, machine);
  return machine;
}

async function scenarioB(): Promise<PublicKey> {
  const S = "B";
  const price = BigInt(1_000_000); // 0.001 SOL
  const prizes: PrizeInput[] = [
    { kind: PRIZE_KIND.SOL, amount: BigInt(3_000_000), qty: 2, rarity: 1, oddsBps: 3000, value: BigInt(3_000_000) },
    { kind: PRIZE_KIND.TOKEN, mint: TUSDC, amount: BigInt(1_000_000), qty: 1, rarity: 2, oddsBps: 2000, value: BigInt(5_000_000) },
  ];
  const { machine, m } = await createMachine(
    S,
    { kind: KIND.CLAW, oddsMode: ODDS.FIXED, gripBps: 3000, price, endsAt: now() + 120, name: "E2E B fixed claw", style: DEFAULT_STYLE },
    prizes,
  );
  eq(S, m.gripBps, 10_000, "FIXED: grip ignored (stored 10000)");
  const initial = prizes.map((p) => p.qty);
  const b = await buy(S, machine, 3);
  await expectFail(S, "claw pull ×2", /TooManyPulls/, () => ply.pull(b.s, b.burner, 2));
  await pull(S, b, 1);
  const s = await pull(S, b, 1);
  eq(S, s.used, 2, "used == 2 (1 credit unused)");
  const st = (await cre.fetchMachineStateEr(machine))!;
  checkInvariants(S, m, s, st, initial);
  await verifyOutcomes(S, m, b.session, [1, 1], initial, s, st);
  const sL1 = await finish(S, b);
  await claimAndClose(S, m, sL1, 1);
  // Leftovers are locked until the end date.
  await expectFail(S, "withdraw_leftover before end (state delegated)", /AccountOwnedByWrongProgram|StillDelegated|NotEnded|3007/, async () => {
    const ix = await cre.program.methods
      .withdrawLeftover(0)
      .accountsPartial({
        creator: creator.publicKey,
        machine,
        machineState: statePda(machine),
        vault: vaultPda(machine),
        mint: null,
        vaultTokenAccount: null,
        creatorTokenAccount: null,
        tokenProgram: null,
        associatedTokenProgram: null,
      })
      .instruction();
    return cre.sendL1(new Transaction().add(ix));
  });
  await expectFail(S, "end_machine before end", /NotEnded/, () => cre.endMachine(machine, creator));
  await withdrawRevenue(S, machine);
  return machine;
}

async function scenarioC(): Promise<PublicKey> {
  const S = "C";
  const price = BigInt(1_000_000);
  const prizes: PrizeInput[] = [
    { kind: PRIZE_KIND.TOKEN, mint: TUSDC, amount: BigInt(500_000), qty: 1, rarity: 1, value: BigInt(500_000) },
    { kind: PRIZE_KIND.SOL, amount: BigInt(2_000_000), qty: 1, rarity: 0, value: BigInt(2_000_000) },
  ];
  const { machine, m } = await createMachine(
    S,
    { kind: KIND.CLAW, oddsMode: ODDS.BOX, gripBps: 5000, price, endsAt: now() + 75, name: "E2E C box claw", style: DEFAULT_STYLE },
    prizes,
  );
  eq(S, m.gripBps, 5000, "BOX claw keeps grip 5000");
  const initial = prizes.map((p) => p.qty);
  const b = await buy(S, machine, 1);
  const s = await pull(S, b, 1);
  const st = (await cre.fetchMachineStateEr(machine))!;
  checkInvariants(S, m, s, st, initial);
  await verifyOutcomes(S, m, b.session, [1], initial, s, st);
  log(S, s.results[0] === LOSE ? "grip MISS (claw slipped)" : `grip CATCH → prize ${s.results[0]}`);
  const sL1 = await finish(S, b);
  await claimAndClose(S, m, sL1, 0);
  return machine;
}

// ───────────────────────────── main ─────────────────────────────

function printSummary(results: { name: string; ok: boolean; err?: string }[]) {
  console.log("\n══════════════ SUMMARY ══════════════");
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.err ? "  — " + r.err : ""}`);
  console.log(`assertions passed: ${checks.length}`);
  console.log("\nLatencies:");
  console.log("scn  metric".padEnd(52) + "ms");
  for (const l of lats) console.log(`${l.scn.padEnd(5)}${l.metric.padEnd(47)}${String(l.ms).padStart(6)}`);
  const by = (pat: RegExp) => lats.filter((l) => pat.test(l.metric)).map((l) => l.ms);
  const stats = (xs: number[]) => (xs.length ? `n=${xs.length} min=${Math.min(...xs)} median=${xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]} max=${Math.max(...xs)}` : "n/a");
  console.log(`  buy → delegated:        ${stats(by(/session delegated/))}`);
  console.log(`  pull → resolved:        ${stats(by(/resolved/))}`);
  console.log(`  finish → undelegated:   ${stats(by(/session undelegated/))}`);
  console.log(`  end_machine → undeleg.: ${stats(by(/state undelegated/))}`);
  console.log("\nSignatures:");
  for (const s of sigs) console.log(`${s.scn.padEnd(5)}${s.layer.padEnd(4)}${s.step.padEnd(48)} ${s.layer === "L1" ? l1Link(s.sig) : erLink(s.sig)}`);
}

async function main() {
  rentMin0 = await retry(() => l1.getMinimumBalanceForRentExemption(0));
  log("setup", "keys", {
    deployer: deployer.publicKey,
    deployerSol: (await retry(() => l1.getBalance(deployer.publicKey))) / LAMPORTS_PER_SOL,
    creator: creator.publicKey,
    player: player.publicKey,
  });
  const cfg = await retry(() => dep.fetchConfig());
  if (!cfg) throw new Error("config not initialized (run admin-init.ts)");
  if (!cfg.treasury.equals(deployer.publicKey)) throw new Error("treasury is not the deployer; fee assertions assume it is");
  for (const [kp, target] of [[creator, 0.3], [player, 0.2]] as const) {
    const sig = await topUp(dep, kp.publicKey, Math.round(target * LAMPORTS_PER_SOL));
    if (sig) recSig("setup", `fund ${kp === creator ? "creator" : "player"}`, "L1", sig);
  }
  recSig("setup", "faucet creator 10 tUSDC", "L1", await cre.sendL1(await cre.buildFaucetTx(BigInt(10_000_000))));
  recSig("setup", "faucet player 5 tUSDC", "L1", await ply.sendL1(await ply.buildFaucetTx(BigInt(5_000_000))));

  const results: { name: string; ok: boolean; err?: string }[] = [];
  const run = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    log(name.slice(0, 1), `──── ${name} ────`);
    try {
      const r = await fn();
      results.push({ name, ok: true });
      return r;
    } catch (e) {
      console.error(e);
      results.push({ name, ok: false, err: String((e as Error).message ?? e).split("\n")[0] });
      return null;
    }
  };

  const a = await run("A: BOX gacha (tUSDC, SOL + tUSDC + 2 NFTs)", scenarioA);
  const b = await run("B: FIXED claw (SOL, end date)", scenarioB);
  const c = await run("C: BOX claw grip 5000", scenarioC);
  // Settle the machines in end-date order (each waits for its own ends_at).
  const ends: { name: string; machine: PublicKey; revenue: boolean }[] = [];
  if (a) ends.push({ name: "A: cleanup (end, leftovers, vault empty)", machine: a, revenue: false });
  if (b) ends.push({ name: "B: end_machine + leftovers after ends_at", machine: b, revenue: false });
  if (c) ends.push({ name: "C: cleanup (end, leftovers, revenue, vault empty)", machine: c, revenue: true });
  const endAt = new Map<string, number>();
  for (const e of ends) endAt.set(e.name, (await retry(() => cre.fetchMachine(e.machine)))!.endsAt);
  ends.sort((x, y) => endAt.get(x.name)! - endAt.get(y.name)!);
  for (const e of ends) {
    const scn = e.name.slice(0, 1);
    await run(e.name, async () => {
      await endAndWithdrawLeftovers(scn, e.machine);
      if (e.revenue) await withdrawRevenue(scn, e.machine);
      await checkVaultEmpty(scn, e.machine);
    });
  }

  printSummary(results);
  return results.every((r) => r.ok);
}

async function sweep() {
  if (process.env.KEEP_KEYS === "1") return;
  console.log("\nSweeping test keys back to the deployer…");
  for (const bk of burners) {
    const s = await ply.reclaimBurner(bk, deployer.publicKey).catch((e) => `burner sweep failed: ${e}`);
    if (s) console.log("  burner", bk.publicKey.toBase58(), s);
  }
  for (const [name, kp] of [["player", player], ["creator", creator]] as const) {
    try {
      const s = await sweepKey(dep, kp, deployer.publicKey);
      console.log(`  ${name}`, kp.publicKey.toBase58(), `${s.length} txs`);
    } catch (e) {
      console.log(`  ${name} sweep failed:`, String(e));
    }
  }
  console.log("deployer balance:", (await retry(() => l1.getBalance(deployer.publicKey, "confirmed"))) / LAMPORTS_PER_SOL, "SOL");
}

let ok = false;
main()
  .then((r) => (ok = r))
  .catch((e) => console.error("FATAL", e))
  .finally(async () => {
    await sweep().catch((e) => console.error("sweep error", e));
    console.log(`\nE2E ${ok ? "PASSED" : "FAILED"} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    process.exit(ok ? 0 : 1);
  });
