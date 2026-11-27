import { Connection, Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import BN from "bn.js";
import { describe, expect, it } from "vitest";
import {
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_QUEUE,
  LOSE,
  LootcadeClient,
  PROGRAM_ID,
  PROGRAM_IDENTITY,
  STATUS,
  DEFAULT_STYLE,
  encodeStyle,
  machinePda,
  packInstructions,
  sessionPda,
  sessionWins,
  statePda,
  unclaimedPrizeIndices,
  vaultPda,
  type AnchorWallet,
  type MachineAccount,
  type SessionAccount,
} from "../src/index";

const kp = Keypair.generate();
const wallet: AnchorWallet = {
  publicKey: kp.publicKey,
  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T) { return tx; },
  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]) { return txs; },
};
// Never contacted: every test below is offline.
const client = new LootcadeClient({
  l1: new Connection("http://127.0.0.1:1"),
  er: new Connection("http://127.0.0.1:2"),
  wallet,
});

const machine = machinePda(kp.publicKey, 1n);

describe("decoders round-trip through the Anchor coder", () => {
  it("session", async () => {
    const raw = {
      machine, player: kp.publicKey, pullAuthority: PublicKey.unique(), nonce: new BN("18446744073709551615"),
      price: new BN(1_000_000), credits: 5, used: 3, pending: 1, requestId: new BN(7),
      results: [0, LOSE, 2, ...new Array(27).fill(0)], claimedMask: 0x80000001, createdAt: new BN(1_700_000_000),
      expiresAt: new BN(1_700_086_400), bump: 254,
    };
    const data = await client.program.coder.accounts.encode("session", raw);
    const s = client.decodeSession(PublicKey.default, data, true);
    expect(s.nonce).toBe(18446744073709551615n);
    expect(s.requestId).toBe(7n);
    expect(s.claimedMask).toBe(0x80000001);
    expect(s.results.slice(0, 3)).toEqual([0, LOSE, 2]);
    expect(s.expiresAt).toBe(1_700_086_400);
    expect(s.delegated).toBe(true);
  });
  it("machine (+ style decoding)", async () => {
    const raw = {
      creator: kp.publicKey, id: new BN(1), kind: 1, oddsMode: 0, gripBps: 2500, paymentMint: PublicKey.default,
      price: new BN(10), feeBps: 500, status: 1, createdAt: new BN(1), liveAt: new BN(2), endsAt: new BN(0),
      validator: PublicKey.unique(), name: "Claw", uri: "", style: encodeStyle(DEFAULT_STYLE),
      prizes: [{ kind: 0, mint: PublicKey.default, amount: new BN(5), totalQty: 3, fundedQty: 3, rarity: 1, oddsBps: 0, value: new BN(9) }],
      revenueSettled: new BN(100), revenueWithdrawn: new BN(0), pullsSettled: new BN(10), sessionsOpen: 2, bump: 1, vaultBump: 2,
    };
    const data = await client.program.coder.accounts.encode("machine", raw);
    const m = client.decodeMachine(machine, data);
    expect(m.gripBps).toBe(2500);
    expect(m.prizes[0]).toMatchObject({ amount: 5n, totalQty: 3, value: 9n });
    expect(m.styleDecoded).toEqual(DEFAULT_STYLE);
    expect(m.revenueSettled).toBe(100n);
  });
});

describe("instruction builders (offline)", () => {
  const m = { address: machine, status: STATUS.LIVE, paymentMint: PublicKey.default } as MachineAccount;
  it("buildBuyTx = buy + delegate_session + dust", async () => {
    const burner = Keypair.generate();
    const { tx, session, nonce } = await client.buildBuyTx(machine, 3, { machineAccount: m, burner, nonce: 42n });
    expect(nonce).toBe(42n);
    expect(session).toEqual(sessionPda(machine, kp.publicKey, 42n));
    expect(tx.instructions).toHaveLength(3);
    expect(tx.instructions[0].programId).toEqual(PROGRAM_ID);
    expect(tx.instructions[0].keys.map((k) => k.pubkey.toBase58())).toContain(vaultPda(machine).toBase58());
    expect(tx.instructions[1].keys.map((k) => k.pubkey.toBase58())).toContain(DELEGATION_PROGRAM_ID.toBase58());
    expect(tx.instructions[2].programId).toEqual(SystemProgram.programId);
    tx.recentBlockhash = PublicKey.default.toBase58();
    expect(tx.serialize({ requireAllSignatures: false }).length).toBeLessThanOrEqual(1232);
  });
  it("buildPullIx uses the queue / identity / state PDA", async () => {
    const s = { address: sessionPda(machine, kp.publicKey, 1n), machine } as SessionAccount;
    const burner = Keypair.generate();
    const ix = await client.buildPullIx(s, burner.publicKey, 1, new Uint8Array(32));
    const keys = ix.keys.map((k) => k.pubkey.toBase58());
    expect(keys[0]).toBe(burner.publicKey.toBase58());
    expect(ix.keys[0].isSigner).toBe(true);
    expect(keys).toContain(EPHEMERAL_QUEUE.toBase58());
    expect(keys).toContain(PROGRAM_IDENTITY.toBase58());
    expect(keys).toContain(statePda(machine).toBase58());
  });
  it("buildCreateMachineTxs fits every tx", async () => {
    // fetch-free: create machine + 12 SOL prizes
    const { txs } = await client.buildCreateMachineTxs(
      { id: 9n, kind: 0, oddsMode: 0, price: 1n, name: "x", style: DEFAULT_STYLE },
      Array.from({ length: 12 }, () => ({ kind: 0, amount: 1n, qty: 1 })),
    );
    expect(txs.length).toBeGreaterThanOrEqual(3);
    for (const tx of txs) {
      tx.recentBlockhash = PublicKey.default.toBase58();
      expect(tx.serialize({ requireAllSignatures: false }).length).toBeLessThanOrEqual(1232);
    }
  });
});

describe("helpers", () => {
  it("packInstructions splits on size", () => {
    const ix = () => SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: PublicKey.unique(), lamports: 1 });
    const txs = packInstructions(Array.from({ length: 40 }, () => [ix()]), kp.publicKey);
    expect(txs.length).toBeGreaterThan(1);
    expect(txs.reduce((a, t) => a + t.instructions.length, 0)).toBe(40);
  });
  it("unclaimedPrizeIndices / sessionWins", () => {
    const s = { results: [2, LOSE, 0, 2, 5], used: 4, claimedMask: 0b0001 };
    expect(unclaimedPrizeIndices(s)).toEqual([0, 2]);
    expect(sessionWins(s)).toEqual([{ index: 0, count: 1 }, { index: 2, count: 2 }]);
  });
});
