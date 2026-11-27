// Audit regression: buildClaimTxs used to put one 400k CU limit on the first tx only, so a session
// with many distinct wins (≥ 10 SOL prizes ≈ 41k CU each) packed into that tx always failed.
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { LOSE, LootcadeClient, SOL_MINT, machinePda, type AnchorWallet, type MachineAccount, type SessionAccount } from "../src/index";

const kp = Keypair.generate();
const wallet: AnchorWallet = {
  publicKey: kp.publicKey,
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T) { return tx; },
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]) { return txs; },
};
const client = new LootcadeClient({ l1: new Connection("http://127.0.0.1:1"), er: new Connection("http://127.0.0.1:2"), wallet });

// Measured in MagicSVM (claim_prize, 32-prize machine): SOL ≈ 41k CU, token + new ATA ≈ 75k.
const SOL_CLAIM_CU = 41_000;

function cuLimit(tx: Transaction): number | null {
  const ix = tx.instructions[0];
  if (!ix.programId.equals(ComputeBudgetProgram.programId) || ix.data[0] !== 2) return null;
  return ix.data.readUInt32LE(1);
}

describe("buildClaimTxs compute budget", () => {
  it("every tx carries a CU limit that covers its claims", async () => {
    const machine = machinePda(kp.publicKey, 9n);
    const m = {
      address: machine,
      paymentMint: SOL_MINT,
      prizes: Array.from({ length: 32 }, () => ({ mint: SOL_MINT })),
    } as unknown as MachineAccount;
    const results = Array.from({ length: 30 }, (_, k) => (k < 19 ? k : LOSE)); // 19 distinct SOL wins
    const s = {
      address: PublicKey.unique(), machine, player: kp.publicKey, used: 30, credits: 30, results, claimedMask: 0, delegated: false,
    } as unknown as SessionAccount;
    const c = client as unknown as { fetchSession: unknown; fetchMachine: unknown };
    c.fetchSession = async () => s;
    c.fetchMachine = async () => m;
    const txs = await client.buildClaimTxs(s.address);
    let claims = 0;
    for (const tx of txs) {
      const units = cuLimit(tx);
      expect(units).not.toBeNull();
      const n = tx.instructions.length - 1; // claim_prize ×k (+ close_session)
      expect(n).toBeLessThanOrEqual(13);
      expect(units!).toBeGreaterThanOrEqual(n * SOL_CLAIM_CU + 20_000);
      expect(units!).toBeLessThanOrEqual(1_400_000);
      tx.recentBlockhash = PublicKey.default.toBase58();
      expect(tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length).toBeLessThanOrEqual(1232);
      claims += n;
    }
    expect(claims).toBe(20); // 19 claims + close_session
  });
});
