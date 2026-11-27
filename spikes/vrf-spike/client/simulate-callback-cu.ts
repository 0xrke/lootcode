/**
 * Measure the compute units of the two callback variants WITHOUT the oracle (free: simulation).
 *
 * simulateTransaction with sigVerify=false lets the message mark the scoped VRF identity PDA as a
 * signer, so the Anchor `Signer` check passes and the identity `address` constraint really runs.
 *   callback_roll        -> address = VRF_SCOPED_IDENTITY (compile-time const)
 *   callback_roll_macro  -> address injected by #[vrf_callback]
 *                           (scoped_vrf_identity_const(&crate::ID) evaluated at RUNTIME)
 *
 *   pnpm tsx client/simulate-callback-cu.ts
 */
import anchor from "@anchor-lang/core";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { VrfSpike } from "../target/types/vrf_spike.js";

const { AnchorProvider, Program, Wallet, BN } = anchor;
const HERE = dirname(fileURLToPath(import.meta.url));
const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");

const payer = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(join(homedir(), ".config/solana/id.json"), "utf8"))),
);
const connection = new Connection(RPC_URL, "confirmed");
const provider = new AnchorProvider(connection, new Wallet(payer), { commitment: "confirmed" });
const idl = JSON.parse(readFileSync(join(HERE, "../target/idl/vrf_spike.json"), "utf8")) as VrfSpike;
const program = new Program<VrfSpike>(idl, provider);
const [statePda] = PublicKey.findProgramAddressSync(
  [Buffer.from("state"), payer.publicKey.toBuffer()],
  program.programId,
);
const [identity] = PublicKey.findProgramAddressSync(
  [Buffer.from("identity"), program.programId.toBuffer()],
  VRF_PROGRAM_ID,
);
const state = await program.account.rollState.fetch(statePda);
// Use the current nonce so the handler takes the "fulfil" path when the state is pending.
const nonce = state.nonce;

for (const method of ["callbackRoll", "callbackRollMacro"] as const) {
  const ix = await program.methods[method](Array(32).fill(7), new BN(nonce))
    .accountsPartial({ vrfProgramIdentity: identity, state: statePda })
    .instruction();
  const msg = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: PublicKey.default.toBase58(),
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ix],
  }).compileToV0Message();
  const tx = new VersionedTransaction(msg); // unsigned: sigVerify=false
  const sim = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
  const ours = (sim.value.logs ?? []).find((l) => l.startsWith(`Program ${program.programId.toBase58()} consumed`));
  console.log(method.padEnd(18), "err:", JSON.stringify(sim.value.err), "| total CU:", sim.value.unitsConsumed, "|", ours);
  if (sim.value.err) console.log((sim.value.logs ?? []).join("\n"));
}
process.exit(0);
