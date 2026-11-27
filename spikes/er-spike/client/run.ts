/**
 * ER spike client (devnet).  pnpm spike
 *
 * L1: init_state -> add_credits(5) -> delegate_state(validator=devnet-us)
 * ER: 3x roll (wait for each VRF callback on the ER) -> commit_state
 * L1: wait for committed data (rolls=3) -> read_on_l1 (account still delegated)
 * ER: undelegate_state  ->  L1: wait until owner == er_spike again
 *
 * Env: RPC_URL (default https://api.devnet.solana.com), ER_URL (default
 * https://devnet-us.magicblock.app), ER_VALIDATOR (default MUS3hc9T...), WALLET.
 */
import anchor from "@anchor-lang/core";
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  type Finality,
} from "@solana/web3.js";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ErSpike } from "../target/types/er_spike.js";

const { AnchorProvider, Program, Wallet, BN, BorshCoder, EventParser } = anchor;

const HERE = dirname(fileURLToPath(import.meta.url));
const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const ER_URL = process.env.ER_URL ?? "https://devnet-us.magicblock.app";
const ER_WS = ER_URL.replace(/^http/, "ws");
const ER_VALIDATOR = new PublicKey(
  process.env.ER_VALIDATOR ?? "MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd",
);
const WALLET = process.env.WALLET ?? join(homedir(), ".config/solana/id.json");
const DLP = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
const ROLLS = 3;
const POLL_MS = 200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const C: Finality = "confirmed";

const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET, "utf8"))));
const l1 = new Connection(RPC_URL, C);
const er = new Connection(ER_URL, { commitment: C, wsEndpoint: ER_WS });
const wallet = new Wallet(payer);
const idl = JSON.parse(readFileSync(join(HERE, "../target/idl/er_spike.json"), "utf8"));
const program = new Program<ErSpike>(idl, new AnchorProvider(l1, wallet, { commitment: C }));
const erProgram = new Program<ErSpike>(idl, new AnchorProvider(er, wallet, { commitment: C, skipPreflight: true }));
const [statePda] = PublicKey.findProgramAddressSync(
  [Buffer.from("state"), payer.publicKey.toBuffer()],
  program.programId,
);

const log: Record<string, unknown>[] = [];
const rec = (step: string, o: Record<string, unknown>) => {
  const row = { step, ...o };
  log.push(row);
  console.log(JSON.stringify(row));
};

async function sendL1(step: string, tx: Transaction) {
  const before = await l1.getBalance(payer.publicKey, C);
  const t0 = Date.now();
  const sig = await program.provider.sendAndConfirm!(tx, [payer], { commitment: C });
  const ms = Date.now() - t0;
  const meta = (await l1.getTransaction(sig, { commitment: C, maxSupportedTransactionVersion: 0 }))?.meta;
  const after = await l1.getBalance(payer.publicKey, C);
  rec(step, { layer: "L1", sig, confirmMs: ms, fee: meta?.fee, payerDelta: after - before, cu: meta?.computeUnitsConsumed });
  return { sig, meta };
}

async function sendER(step: string, tx: Transaction) {
  const before = await er.getBalance(payer.publicKey, C);
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await er.getLatestBlockhash(C)).blockhash;
  tx.sign(payer);
  const t0 = Date.now();
  const sig = await er.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  const conf = await er.confirmTransaction(sig, C);
  const confirmedAt = Date.now();
  const ms = confirmedAt - t0;
  let meta = null;
  for (let i = 0; i < 20 && !meta; i++) {
    meta = (await er.getTransaction(sig, { commitment: C, maxSupportedTransactionVersion: 0 }))?.meta ?? null;
    if (!meta) await sleep(150);
  }
  const after = await er.getBalance(payer.publicKey, C);
  rec(step, {
    layer: "ER", sig, confirmMs: ms, err: conf.value.err ?? meta?.err ?? null, fee: meta?.fee,
    payerDeltaER: after - before, cu: meta?.computeUnitsConsumed,
  });
  if (conf.value.err || meta?.err) {
    console.log(meta?.logMessages?.join("\n"));
    throw new Error(`${step} failed on ER: ${JSON.stringify(conf.value.err ?? meta?.err)}`);
  }
  return { sig, meta, sentAt: t0, confirmedAt };
}

function decode(data: Buffer) {
  return program.coder.accounts.decode("state", data) as {
    credits: anchor.BN; rolls: anchor.BN; lastValue: anchor.BN; pending: boolean; lastRand: number[];
  };
}

async function waitFor<T>(label: string, fn: () => Promise<T | null>, timeoutMs = 120_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn().catch(() => null);
    if (v !== null && v !== undefined) return { v, ms: Date.now() - t0 };
    await sleep(POLL_MS);
  }
  throw new Error(`timeout waiting for ${label}`);
}

async function main() {
  const startBal = await l1.getBalance(payer.publicKey);
  console.log({ program: program.programId.toBase58(), statePda: statePda.toBase58(), ER_URL, ER_VALIDATOR: ER_VALIDATOR.toBase58(), startBal });

  // ---- L1 setup
  if (!(await l1.getAccountInfo(statePda))) {
    await sendL1("init_state", await program.methods.initState().accounts({ payer: payer.publicKey }).transaction());
  }
  await sendL1("add_credits(5)", await program.methods.addCredits(new BN(5)).accounts({ payer: payer.publicKey }).transaction());

  // ---- delegate
  const delTx = await program.methods
    .delegateState()
    .accounts({ payer: payer.publicKey })
    .remainingAccounts([{ pubkey: ER_VALIDATOR, isSigner: false, isWritable: false }])
    .transaction();
  const tDel = Date.now();
  await sendL1("delegate_state", delTx);
  const l1Owner = (await l1.getAccountInfo(statePda, C))!.owner.toBase58();
  const erSeen = await waitFor("state visible on ER", async () => {
    const a = await er.getAccountInfo(statePda, C);
    return a && a.data.length > 0 ? a : null;
  });
  rec("delegation_visible_on_ER", { l1Owner, erOwner: erSeen.v.owner.toBase58(), msAfterL1Confirm: Date.now() - tDel, pollMs: erSeen.ms, credits: decode(erSeen.v.data).credits.toString() });

  // ---- rolls in ER
  for (let i = 0; i < ROLLS; i++) {
    const before = decode((await er.getAccountInfo(statePda, C))!.data);
    const tx = await erProgram.methods.roll(new BN(Date.now())).accounts({ payer: payer.publicKey }).transaction();
    // Start polling the ER account before sending, so the callback is observed as soon as it lands.
    let cbAt = 0;
    const cbP = waitFor(`callback #${i + 1}`, async () => {
      const a = await er.getAccountInfo(statePda, C);
      if (!a) return null;
      const s = decode(a.data);
      if (s.rolls.gt(before.rolls) && !s.pending) { cbAt = Date.now(); return s; }
      return null;
    }, 60_000);
    const { sig, sentAt, confirmedAt } = await sendER(`roll#${i + 1}`, tx);
    const cb = await cbP;
    const sigs = await er.getSignaturesForAddress(statePda, { limit: 5 }, C).catch(() => []);
    const cbSig = sigs.find((s) => s.signature !== sig)?.signature ?? null;
    const reqSlot = sigs.find((s) => s.signature === sig)?.slot ?? null;
    const cbSlot = sigs.find((s) => s.signature === cbSig)?.slot ?? null;
    rec(`callback#${i + 1}`, {
      requestSig: sig, callbackSig: cbSig, requestSlotER: reqSlot, callbackSlotER: cbSlot,
      msSendToRequestConfirmed: confirmedAt - sentAt, msSendToCallbackSeen: cbAt - sentAt, msRequestConfirmedToCallbackSeen: cbAt - confirmedAt,
      rolls: cb.v.rolls.toString(), credits: cb.v.credits.toString(), lastValue: cb.v.lastValue.toString(),
    });
  }

  // ---- commit (stay delegated)
  const erState = decode((await er.getAccountInfo(statePda, C))!.data);
  const tCommit = Date.now();
  const { meta: commitMeta } = await sendER("commit_state", await erProgram.methods.commitState().accounts({ payer: payer.publicKey }).transaction());
  const commitLogSig = commitMeta?.logMessages?.find((l) => /ScheduledCommitSent|signature/i.test(l)) ?? null;
  const l1Seen = await waitFor("rolls=3 on L1", async () => {
    const a = await l1.getAccountInfo(statePda, C);
    if (!a) return null;
    const s = decode(a.data);
    return s.rolls.toNumber() === erState.rolls.toNumber() ? { a, s } : null;
  }, 180_000);
  const l1Sigs = await l1.getSignaturesForAddress(statePda, { limit: 3 }, C);
  rec("commit_visible_on_L1", {
    msFromCommitSend: Date.now() - tCommit, l1Owner: l1Seen.v.a.owner.toBase58(), rolls: l1Seen.v.s.rolls.toString(),
    lastValue: l1Seen.v.s.lastValue.toString(), credits: l1Seen.v.s.credits.toString(), latestL1SigsOnPda: l1Sigs.map((s) => s.signature), commitLog: commitLogSig,
  });

  // ---- read on L1 while delegated
  const readTx = await program.methods.readOnL1(payer.publicKey).accounts({ state: statePda }).transaction();
  const { meta: readMeta } = await sendL1("read_on_l1", readTx);
  const readLog = readMeta?.logMessages?.find((l) => l.includes("read_on_l1:"));
  const events = [...new EventParser(program.programId, new BorshCoder(idl)).parseLogs(readMeta?.logMessages ?? [])];
  rec("read_on_l1_result", { readLog, event: events.map((e) => ({ name: e.name, data: Object.fromEntries(Object.entries(e.data).map(([k, v]) => [k, String(v)])) })) });

  // ---- undelegate
  const tUnd = Date.now();
  await sendER("undelegate_state", await erProgram.methods.undelegateState().accounts({ payer: payer.publicKey }).transaction());
  const owned = await waitFor("owner restored on L1", async () => {
    const a = await l1.getAccountInfo(statePda, C);
    return a && a.owner.equals(program.programId) ? a : null;
  }, 180_000);
  const fin = decode(owned.v.data);
  rec("undelegated_owner_restored", {
    msFromUndelegateSend: Date.now() - tUnd, owner: owned.v.owner.toBase58(), rolls: fin.rolls.toString(), credits: fin.credits.toString(), lastValue: fin.lastValue.toString(),
  });
  const after = await program.account.state.fetch(statePda);
  rec("anchor_fetch_after_undelegate", { rolls: after.rolls.toString(), credits: after.credits.toString() });

  const endBal = await l1.getBalance(payer.publicKey);
  rec("totals", { startBal, endBal, l1SpentLamports: startBal - endBal, stateRent: owned.v.lamports });
  writeFileSync(join(HERE, `run-${Date.now()}.json`), JSON.stringify(log, null, 2));
}

main().catch((e) => {
  console.error(e);
  writeFileSync(join(HERE, `run-failed-${Date.now()}.json`), JSON.stringify(log, null, 2));
  process.exit(1);
});
