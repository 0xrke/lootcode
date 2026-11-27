/**
 * Shared helpers for the devnet scripts (e2e-devnet.ts, seed-demo.ts): keypair wallets, explorer links,
 * test-NFT minting, tx-meta balance deltas and test-key sweeping. Node only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  VersionedTransaction,
  type VersionedTransactionResponse,
} from "@solana/web3.js";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  AuthorityType,
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnInstruction,
  createCloseAccountInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  createSetAuthorityInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { DEFAULT_ER_RPC, DEFAULT_ER_WS, DEFAULT_RPC, LootcadeClient, type AnchorWallet } from "@lootcade/sdk";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * fetch for the public devnet RPC: spaces request starts by `gapMs` (≈ 6 req/s, under the 100 req / 10 s per-IP
 * limit shared with other local tools) and retries 429 / 5xx with exponential backoff (up to ~1 min).
 */
export function throttledFetch(gapMs = 150): typeof fetch {
  let next = 0;
  const slot = async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + gapMs;
    if (at > now) await sleep(at - now);
  };
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    for (let i = 0; ; i++) {
      await slot();
      let res: Response | null = null;
      try {
        res = await fetch(input, init);
      } catch (e) {
        if (i >= 6) throw e;
      }
      if (res && res.status !== 429 && res.status < 500) return res;
      if (res && i >= 8) return res;
      const backoff = Math.min(1000 * 2 ** i, 10_000);
      next = Math.max(next, Date.now() + backoff); // everyone waits after a 429
      await sleep(backoff);
    }
  }) as typeof fetch;
}

/** L1 (throttled, 429-patient) + ER connections for scripts. */
export function makeConnections(): { l1: Connection; er: Connection } {
  const l1 = new Connection(DEFAULT_RPC, { commitment: "confirmed", fetch: throttledFetch(), disableRetryOnRateLimit: true });
  const er = new Connection(DEFAULT_ER_RPC, { commitment: "confirmed", wsEndpoint: DEFAULT_ER_WS });
  return { l1, er };
}

export function loadKp(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

/** Loads keys/test/<name>.json, creating it on first use. */
export function testKey(name: string): Keypair {
  const dir = join(ROOT, "keys/test");
  mkdirSync(dir, { recursive: true });
  const p = join(dir, `${name}.json`);
  if (!existsSync(p)) writeFileSync(p, JSON.stringify(Array.from(Keypair.generate().secretKey)));
  return loadKp(p);
}

export function walletOf(kp: Keypair): AnchorWallet {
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

export const l1Link = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const erLink = (sig: string) =>
  `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(DEFAULT_ER_RPC)}`;
export const addrLink = (a: PublicKey | string) => `https://explorer.solana.com/address/${a.toString()}?cluster=devnet`;

/** Retries a read on transient RPC errors (429, fetch failures) with backoff. */
export async function retry<T>(fn: () => Promise<T>, attempts = 6, baseMs = 500): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (i >= attempts - 1 || !/429|Too Many|fetch failed|ECONNRESET|timed out|socket hang up|503|502/i.test(msg)) throw e;
      await sleep(baseMs * 2 ** i);
    }
  }
}

/**
 * Mints a plain SPL "test NFT" (decimals 0, supply 1, mint authority revoked) to `owner`.
 * No Metaplex metadata: the program treats it like any classic SPL token.
 */
export async function mintPlainNft(client: LootcadeClient, owner: PublicKey): Promise<{ mint: PublicKey; sig: string }> {
  const mintKp = Keypair.generate();
  const rent = await retry(() => client.l1.getMinimumBalanceForRentExemption(MINT_SIZE));
  const ownerAta = getAssociatedTokenAddressSync(mintKp.publicKey, owner);
  const tx = new Transaction().add(
    SystemProgram.createAccount({
      fromPubkey: owner,
      newAccountPubkey: mintKp.publicKey,
      lamports: rent,
      space: MINT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMint2Instruction(mintKp.publicKey, 0, owner, null),
    createAssociatedTokenAccountIdempotentInstruction(owner, ownerAta, owner, mintKp.publicKey),
    createMintToInstruction(mintKp.publicKey, ownerAta, owner, 1),
    createSetAuthorityInstruction(mintKp.publicKey, owner, AuthorityType.MintTokens, null),
  );
  tx.feePayer = owner;
  const sig = await client.sendL1(tx, [mintKp]);
  return { mint: mintKp.publicKey, sig };
}

/** Fetches confirmed L1 transactions (retrying while the RPC node has not indexed them yet). */
export async function getTxs(conn: Connection, sigs: string[]): Promise<VersionedTransactionResponse[]> {
  const out: VersionedTransactionResponse[] = [];
  for (const sig of sigs) {
    let tx: VersionedTransactionResponse | null = null;
    for (let i = 0; i < 12 && !tx; i++) {
      tx = await retry(() => conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }));
      if (!tx) await sleep(800);
    }
    if (!tx) throw new Error(`transaction ${sig} not found`);
    out.push(tx);
  }
  return out;
}

export interface Deltas {
  /** lamport delta per account (sum over the txs) */
  lamports: Map<string, bigint>;
  /** token amount delta per `${owner}:${mint}` */
  tokens: Map<string, bigint>;
  /** fees paid per fee payer */
  fees: Map<string, bigint>;
  /** accounts that did not exist before a tx (pre = 0, post > 0): address → rent */
  created: Map<string, bigint>;
}

/** Exact balance deltas from tx metas (immune to lagging RPC nodes serving stale getBalance). */
export function deltas(txs: VersionedTransactionResponse[]): Deltas {
  const d: Deltas = { lamports: new Map(), tokens: new Map(), fees: new Map(), created: new Map() };
  const add = (m: Map<string, bigint>, k: string, v: bigint) => m.set(k, (m.get(k) ?? BigInt(0)) + v);
  for (const tx of txs) {
    const meta = tx.meta;
    if (!meta) throw new Error("tx without meta");
    if (meta.err) throw new Error(`tx failed: ${JSON.stringify(meta.err)}`);
    const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: meta.loadedAddresses ?? undefined });
    for (let i = 0; i < keys.length; i++) {
      const k = keys.get(i)!.toBase58();
      const pre = BigInt(meta.preBalances[i]);
      const post = BigInt(meta.postBalances[i]);
      add(d.lamports, k, post - pre);
      if (pre === BigInt(0) && post > BigInt(0)) add(d.created, k, post);
    }
    add(d.fees, keys.get(0)!.toBase58(), BigInt(meta.fee));
    const tok = new Map<number, { owner: string; mint: string; pre: bigint; post: bigint }>();
    for (const b of meta.preTokenBalances ?? [])
      tok.set(b.accountIndex, { owner: b.owner ?? "?", mint: b.mint, pre: BigInt(b.uiTokenAmount.amount), post: BigInt(0) });
    for (const b of meta.postTokenBalances ?? []) {
      const e = tok.get(b.accountIndex) ?? { owner: b.owner ?? "?", mint: b.mint, pre: BigInt(0), post: BigInt(0) };
      e.post = BigInt(b.uiTokenAmount.amount);
      tok.set(b.accountIndex, e);
    }
    for (const e of tok.values()) add(d.tokens, `${e.owner}:${e.mint}`, e.post - e.pre);
  }
  return d;
}

export const get = (m: Map<string, bigint>, k: PublicKey | string) => m.get(k.toString()) ?? BigInt(0);
export const tokKey = (owner: PublicKey, mint: PublicKey) => `${owner.toBase58()}:${mint.toBase58()}`;

/** Tops `to` up to `target` lamports from `from` (no-op when already there). */
export async function topUp(fromClient: LootcadeClient, to: PublicKey, target: number): Promise<string | null> {
  const bal = await retry(() => fromClient.l1.getBalance(to, "confirmed"));
  if (bal >= target) return null;
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: fromClient.wallet!.publicKey, toPubkey: to, lamports: target - bal }),
  );
  return fromClient.sendL1(tx);
}

/**
 * Sweeps a throwaway test key back to `to`: burns every token balance, closes the token accounts
 * (rent → `to`), then transfers all remaining SOL. The key pays its own fees.
 */
export async function sweepKey(base: LootcadeClient, kp: Keypair, to: PublicKey): Promise<string[]> {
  const client = new LootcadeClient({ l1: base.l1, er: base.er, wallet: walletOf(kp) });
  const conn = client.l1;
  const sigs: string[] = [];
  const accts = await retry(() => conn.getParsedTokenAccountsByOwner(kp.publicKey, { programId: TOKEN_PROGRAM_ID }));
  const ixs = accts.value.flatMap(({ pubkey, account }) => {
    const info = (account.data as { parsed: { info: { mint: string; tokenAmount: { amount: string } } } }).parsed.info;
    const amount = BigInt(info.tokenAmount.amount);
    const mint = new PublicKey(info.mint);
    return [
      ...(amount > BigInt(0) ? [createBurnInstruction(pubkey, mint, kp.publicKey, amount)] : []),
      createCloseAccountInstruction(pubkey, to, kp.publicKey),
    ];
  });
  for (let i = 0; i < ixs.length; i += 10) {
    const tx = new Transaction().add(...ixs.slice(i, i + 10));
    tx.feePayer = kp.publicKey;
    sigs.push(await client.sendL1(tx));
  }
  const bal = await retry(() => conn.getBalance(kp.publicKey, "confirmed"));
  if (bal > 5000) {
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: to, lamports: bal - 5000 }));
    tx.feePayer = kp.publicKey;
    sigs.push(await client.sendL1(tx));
  }
  return sigs;
}
