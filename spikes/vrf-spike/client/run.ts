/**
 * VRF spike client (devnet).
 *
 *   pnpm spike                      # 4 base rolls + extra-accounts probe + macro-callback probe
 *   pnpm spike -- --rolls 2 --no-probes
 *
 * Env: RPC_URL (default https://api.devnet.solana.com), WALLET (default ~/.config/solana/id.json)
 *
 * For every request it records: request sig, callback sig (via getSignaturesForAddress on the
 * state PDA), latency (request confirmed -> state observed updated, both by 300 ms polling and by
 * onAccountChange), payer lamport delta of the request tx (tx fee + VRF fee), and the compute
 * units of the oracle's callback tx.
 */
import anchor from "@anchor-lang/core";
import {
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_EPOCH_SCHEDULE_PUBKEY,
  SYSVAR_INSTRUCTIONS_PUBKEY,
  SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  SYSVAR_SLOT_HISTORY_PUBKEY,
  SYSVAR_STAKE_HISTORY_PUBKEY,
  type AccountMeta,
} from "@solana/web3.js";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { VrfSpike } from "../target/types/vrf_spike.js";

// @anchor-lang/core ships CJS as "main" without an "exports" map: under ESM only some named
// exports are detectable (BN / Wallet are not), so use the default import.
const { AnchorProvider, Program, Wallet, BN } = anchor;

const HERE = dirname(fileURLToPath(import.meta.url));
const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const WALLET = process.env.WALLET ?? join(homedir(), ".config/solana/id.json");
const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const POLL_MS = 300;
const TIMEOUT_MS = 60_000;

const argv = process.argv.slice(2);
const ROLLS = Number(argv[argv.indexOf("--rolls") + 1] || 0) || 4;
const PROBES = !argv.includes("--no-probes");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Row = {
  label: string;
  nonce: number;
  requestSig: string;
  callbackSig: string | null;
  requestSlot: number | null;
  callbackSlot: number | null;
  latencyPollMs: number | null;
  latencySubMs: number | null;
  payerDeltaLamports: number | null;
  requestFeeLamports: number | null;
  requestCu: number | null;
  callbackTxCu: number | null;
  callbackProgramCu: number | null;
  oracle: string | null;
  callbackExtraAccounts: number | null;
  roll: string | null;
  error?: string;
};

async function main() {
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET, "utf8"))));
  const connection = new Connection(RPC_URL, { commitment: "confirmed" });
  const provider = new AnchorProvider(connection, new Wallet(payer), { commitment: "confirmed" });
  const idl = JSON.parse(readFileSync(join(HERE, "../target/idl/vrf_spike.json"), "utf8")) as VrfSpike;
  const program = new Program<VrfSpike>(idl, provider);
  const programId = program.programId;

  const [statePda] = PublicKey.findProgramAddressSync(
    [Buffer.from("state"), payer.publicKey.toBuffer()],
    programId,
  );
  const [scopedIdentity] = PublicKey.findProgramAddressSync(
    [Buffer.from("identity"), programId.toBuffer()],
    VRF_PROGRAM_ID,
  );
  // NB: target/idl/*.json keeps snake_case names; target/types/*.ts declares camelCase.
  const rawIdl = idl as unknown as { instructions: { name: string; accounts: { address?: string }[] }[] };
  const idlIdentity = rawIdl.instructions.find((i) => i.name === "callback_roll")!.accounts[0];
  console.log("program        ", programId.toBase58());
  console.log("payer          ", payer.publicKey.toBase58());
  console.log("state PDA      ", statePda.toBase58());
  console.log("scoped identity", scopedIdentity.toBase58(), "(IDL:", idlIdentity.address, ")");
  console.log("payer balance  ", (await connection.getBalance(payer.publicKey)) / 1e9, "SOL");

  if (!(await connection.getAccountInfo(statePda))) {
    const sig = await program.methods.initialize().accounts({ payer: payer.publicKey }).rpc();
    console.log("initialize     ", sig);
  }

  const rows: Row[] = [];
  for (let i = 0; i < ROLLS; i++) rows.push(await roll(`base#${i + 1}`, "requestRoll", []));
  if (PROBES) {
    const sysvars: AccountMeta[] = [
      SYSVAR_CLOCK_PUBKEY,
      SYSVAR_RENT_PUBKEY,
      SYSVAR_EPOCH_SCHEDULE_PUBKEY,
      SYSVAR_INSTRUCTIONS_PUBKEY,
      SYSVAR_SLOT_HISTORY_PUBKEY,
      SYSVAR_STAKE_HISTORY_PUBKEY,
      SYSVAR_RECENT_BLOCKHASHES_PUBKEY,
    ].map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }));
    rows.push(await roll("probe:8-callback-accounts", "requestRoll", sysvars));
    rows.push(await roll("probe:macro-callback", "requestRollMacroCb", []));
  }

  console.table(
    rows.map((r) => ({
      label: r.label,
      nonce: r.nonce,
      req: r.requestSig.slice(0, 12),
      cb: r.callbackSig?.slice(0, 12) ?? "-",
      "lat poll ms": r.latencyPollMs,
      "lat ws ms": r.latencySubMs,
      "slots": r.callbackSlot && r.requestSlot ? r.callbackSlot - r.requestSlot : null,
      "payer Δ lamports": r.payerDeltaLamports,
      "cb tx CU": r.callbackTxCu,
      "cb prog CU": r.callbackProgramCu,
      extra: r.callbackExtraAccounts,
      err: r.error ?? "",
    })),
  );
  const out = join(HERE, "results.json");
  writeFileSync(out, JSON.stringify({ rpc: RPC_URL, program: programId.toBase58(), statePda: statePda.toBase58(), at: new Date().toISOString(), rows }, null, 2));
  console.log("results ->", out);
  console.log("payer balance  ", (await connection.getBalance(payer.publicKey)) / 1e9, "SOL");

  async function roll(
    label: string,
    method: "requestRoll" | "requestRollMacroCb",
    remaining: AccountMeta[],
  ): Promise<Row> {
    const before = await program.account.rollState.fetch(statePda);
    const nonce = before.nonce.toNumber() + 1;
    const clientSeed = new BN(Math.floor(Math.random() * 2 ** 48));

    // Subscription in parallel with polling; whichever observes the update first.
    let subAt: number | null = null;
    const subId = connection.onAccountChange(
      statePda,
      (info) => {
        const s = program.coder.accounts.decode("rollState", info.data);
        if (!s.pending && s.fulfilledNonce.toNumber() === nonce && subAt === null) subAt = Date.now();
      },
      { commitment: "confirmed" },
    );

    const row: Row = {
      label, nonce, requestSig: "", callbackSig: null, requestSlot: null, callbackSlot: null,
      latencyPollMs: null, latencySubMs: null, payerDeltaLamports: null, requestFeeLamports: null,
      requestCu: null, callbackTxCu: null, callbackProgramCu: null, oracle: null,
      callbackExtraAccounts: null, roll: null,
    };
    try {
      row.requestSig = await program.methods[method](clientSeed)
        .accounts({ payer: payer.publicKey })
        .remainingAccounts(remaining)
        .rpc({ commitment: "confirmed" });
      const t0 = Date.now();
      console.log(`[${label}] request ${row.requestSig}`);

      // Poll the state PDA every 300 ms until the callback lands (or 60 s).
      let s = before;
      while (Date.now() - t0 < TIMEOUT_MS) {
        s = await program.account.rollState.fetch(statePda, "confirmed");
        if (!s.pending && s.fulfilledNonce.toNumber() === nonce) break;
        await sleep(POLL_MS);
      }
      const t1 = Date.now();
      await connection.removeAccountChangeListener(subId);
      if (s.pending || s.fulfilledNonce.toNumber() !== nonce) throw new Error(`no callback within ${TIMEOUT_MS} ms`);
      row.latencyPollMs = t1 - t0;
      row.latencySubMs = subAt !== null ? subAt - t0 : null;
      row.requestSlot = s.requestSlot.toNumber();
      row.callbackSlot = s.callbackSlot.toNumber();
      row.callbackExtraAccounts = s.callbackExtraAccounts;
      row.roll = s.roll.toString();

      // Request tx: exact payer delta (fee + VRF fee transferred to the queue).
      const reqTx = await connection.getTransaction(row.requestSig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (reqTx?.meta) {
        row.payerDeltaLamports = reqTx.meta.preBalances[0] - reqTx.meta.postBalances[0];
        row.requestFeeLamports = reqTx.meta.fee;
        row.requestCu = reqTx.meta.computeUnitsConsumed ?? null;
      }

      // Callback tx: newest signature on the state PDA other than our request.
      for (let attempt = 0; attempt < 10 && !row.callbackSig; attempt++) {
        const sigs = await connection.getSignaturesForAddress(statePda, { limit: 10 }, "confirmed");
        const hit = sigs.find((x) => x.signature !== row.requestSig && x.slot === row.callbackSlot && !x.err);
        if (hit) row.callbackSig = hit.signature;
        else await sleep(500);
      }
      if (row.callbackSig) {
        const cbTx = await connection.getTransaction(row.callbackSig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
        const keys = cbTx?.transaction.message.getAccountKeys().staticAccountKeys ?? [];
        row.oracle = keys[0]?.toBase58() ?? null;
        row.callbackTxCu = cbTx?.meta?.computeUnitsConsumed ?? null;
        const m = (cbTx?.meta?.logMessages ?? [])
          .map((l) => l.match(new RegExp(`^Program ${programId.toBase58()} consumed (\\d+) of`)))
          .find(Boolean);
        row.callbackProgramCu = m ? Number(m[1]) : null;
        const cbLog = (cbTx?.meta?.logMessages ?? []).find((l) => l.includes("vrf callback:"));
        console.log(`[${label}] callback ${row.callbackSig} ${cbLog ?? ""}`);
      }
    } catch (e) {
      row.error = e instanceof Error ? e.message : String(e);
      console.error(`[${label}] FAILED`, e);
      await connection.removeAccountChangeListener(subId).catch(() => {});
    }
    return row;
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
