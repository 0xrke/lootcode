/**
 * LootcadeClient — L1 + Ephemeral Rollup client for the lootcade program (INTERFACE.md §4).
 *
 * Two Anchor programs share one IDL:
 *  - `program`   → L1 connection (custody, payments, claims, creator flows)
 *  - `erProgram` → ER connection (pull / finish / end_machine; live MachineState & Session reads)
 *
 * Delegation model: while delegated, an account is owned by the delegation program on L1 (data =
 * last commit, same layout) and by our program on the ER (live data). `delegated` flags on decoded
 * accounts come from the L1 owner.
 */
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_SLOT_HASHES_PUBKEY,
  Transaction,
  type AccountInfo,
  type GetProgramAccountsFilter,
  type Signer,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
} from "@solana/spl-token";
import BN from "bn.js";
import type { Program as ProgramT } from "@anchor-lang/core";
import anchor, { AnchorProvider, Program } from "./anchor";
import idlJson from "./idl/lootcade.json";
import type { Lootcade } from "./idl/lootcade";
import {
  BURNER_DUST_LAMPORTS,
  DEFAULT_ER_RPC,
  DEFAULT_ER_WS,
  DEFAULT_RPC,
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_QUEUE,
  KIND,
  LOSE,
  MAX_CREDITS,
  PRIZE_KIND,
  PROGRAM_ID,
  SOL_MINT,
  STATUS,
} from "./constants";
import { ata, configPda, machinePda, sessionPda, statePda, tusdcMintPda, vaultAta, vaultPda } from "./pda";
import { decodeStyle, encodeStyle } from "./style";
import { listBurnerSessions, saveBurner } from "./burner";
import type {
  AnchorWallet,
  ConfigAccount,
  CreateMachineInput,
  MachineAccount,
  MachineStateAccount,
  Prize,
  PrizeInput,
  SessionAccount,
} from "./types";

export type LootcadeProgram = ProgramT<Lootcade>;
export const IDL = idlJson as Lootcade;

/** VRF program (ephemeral-vrf-sdk `VRF_PROGRAM_ID`). */
export const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
/** MagicBlock magic program + context (injected by `#[commit]`). */
export const MAGIC_PROGRAM_ID = new PublicKey("Magic11111111111111111111111111111111111111");
export const MAGIC_CONTEXT_ID = new PublicKey("MagicContext1111111111111111111111111111111");
/** PDA(["identity"], PROGRAM_ID) — signs VRF requests (program side `PROGRAM_IDENTITY`). */
export const PROGRAM_IDENTITY = PublicKey.findProgramAddressSync([Buffer.from("identity")], PROGRAM_ID)[0];

const C = "confirmed" as const;
const PACKET_DATA_SIZE = 1232;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isSol = (mint: PublicKey) => mint.equals(SOL_MINT);
const big = (v: { toString(): string }) => BigInt(v.toString());
const num = (v: { toString(): string } | number) => (typeof v === "number" ? v : Number(v.toString()));
const bn = (v: bigint | number) => new BN(v.toString());

/** Creates the default L1 + ER connections (ER gets its websocket endpoint). */
export function createConnections(opts?: { rpc?: string; erRpc?: string; erWs?: string; l1Ws?: string }): {
  l1: Connection;
  er: Connection;
} {
  const l1 = new Connection(opts?.rpc ?? DEFAULT_RPC, { commitment: C, wsEndpoint: opts?.l1Ws });
  const erRpc = opts?.erRpc ?? DEFAULT_ER_RPC;
  const er = new Connection(erRpc, {
    commitment: C,
    wsEndpoint: opts?.erWs ?? (opts?.erRpc ? erRpc.replace(/^http/, "ws") : DEFAULT_ER_WS),
  });
  return { l1, er };
}

/** Random u64 nonce (browser + node). */
export function randomU64(): bigint {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return b.reduce((acc, x, i) => acc | (BigInt(x) << BigInt(8 * i)), BigInt(0));
}

/**
 * sendRawTransaction with retries for transient RPC errors: a load-balanced public RPC node may not have seen
 * a fresh blockhash yet ("Blockhash not found" in preflight) or may rate-limit (429). Resending the same
 * signed bytes is idempotent (same signature).
 */
async function sendRawWithRetry(conn: Connection, raw: Buffer | Uint8Array, skipPreflight: boolean, attempts = 6): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      return await conn.sendRawTransaction(raw, { skipPreflight, preflightCommitment: C, maxRetries: 3 });
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      const transient = /Blockhash not found|429|Too Many Requests|fetch failed|ECONNRESET|timed out/i.test(msg);
      if (!transient || i >= attempts - 1) throw e;
      await sleep(400 * (i + 1));
    }
  }
}

/** Thrown by sendEr / sendL1 when the transaction landed with an error. */
export class TxError extends Error {
  constructor(
    message: string,
    public readonly signature: string,
    public readonly err: unknown,
    public readonly logs: string[] | null,
  ) {
    super(message);
    this.name = "TxError";
  }
}

/**
 * Greedily packs instruction groups into as few legacy transactions as fit (≤ 1232 bytes).
 * `header` instructions start every tx (counted in the size check); `maxGroups` caps groups per tx.
 */
export function packInstructions(
  groups: TransactionInstruction[][],
  feePayer: PublicKey,
  header: TransactionInstruction[] = [],
  maxGroups = Infinity,
): Transaction[] {
  const txs: Transaction[] = [];
  const mk = (ixs: TransactionInstruction[]) => (ixs.length ? new Transaction().add(...ixs) : new Transaction());
  let cur = mk(header);
  let n = 0;
  const fits = (tx: Transaction) => {
    tx.feePayer = feePayer;
    tx.recentBlockhash = PublicKey.default.toBase58();
    try {
      return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).length <= PACKET_DATA_SIZE;
    } catch {
      return false;
    }
  };
  for (const g of groups) {
    if (g.length === 0) continue;
    const trial = mk([...cur.instructions, ...g]);
    if (n < maxGroups && fits(trial)) {
      cur = trial;
      n++;
      continue;
    }
    if (n > 0) txs.push(cur);
    cur = mk([...header, ...g]);
    n = 1;
    if (!fits(cur)) throw new Error("instruction group does not fit in one transaction");
  }
  if (n > 0) txs.push(cur);
  for (const tx of txs) tx.recentBlockhash = undefined;
  return txs;
}

export class LootcadeClient {
  readonly l1: Connection;
  readonly er: Connection;
  readonly wallet: AnchorWallet | null;
  /** L1 program (wallet provider when a wallet is given, read-only otherwise). */
  readonly program: LootcadeProgram;
  /** ER program (fetch / instruction building against the ER connection). */
  readonly erProgram: LootcadeProgram;

  constructor(opts: { l1: Connection; er: Connection; wallet: AnchorWallet | null }) {
    this.l1 = opts.l1;
    this.er = opts.er;
    this.wallet = opts.wallet;
    this.program = opts.wallet
      ? new Program<Lootcade>(IDL, new AnchorProvider(opts.l1, opts.wallet, { commitment: C }))
      : new Program<Lootcade>(IDL, { connection: opts.l1 });
    this.erProgram = opts.wallet
      ? new Program<Lootcade>(IDL, new AnchorProvider(opts.er, opts.wallet, { commitment: C, skipPreflight: true }))
      : new Program<Lootcade>(IDL, { connection: opts.er });
  }

  get programId(): PublicKey {
    return this.program.programId;
  }

  private requireWallet(): AnchorWallet {
    if (!this.wallet) throw new Error("LootcadeClient: a connected wallet is required for this action");
    return this.wallet;
  }

  // ───────────────────────────── decoders ─────────────────────────────

  /* eslint-disable @typescript-eslint/no-explicit-any */
  decodeConfig(address: PublicKey, data: Buffer): ConfigAccount {
    const r: any = this.program.coder.accounts.decode("config", data);
    return {
      address,
      admin: r.admin,
      treasury: r.treasury,
      feeBps: r.feeBps,
      defaultValidator: r.defaultValidator,
      machineCount: big(r.machineCount),
      bump: r.bump,
    };
  }

  decodeMachine(address: PublicKey, data: Buffer): MachineAccount {
    const r: any = this.program.coder.accounts.decode("machine", data);
    const style = Array.from(r.style as number[]);
    return {
      address,
      creator: r.creator,
      id: big(r.id),
      kind: r.kind,
      oddsMode: r.oddsMode,
      gripBps: r.gripBps,
      paymentMint: r.paymentMint,
      price: big(r.price),
      feeBps: r.feeBps,
      status: r.status,
      createdAt: num(r.createdAt),
      liveAt: num(r.liveAt),
      endsAt: num(r.endsAt),
      validator: r.validator,
      name: r.name,
      uri: r.uri,
      style,
      styleDecoded: decodeStyle(style),
      prizes: (r.prizes as any[]).map(
        (p): Prize => ({
          kind: p.kind,
          mint: p.mint,
          amount: big(p.amount),
          totalQty: p.totalQty,
          fundedQty: p.fundedQty,
          rarity: p.rarity,
          oddsBps: p.oddsBps,
          value: big(p.value),
        }),
      ),
      revenueSettled: big(r.revenueSettled),
      revenueWithdrawn: big(r.revenueWithdrawn),
      pullsSettled: big(r.pullsSettled),
      sessionsOpen: r.sessionsOpen,
      bump: r.bump,
      vaultBump: r.vaultBump,
    };
  }

  decodeMachineState(address: PublicKey, data: Buffer, delegated: boolean): MachineStateAccount {
    const r: any = this.program.coder.accounts.decode("machineState", data);
    return {
      address,
      machine: r.machine,
      remaining: Array.from(r.remaining as number[]),
      totalPulls: big(r.totalPulls),
      totalWins: big(r.totalWins),
      recent: (r.recent as any[]).map((x) => ({ player: x.player, prize: x.prize, ts: num(x.ts) })),
      recentHead: r.recentHead,
      soldOut: r.soldOut,
      bump: r.bump,
      delegated,
    };
  }

  decodeSession(address: PublicKey, data: Buffer, delegated: boolean): SessionAccount {
    const r: any = this.program.coder.accounts.decode("session", data);
    return {
      address,
      machine: r.machine,
      player: r.player,
      pullAuthority: r.pullAuthority,
      nonce: big(r.nonce),
      price: big(r.price),
      credits: r.credits,
      used: r.used,
      pending: r.pending,
      requestId: big(r.requestId),
      results: Array.from(r.results as number[]),
      claimedMask: r.claimedMask >>> 0,
      createdAt: num(r.createdAt),
      expiresAt: num(r.expiresAt),
      bump: r.bump,
      delegated,
    };
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */

  // ───────────────────────────── reads ─────────────────────────────

  async fetchConfig(): Promise<ConfigAccount | null> {
    const addr = configPda(this.programId);
    const info = await this.l1.getAccountInfo(addr, C);
    return info ? this.decodeConfig(addr, info.data) : null;
  }

  async fetchMachine(addr: PublicKey): Promise<MachineAccount | null> {
    const info = await this.l1.getAccountInfo(addr, C);
    return info ? this.decodeMachine(addr, info.data) : null;
  }

  async fetchMachines(addrs: PublicKey[]): Promise<(MachineAccount | null)[]> {
    const infos = await this.getMultiple(this.l1, addrs);
    return infos.map((info, i) => (info ? this.decodeMachine(addrs[i], info.data) : null));
  }

  /** All machines (L1 getProgramAccounts filtered by the Machine discriminator), newest first. */
  async fetchAllMachines(filter?: { creator?: PublicKey; status?: number }): Promise<MachineAccount[]> {
    const filters: GetProgramAccountsFilter[] = [{ memcmp: this.program.coder.accounts.memcmp("machine") }];
    if (filter?.creator) filters.push({ memcmp: { offset: 8, bytes: filter.creator.toBase58() } });
    const res = await this.l1.getProgramAccounts(this.programId, { commitment: C, filters });
    const out: MachineAccount[] = [];
    for (const { pubkey, account } of res) {
      try {
        const m = this.decodeMachine(pubkey, account.data);
        if (filter?.status === undefined || m.status === filter.status) out.push(m);
      } catch {
        /* skip undecodable (older layout) */
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Owner on L1 → delegated flag; delegated → live data from the ER (fallback: last commit on L1). */
  private async fetchLayered<T>(
    addr: PublicKey,
    decode: (addr: PublicKey, data: Buffer, delegated: boolean) => T,
  ): Promise<T | null> {
    const info = await this.l1.getAccountInfo(addr, C);
    if (!info) {
      // Not on L1 (yet / anymore). The ER may still have a copy; we do not trust it alone.
      return null;
    }
    if (info.owner.equals(DELEGATION_PROGRAM_ID)) {
      const erInfo = await this.er.getAccountInfo(addr, C).catch(() => null);
      if (erInfo && erInfo.data.length > 0) {
        try {
          return decode(addr, erInfo.data, true);
        } catch {
          /* fall through to L1 data */
        }
      }
      return decode(addr, info.data, true);
    }
    return decode(addr, info.data, false);
  }

  /** MachineState: live ER values when delegated (status LIVE), L1 otherwise. */
  async fetchMachineState(machine: PublicKey): Promise<MachineStateAccount | null> {
    return this.fetchLayered(statePda(machine, this.programId), (a, d, del) => this.decodeMachineState(a, d, del));
  }

  /**
   * Batched `fetchMachineState` for many machines: one L1 getMultipleAccounts (+ one ER getMultipleAccounts for
   * the delegated ones) instead of one getAccountInfo per machine. Same per-account semantics.
   */
  async fetchMachineStates(machines: PublicKey[]): Promise<(MachineStateAccount | null)[]> {
    if (!machines.length) return [];
    const addrs = machines.map((m) => statePda(m, this.programId));
    const l1Infos = await this.getMultiple(this.l1, addrs);
    const delegatedIdx = l1Infos.flatMap((info, i) => (info?.owner.equals(DELEGATION_PROGRAM_ID) ? [i] : []));
    const erInfos = delegatedIdx.length
      ? await this.getMultiple(this.er, delegatedIdx.map((i) => addrs[i])).catch(() => delegatedIdx.map(() => null))
      : [];
    const erByIdx = new Map(delegatedIdx.map((i, j) => [i, erInfos[j]]));
    return l1Infos.map((info, i) => {
      if (!info) return null;
      const delegated = info.owner.equals(DELEGATION_PROGRAM_ID);
      try {
        const er = erByIdx.get(i);
        if (delegated && er && er.data.length > 0) {
          try {
            return this.decodeMachineState(addrs[i], er.data, true);
          } catch {
            /* fall through to L1 data */
          }
        }
        return this.decodeMachineState(addrs[i], info.data, delegated);
      } catch {
        return null;
      }
    });
  }

  /** ER-only read (fast path for polling; assumes the account is delegated). */
  async fetchMachineStateEr(machine: PublicKey): Promise<MachineStateAccount | null> {
    const addr = statePda(machine, this.programId);
    const info = await this.er.getAccountInfo(addr, C);
    return info && info.data.length ? this.decodeMachineState(addr, info.data, true) : null;
  }

  async fetchSession(addr: PublicKey): Promise<SessionAccount | null> {
    return this.fetchLayered(addr, (a, d, del) => this.decodeSession(a, d, del));
  }

  /** ER-only read (fast path while the session is delegated). */
  async fetchSessionEr(addr: PublicKey): Promise<SessionAccount | null> {
    const info = await this.er.getAccountInfo(addr, C);
    return info && info.data.length ? this.decodeSession(addr, info.data, true) : null;
  }

  /**
   * All sessions of a player still open on L1 (closed sessions no longer exist):
   *  - program-owned (undelegated, ready to claim) via gPA memcmp(player);
   *  - delegated ones via gPA on the delegation program (same layout; best effort, some RPCs refuse it)
   *    plus sessions whose burner is stored in this browser; refreshed from the ER.
   */
  async fetchPlayerSessions(player: PublicKey): Promise<SessionAccount[]> {
    const disc: GetProgramAccountsFilter = { memcmp: this.program.coder.accounts.memcmp("session") };
    const byPlayer: GetProgramAccountsFilter = { memcmp: { offset: 8 + 32, bytes: player.toBase58() } };
    const size = this.program.account.session.size;
    const [own, dlp] = await Promise.all([
      this.l1.getProgramAccounts(this.programId, { commitment: C, filters: [disc, byPlayer] }),
      this.l1
        .getProgramAccounts(DELEGATION_PROGRAM_ID, { commitment: C, filters: [{ dataSize: size }, disc, byPlayer] })
        .catch(() => [] as { pubkey: PublicKey; account: AccountInfo<Buffer> }[]),
    ]);
    const out = new Map<string, SessionAccount>();
    for (const { pubkey, account } of own) {
      try {
        out.set(pubkey.toBase58(), this.decodeSession(pubkey, account.data, false));
      } catch {
        /* skip */
      }
    }
    const delegated = new Map<string, Buffer>();
    for (const { pubkey, account } of dlp) delegated.set(pubkey.toBase58(), account.data);
    // Sessions known to this browser (burner stored) that gPA did not return.
    const local = listBurnerSessions().filter((s) => !out.has(s) && !delegated.has(s));
    if (local.length) {
      const keys = local.map((s) => new PublicKey(s));
      const infos = await this.getMultiple(this.l1, keys);
      infos.forEach((info, i) => {
        if (!info) return;
        try {
          if (info.owner.equals(DELEGATION_PROGRAM_ID)) delegated.set(local[i], info.data);
          else if (info.owner.equals(this.programId)) {
            const s = this.decodeSession(keys[i], info.data, false);
            if (s.player.equals(player)) out.set(local[i], s);
          }
        } catch {
          /* skip */
        }
      });
    }
    if (delegated.size) {
      const keys = [...delegated.keys()].map((s) => new PublicKey(s));
      const erInfos = await this.getMultiple(this.er, keys).catch(() => keys.map(() => null));
      keys.forEach((k, i) => {
        const data = erInfos[i]?.data?.length ? erInfos[i]!.data : delegated.get(k.toBase58())!;
        try {
          const s = this.decodeSession(k, data, true);
          if (s.player.equals(player)) out.set(k.toBase58(), s);
        } catch {
          /* skip */
        }
      });
    }
    return [...out.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  /** ER websocket subscription to a session. Returns the unsubscribe function. */
  onSessionChange(addr: PublicKey, cb: (s: SessionAccount) => void): () => void {
    const id = this.er.onAccountChange(
      addr,
      (info) => {
        try {
          if (info.data.length) cb(this.decodeSession(addr, info.data, true));
        } catch {
          /* ignore undecodable */
        }
      },
      { commitment: C },
    );
    return () => void this.er.removeAccountChangeListener(id).catch(() => undefined);
  }

  /** ER websocket subscription to a machine's live MachineState. Returns the unsubscribe function. */
  onMachineStateChange(machine: PublicKey, cb: (s: MachineStateAccount) => void): () => void {
    const addr = statePda(machine, this.programId);
    const id = this.er.onAccountChange(
      addr,
      (info) => {
        try {
          if (info.data.length) cb(this.decodeMachineState(addr, info.data, true));
        } catch {
          /* ignore */
        }
      },
      { commitment: C },
    );
    return () => void this.er.removeAccountChangeListener(id).catch(() => undefined);
  }

  private async getMultiple(conn: Connection, keys: PublicKey[]): Promise<(AccountInfo<Buffer> | null)[]> {
    const out: (AccountInfo<Buffer> | null)[] = [];
    for (let i = 0; i < keys.length; i += 100) {
      out.push(...(await conn.getMultipleAccountsInfo(keys.slice(i, i + 100), C)));
    }
    return out;
  }

  // ───────────────────────────── creator ─────────────────────────────

  /** Token-side optional accounts for a mint owned by `owner` (null set for SOL). */
  private tokenAccounts(mint: PublicKey) {
    return isSol(mint) ? { tokenProgram: null } : { tokenProgram: TOKEN_PROGRAM_ID };
  }

  async buildCreateMachineTxs(
    args: CreateMachineInput,
    prizes: PrizeInput[],
  ): Promise<{ machine: PublicKey; id: bigint; txs: Transaction[] }> {
    const creator = this.requireWallet().publicKey;
    const id = args.id ?? randomU64();
    const machine = machinePda(creator, id, this.programId);
    const vault = vaultPda(machine, this.programId);
    const paymentMint = args.paymentMint ?? SOL_MINT;
    const style = Array.isArray(args.style) ? args.style : encodeStyle(args.style);
    if (style.length !== 64) throw new Error("style must be 64 bytes");

    // tx1: create_machine (+ vault payment ATA)
    const createIx = await this.program.methods
      .createMachine({
        id: bn(id),
        kind: args.kind,
        oddsMode: args.oddsMode,
        gripBps: args.gripBps ?? 10_000,
        paymentMint,
        price: bn(args.price),
        endsAt: bn(args.endsAt ?? 0),
        name: args.name,
        uri: args.uri ?? "",
        style,
      })
      .accountsPartial({ creator, config: configPda(this.programId), machine, vault, paymentMint: isSol(paymentMint) ? null : paymentMint })
      .instruction();
    const tx1 = new Transaction().add(createIx);
    if (!isSol(paymentMint)) {
      tx1.add(createAssociatedTokenAccountIdempotentInstruction(creator, vaultAta(machine, paymentMint, this.programId), vault, paymentMint));
    }

    // tx2..: per prize [vault ATA] + add_prize + fund_prize(i, qty)
    const groups: TransactionInstruction[][] = [];
    for (let i = 0; i < prizes.length; i++) {
      const p = prizes[i];
      const mint = p.kind === PRIZE_KIND.SOL ? SOL_MINT : p.mint;
      if (!mint) throw new Error(`prize ${i}: mint is required for TOKEN prizes`);
      const g: TransactionInstruction[] = [];
      if (!isSol(mint)) {
        g.push(createAssociatedTokenAccountIdempotentInstruction(creator, vaultAta(machine, mint, this.programId), vault, mint));
      }
      g.push(
        await this.program.methods
          .addPrize({
            kind: p.kind,
            mint,
            amount: bn(p.amount),
            qty: p.qty,
            rarity: p.rarity ?? 0,
            oddsBps: p.oddsBps ?? 0,
            value: bn(p.value ?? BigInt(0)),
          })
          .accountsPartial({ creator, machine })
          .instruction(),
      );
      g.push(await this.fundPrizeIx(creator, machine, i, mint, p.qty));
      groups.push(g);
    }

    // last: go_live + delegate_machine_state
    const last = [
      await this.program.methods
        .goLive()
        .accountsPartial({ creator, machine, machineState: statePda(machine, this.programId) })
        .instruction(),
      await this.program.methods
        .delegateMachineState()
        .accountsPartial({ payer: creator, machine, machineState: statePda(machine, this.programId) })
        .instruction(),
    ];

    const middle = packInstructions(groups, creator);
    const txs = [tx1, ...middle, new Transaction().add(...last)];
    for (const tx of txs) tx.feePayer = creator;
    return { machine, id, txs };
  }

  private async fundPrizeIx(creator: PublicKey, machine: PublicKey, index: number, mint: PublicKey, qty: number) {
    const sol = isSol(mint);
    return this.program.methods
      .fundPrize(index, qty)
      .accountsPartial({
        creator,
        machine,
        vault: vaultPda(machine, this.programId),
        mint: sol ? null : mint,
        creatorTokenAccount: sol ? null : ata(creator, mint),
        vaultTokenAccount: sol ? null : vaultAta(machine, mint, this.programId),
        ...this.tokenAccounts(mint),
      })
      .instruction();
  }

  /**
   * Cancel a DRAFT machine: unfund_prize for every funded prize, then close_draft (machine rent + vault → creator).
   * Also the recovery path when buildCreateMachineTxs was interrupted half-way.
   */
  async buildCancelDraftTxs(machine: PublicKey): Promise<Transaction[]> {
    const creator = this.requireWallet().publicKey;
    const m = await this.fetchMachine(machine);
    if (!m) throw new Error("machine not found");
    if (m.status !== STATUS.DRAFT) throw new Error("machine is not a draft");
    const groups: TransactionInstruction[][] = [];
    for (let i = 0; i < m.prizes.length; i++) {
      const p = m.prizes[i];
      if (!p.fundedQty) continue;
      const sol = isSol(p.mint);
      groups.push([
        await this.program.methods
          .unfundPrize(i, p.fundedQty)
          .accountsPartial({
            creator,
            machine,
            vault: vaultPda(machine, this.programId),
            mint: sol ? null : p.mint,
            creatorTokenAccount: sol ? null : ata(creator, p.mint),
            vaultTokenAccount: sol ? null : vaultAta(machine, p.mint, this.programId),
            tokenProgram: sol ? null : TOKEN_PROGRAM_ID,
          })
          .instruction(),
      ]);
    }
    groups.push([
      await this.program.methods
        .closeDraft()
        .accountsPartial({ creator, machine, vault: vaultPda(machine, this.programId) })
        .instruction(),
    ]);
    const txs = packInstructions(groups, creator);
    for (const tx of txs) tx.feePayer = creator;
    return txs;
  }

  /**
   * Resume a DRAFT machine whose setup was interrupted: fund_prize for every prize not fully funded yet,
   * then go_live + delegate_machine_state. Only the prizes already added on-chain are used (the program
   * requires ≥ 1 prize and, for FIXED, Σ odds > 0; go_live also rejects a machine past its end date).
   */
  async buildResumeDraftTxs(machine: PublicKey): Promise<Transaction[]> {
    const creator = this.requireWallet().publicKey;
    const m = await this.fetchMachine(machine);
    if (!m) throw new Error("machine not found");
    if (m.status !== STATUS.DRAFT) throw new Error("machine is not a draft");
    if (m.prizes.length === 0) throw new Error("this draft has no prizes: cancel it and create a new machine");
    if (m.endsAt > 0 && m.endsAt <= Date.now() / 1000) throw new Error("the end date of this draft has passed: cancel it instead");
    const vault = vaultPda(machine, this.programId);
    const groups: TransactionInstruction[][] = [];
    for (let i = 0; i < m.prizes.length; i++) {
      const p = m.prizes[i];
      const qty = p.totalQty - p.fundedQty;
      if (qty <= 0) continue;
      const g: TransactionInstruction[] = [];
      if (!isSol(p.mint)) {
        g.push(createAssociatedTokenAccountIdempotentInstruction(creator, vaultAta(machine, p.mint, this.programId), vault, p.mint));
      }
      g.push(await this.fundPrizeIx(creator, machine, i, p.mint, qty));
      groups.push(g);
    }
    const machineState = statePda(machine, this.programId);
    const last = new Transaction().add(
      await this.program.methods.goLive().accountsPartial({ creator, machine, machineState }).instruction(),
      await this.program.methods.delegateMachineState().accountsPartial({ payer: creator, machine, machineState }).instruction(),
    );
    const txs = [...packInstructions(groups, creator), last];
    for (const tx of txs) tx.feePayer = creator;
    return txs;
  }

  /** Withdraw settled revenue: fee → treasury, rest → creator. */
  async buildWithdrawRevenueTx(machine: PublicKey): Promise<Transaction> {
    const creator = this.requireWallet().publicKey;
    const [m, cfg] = await Promise.all([this.fetchMachine(machine), this.fetchConfig()]);
    if (!m) throw new Error("machine not found");
    if (!cfg) throw new Error("config not found");
    const mint = m.paymentMint;
    const sol = isSol(mint);
    const ix = await this.program.methods
      .withdrawRevenue()
      .accountsPartial({
        creator,
        config: configPda(this.programId),
        machine,
        vault: vaultPda(machine, this.programId),
        treasury: cfg.treasury,
        paymentMint: sol ? null : mint,
        vaultTokenAccount: sol ? null : vaultAta(machine, mint, this.programId),
        creatorTokenAccount: sol ? null : ata(creator, mint),
        treasuryTokenAccount: sol ? null : ata(cfg.treasury, mint),
        tokenProgram: sol ? null : TOKEN_PROGRAM_ID,
        associatedTokenProgram: sol ? null : ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .instruction();
    const tx = new Transaction().add(ix);
    tx.feePayer = creator;
    return tx;
  }

  /**
   * withdraw_leftover(i) for every prize with remaining > 0. The MachineState must be undelegated
   * (call endMachine + waitForUndelegation first). Returns [] when nothing is left.
   */
  async buildWithdrawLeftoverTxs(machine: PublicKey): Promise<Transaction[]> {
    const creator = this.requireWallet().publicKey;
    const [m, st] = await Promise.all([this.fetchMachine(machine), this.fetchMachineState(machine)]);
    if (!m) throw new Error("machine not found");
    if (!st) throw new Error("machine state not found (machine never went live)");
    if (st.delegated) throw new Error("machine state is still delegated: call endMachine and wait for undelegation");
    const groups: TransactionInstruction[][] = [];
    const anyLeft = m.prizes.some((_, i) => st.remaining[i] > 0);
    for (let i = 0; i < m.prizes.length; i++) {
      // Nothing left anywhere: one zero-amount withdraw_leftover(0) still flips status → ENDED.
      if (!st.remaining[i] && (anyLeft || i > 0 || m.status === STATUS.ENDED)) continue;
      const mint = m.prizes[i].mint;
      const sol = isSol(mint);
      groups.push([
        await this.program.methods
          .withdrawLeftover(i)
          .accountsPartial({
            creator,
            machine,
            machineState: st.address,
            vault: vaultPda(machine, this.programId),
            mint: sol ? null : mint,
            vaultTokenAccount: sol ? null : vaultAta(machine, mint, this.programId),
            creatorTokenAccount: sol ? null : ata(creator, mint),
            tokenProgram: sol ? null : TOKEN_PROGRAM_ID,
            associatedTokenProgram: sol ? null : ASSOCIATED_TOKEN_PROGRAM_ID,
          })
          .instruction(),
      ]);
    }
    const txs = packInstructions(groups, creator);
    for (const tx of txs) tx.feePayer = creator;
    return txs;
  }

  /** ER: commit_and_undelegate the MachineState (sold out or past ends_at). Any funded keypair may sign. */
  async endMachine(machine: PublicKey, signer: Keypair): Promise<string> {
    const ix = await this.erProgram.methods
      .endMachine()
      .accountsPartial({ signer: signer.publicKey, machine, machineState: statePda(machine, this.programId) })
      .instruction();
    return this.sendEr(new Transaction().add(ix), [signer]);
  }

  // ───────────────────────────── player ─────────────────────────────

  /**
   * buy(credits) + delegate_session + 0.002 SOL dust to a fresh burner, in one tx (1 popup).
   * The burner is stored in localStorage (`lootcade:burner:<session>`) when running in a browser.
   */
  async buildBuyTx(
    machine: PublicKey,
    credits: number,
    opts?: { burner?: Keypair; nonce?: bigint; machineAccount?: MachineAccount },
  ): Promise<{ tx: Transaction; session: PublicKey; burner: Keypair; nonce: bigint }> {
    const player = this.requireWallet().publicKey;
    if (!Number.isInteger(credits) || credits < 1 || credits > MAX_CREDITS) throw new Error(`credits must be 1..${MAX_CREDITS}`);
    const m = opts?.machineAccount ?? (await this.fetchMachine(machine));
    if (!m) throw new Error("machine not found");
    if (m.status !== STATUS.LIVE) throw new Error("machine is not live");
    const burner = opts?.burner ?? Keypair.generate();
    const nonce = opts?.nonce ?? randomU64();
    const session = sessionPda(machine, player, nonce, this.programId);
    const mint = m.paymentMint;
    const sol = isSol(mint);
    const buyIx = await this.program.methods
      .buy(bn(nonce), credits, burner.publicKey)
      .accountsPartial({
        player,
        machine,
        vault: vaultPda(machine, this.programId),
        session,
        paymentMint: sol ? null : mint,
        playerTokenAccount: sol ? null : ata(player, mint),
        vaultTokenAccount: sol ? null : vaultAta(machine, mint, this.programId),
        tokenProgram: sol ? null : TOKEN_PROGRAM_ID,
      })
      .instruction();
    const delIx = await this.program.methods
      .delegateSession(bn(nonce))
      .accountsPartial({ payer: player, machine, session })
      .instruction();
    const dust = SystemProgram.transfer({ fromPubkey: player, toPubkey: burner.publicKey, lamports: BURNER_DUST_LAMPORTS });
    const tx = new Transaction().add(buyIx, delIx, dust);
    tx.feePayer = player;
    saveBurner(session, burner);
    return { tx, session, burner, nonce };
  }

  /**
   * Waits until `account` is delegated: owner on L1 = delegation program AND the ER serves it.
   * (~1–2 s after the delegating tx confirms.)
   */
  async waitForDelegation(account: PublicKey, timeoutMs = 30_000): Promise<void> {
    const t0 = Date.now();
    let l1Ok = false;
    let delay = 300;
    while (Date.now() - t0 < timeoutMs) {
      if (!l1Ok) {
        const info = await this.l1.getAccountInfo(account, C).catch(() => null);
        l1Ok = !!info && info.owner.equals(DELEGATION_PROGRAM_ID);
      }
      if (l1Ok) {
        const erInfo = await this.er.getAccountInfo(account, C).catch(() => null);
        if (erInfo && erInfo.data.length > 0 && erInfo.owner.equals(this.programId)) return;
        delay = 250;
      } else {
        delay = Math.min(delay * 1.5, 1500); // back off on L1 (public RPC rate limits)
      }
      await sleep(delay);
    }
    throw new Error(`timeout waiting for delegation of ${account.toBase58()}`);
  }

  /** Waits until `account` is owned by the program on L1 again (or closed). Websocket + polling. */
  async waitForUndelegation(account: PublicKey, timeoutMs = 60_000): Promise<void> {
    const t0 = Date.now();
    let done = false;
    let subId: number | null = null;
    try {
      subId = this.l1.onAccountChange(
        account,
        (info) => {
          if (info.owner.equals(this.programId)) done = true;
        },
        { commitment: C },
      );
    } catch {
      subId = null;
    }
    try {
      let delay = 700;
      while (Date.now() - t0 < timeoutMs) {
        if (done) return;
        const info = await this.l1.getAccountInfo(account, C).catch(() => undefined);
        if (info === null) return; // closed
        if (info && info.owner.equals(this.programId)) return;
        await sleep(delay);
        delay = Math.min(delay * 1.3, 2000);
      }
      throw new Error(`timeout waiting for undelegation of ${account.toBase58()}`);
    } finally {
      if (subId !== null) void this.l1.removeAccountChangeListener(subId).catch(() => undefined);
    }
  }

  /** Builds the ER `pull` instruction. `session` may be an address (fetched from the ER) or a decoded account. */
  async buildPullIx(
    session: PublicKey | SessionAccount,
    signer: PublicKey,
    count: number,
    clientSeed?: Uint8Array,
  ): Promise<TransactionInstruction> {
    const s = session instanceof PublicKey ? await this.fetchSessionEr(session) : session;
    if (!s) throw new Error("session not found on the ER (not delegated yet?)");
    const seed = clientSeed ?? globalThis.crypto.getRandomValues(new Uint8Array(32));
    if (seed.length !== 32) throw new Error("clientSeed must be 32 bytes");
    return this.erProgram.methods
      .pull(count, Array.from(seed))
      .accountsPartial({
        signer,
        machine: s.machine,
        machineState: statePda(s.machine, this.programId),
        session: s.address,
        oracleQueue: EPHEMERAL_QUEUE,
        programIdentity: PROGRAM_IDENTITY,
        slotHashes: SYSVAR_SLOT_HASHES_PUBKEY,
        vrfProgram: VRF_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /** ER: request `count` pulls (VRF). Signed and paid by the burner. Use waitForResolve for the outcome. */
  async pull(session: PublicKey | SessionAccount, burner: Keypair, count: number, clientSeed?: Uint8Array): Promise<string> {
    const ix = await this.buildPullIx(session, burner.publicKey, count, clientSeed);
    return this.sendEr(new Transaction().add(ix), [burner]);
  }

  /**
   * Resolves once the session's request_id > prevRequestId and pending == 0 (VRF callback landed).
   * ER websocket subscription + 400 ms polling fallback.
   */
  waitForResolve(session: PublicKey, prevRequestId: bigint, timeoutMs = 60_000): Promise<SessionAccount> {
    return new Promise<SessionAccount>((resolve, reject) => {
      let finished = false;
      const ok = (s: SessionAccount | null) => {
        if (finished || !s) return;
        if (s.requestId > prevRequestId && s.pending === 0) {
          finished = true;
          cleanup();
          resolve(s);
        }
      };
      let unsub: (() => void) | null = null;
      try {
        unsub = this.onSessionChange(session, ok);
      } catch {
        unsub = null;
      }
      const poll = setInterval(() => {
        this.fetchSessionEr(session).then(ok, () => undefined);
      }, 400);
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(new Error(`timeout waiting for VRF resolve of ${session.toBase58()}`));
      }, timeoutMs);
      const cleanup = () => {
        clearInterval(poll);
        clearTimeout(timer);
        unsub?.();
      };
      this.fetchSessionEr(session).then(ok, () => undefined);
    });
  }

  /**
   * VRF deliveries (`resolve` callbacks) that landed successfully on the ER for a session, oldest first.
   * For "provably fair" display: feed `randomness` + the pre-request MachineState into resolveOutcomes.
   * Duplicate / stale deliveries also succeed (they are no-ops); the first one per requestId is the one applied.
   */
  async fetchResolveDeliveries(
    session: PublicKey,
    limit = 25,
  ): Promise<{ signature: string; slot: number; requestId: bigint; randomness: Uint8Array }[]> {
    const sigs = await this.er.getSignaturesForAddress(session, { limit }, C);
    const out: { signature: string; slot: number; requestId: bigint; randomness: Uint8Array }[] = [];
    for (const si of sigs) {
      if (si.err) continue;
      const tx = await this.er
        .getTransaction(si.signature, { commitment: C, maxSupportedTransactionVersion: 0 })
        .catch(() => null);
      if (!tx || tx.meta?.err) continue;
      const msg = tx.transaction.message;
      const keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses ?? undefined });
      // The oracle's fulfil tx calls the VRF program, which CPIs into `resolve`: check inner ixs too.
      const candidates: { programIdIndex: number; data: Buffer }[] = msg.compiledInstructions.map((ix) => ({
        programIdIndex: ix.programIdIndex,
        data: Buffer.from(ix.data),
      }));
      for (const inner of tx.meta?.innerInstructions ?? []) {
        for (const ix of inner.instructions) candidates.push({ programIdIndex: ix.programIdIndex, data: Buffer.from(anchor.utils.bytes.bs58.decode(ix.data)) });
      }
      const coder = this.program.coder.instruction as unknown as { decode(b: Buffer): { name: string; data: unknown } | null };
      for (const ix of candidates) {
        if (!keys.get(ix.programIdIndex)?.equals(this.programId)) continue;
        let dec: { name: string; data: unknown } | null = null;
        try {
          dec = coder.decode(ix.data);
        } catch {
          dec = null;
        }
        if (dec?.name !== "resolve") continue;
        const d = dec.data as { randomness: number[]; requestId: { toString(): string } };
        out.push({ signature: si.signature, slot: si.slot, requestId: big(d.requestId), randomness: Uint8Array.from(d.randomness) });
      }
    }
    return out.sort((a, b) => a.slot - b.slot);
  }

  /** ER: commit_and_undelegate the session (then waitForUndelegation before claiming). */
  async finish(session: PublicKey, burner: Keypair): Promise<string> {
    const ix = await this.erProgram.methods
      .finish()
      .accountsPartial({ signer: burner.publicKey, session })
      .instruction();
    return this.sendEr(new Transaction().add(ix), [burner]);
  }

  /**
   * ER `finish` signed by the player's wallet instead of the session burner (the program accepts
   * signer ∈ {pull_authority, player}); for when the burner key is not on this device. The tx uses an
   * ER blockhash and the wallet as fee payer (ER txs are gasless); the wallet only signs it, and it is
   * sent to the ER directly. `wallet` defaults to the client's wallet.
   */
  async finishWithWallet(session: PublicKey, wallet: AnchorWallet | null = this.wallet): Promise<string> {
    if (!wallet) throw new Error("Connect a wallet first");
    const ix = await this.erProgram.methods
      .finish()
      .accountsPartial({ signer: wallet.publicKey, session })
      .instruction();
    const tx = new Transaction().add(ix);
    const { blockhash, lastValidBlockHeight } = await this.er.getLatestBlockhash(C);
    tx.recentBlockhash = blockhash;
    tx.feePayer = wallet.publicKey;
    const signed = await wallet.signTransaction(tx);
    const sig = await sendRawWithRetry(this.er, signed.serialize(), true);
    await this.confirm(this.er, sig, { blockhash, lastValidBlockHeight }, 100);
    return sig;
  }

  /**
   * claim_prize(i) for each distinct unclaimed won index, then close_session (refund + settle).
   * The session must be undelegated. `signer` defaults to the wallet (anyone may crank after expiry).
   */
  async buildClaimTxs(session: PublicKey, opts?: { signer?: PublicKey; skipClose?: boolean }): Promise<Transaction[]> {
    const signer = opts?.signer ?? this.requireWallet().publicKey;
    const s = await this.fetchSession(session);
    if (!s) throw new Error("session not found (already closed?)");
    if (s.delegated) throw new Error("session is still delegated: call finish and waitForUndelegation first");
    const m = await this.fetchMachine(s.machine);
    if (!m) throw new Error("machine not found");
    const vault = vaultPda(s.machine, this.programId);
    const groups: TransactionInstruction[][] = [];
    for (const index of unclaimedPrizeIndices(s)) {
      const mint = m.prizes[index].mint;
      const sol = isSol(mint);
      groups.push([
        await this.program.methods
          .claimPrize(index)
          .accountsPartial({
            signer,
            player: s.player,
            machine: s.machine,
            session,
            vault,
            mint: sol ? null : mint,
            vaultTokenAccount: sol ? null : vaultAta(s.machine, mint, this.programId),
            playerTokenAccount: sol ? null : ata(s.player, mint),
            tokenProgram: sol ? null : TOKEN_PROGRAM_ID,
            associatedTokenProgram: sol ? null : ASSOCIATED_TOKEN_PROGRAM_ID,
          })
          .instruction(),
      ]);
    }
    if (!opts?.skipClose) {
      const mint = m.paymentMint;
      const sol = isSol(mint);
      groups.push([
        await this.program.methods
          .closeSession()
          .accountsPartial({
            signer,
            player: s.player,
            machine: s.machine,
            session,
            vault,
            paymentMint: sol ? null : mint,
            vaultTokenAccount: sol ? null : vaultAta(s.machine, mint, this.programId),
            playerTokenAccount: sol ? null : ata(s.player, mint),
            tokenProgram: sol ? null : TOKEN_PROGRAM_ID,
            associatedTokenProgram: sol ? null : ASSOCIATED_TOKEN_PROGRAM_ID,
          })
          .instruction(),
      ]);
    }
    // Every tx gets its own CU limit sized to what it carries (a claim costs ~41k CU for SOL and
    // up to ~75k for a token prize that creates the player's ATA; close_session is similar), and
    // at most CLAIMS_PER_TX claims so the limit stays well under the 1.4M cap. The placeholder
    // limit has the same size as the final one, so packing stays exact.
    const CLAIMS_PER_TX = 12;
    const cuIx = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });
    const txs = packInstructions(groups, signer, [cuIx(1_400_000)], CLAIMS_PER_TX);
    for (const tx of txs) {
      const ixs = tx.instructions.length - 1;
      tx.instructions[0] = cuIx(Math.min(1_400_000, 50_000 + 90_000 * ixs));
      tx.feePayer = signer;
    }
    return txs;
  }

  /** Devnet faucet: mint test-USDC (6 decimals) to the wallet's ATA. */
  async buildFaucetTx(amount: bigint): Promise<Transaction> {
    const user = this.requireWallet().publicKey;
    const mint = tusdcMintPda(this.programId);
    const ix = await this.program.methods
      .faucet(bn(amount))
      .accountsPartial({
        user,
        faucetMint: mint,
        userTokenAccount: ata(user, mint),
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .instruction();
    const tx = new Transaction().add(ix);
    tx.feePayer = user;
    return tx;
  }

  /** L1: sweep a burner's remaining lamports back to `to` (burner pays the fee). Returns null if empty. */
  async reclaimBurner(burner: Keypair, to: PublicKey): Promise<string | null> {
    const bal = await this.l1.getBalance(burner.publicKey, C);
    const fee = 5000;
    if (bal <= fee) return null;
    const tx = new Transaction().add(
      SystemProgram.transfer({ fromPubkey: burner.publicKey, toPubkey: to, lamports: bal - fee }),
    );
    tx.feePayer = burner.publicKey;
    return this.sendWithKeypairs(this.l1, tx, [burner]);
  }

  // ───────────────────────────── send helpers ─────────────────────────────

  /**
   * L1 send via the wallet (+ optional extra signers). Sets a fresh blockhash / fee payer,
   * sends with preflight, confirms and throws TxError if the tx failed.
   */
  async sendL1(tx: Transaction, signers: Signer[] = []): Promise<string> {
    const wallet = this.requireWallet();
    const { blockhash, lastValidBlockHeight } = await this.l1.getLatestBlockhash(C);
    tx.recentBlockhash = blockhash;
    tx.feePayer = tx.feePayer ?? wallet.publicKey;
    if (signers.length) tx.partialSign(...signers);
    const signed = await wallet.signTransaction(tx);
    const sig = await sendRawWithRetry(this.l1, signed.serialize(), false);
    await this.confirm(this.l1, sig, { blockhash, lastValidBlockHeight });
    return sig;
  }

  /** Signs several L1 txs in ONE wallet popup (signAllTransactions), then sends them in order. */
  async sendL1All(txs: Transaction[], onSent?: (sig: string, i: number) => void): Promise<string[]> {
    const wallet = this.requireWallet();
    const { blockhash, lastValidBlockHeight } = await this.l1.getLatestBlockhash(C);
    for (const tx of txs) {
      tx.recentBlockhash = blockhash;
      tx.feePayer = tx.feePayer ?? wallet.publicKey;
    }
    const signed = await wallet.signAllTransactions(txs);
    const sigs: string[] = [];
    for (let i = 0; i < signed.length; i++) {
      const sig = await sendRawWithRetry(this.l1, signed[i].serialize(), false);
      await this.confirm(this.l1, sig, { blockhash, lastValidBlockHeight });
      sigs.push(sig);
      onSent?.(sig, i);
    }
    return sigs;
  }

  /**
   * ER send: ER blockhash, fee payer = signers[0], sendRawTransaction with skipPreflight (ER preflight
   * does not simulate), then confirm and throw TxError on a failed status.
   */
  async sendEr(tx: Transaction, signers: Signer[]): Promise<string> {
    if (!signers.length) throw new Error("sendEr needs at least one signer (fee payer)");
    return this.sendWithKeypairs(this.er, tx, signers, true);
  }

  private async sendWithKeypairs(conn: Connection, tx: Transaction, signers: Signer[], skipPreflight = false): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash(C);
    tx.recentBlockhash = blockhash;
    tx.feePayer = signers[0].publicKey;
    tx.sign(...signers);
    const sig = await sendRawWithRetry(conn, tx.serialize(), skipPreflight);
    await this.confirm(conn, sig, { blockhash, lastValidBlockHeight }, conn === this.er ? 100 : 500);
    return sig;
  }

  /**
   * Waits for `confirmed` (throws TxError with logs if the tx failed). ER: fast status polling. L1: a
   * signature websocket subscription, with slow status polling as a fallback, to stay clear of the public
   * RPC's HTTP rate limits.
   */
  private async confirm(
    conn: Connection,
    sig: string,
    bh: { blockhash: string; lastValidBlockHeight: number },
    pollMs = 500,
    timeoutMs = 60_000,
  ): Promise<void> {
    const t0 = Date.now();
    const isL1 = conn !== this.er;
    let wsDone: { err: unknown } | null = null;
    let subId: number | null = null;
    if (isL1) {
      try {
        subId = conn.onSignature(sig, (r) => (wsDone = { err: r.err }), C);
        pollMs = Math.max(pollMs, 2_000);
      } catch {
        subId = null;
      }
    }
    const failed = async (err: unknown): Promise<never> => {
      const txInfo = await conn.getTransaction(sig, { commitment: C, maxSupportedTransactionVersion: 1 }).catch(() => null);
      const logs = txInfo?.meta?.logMessages ?? null;
      throw new TxError(`transaction ${sig} failed: ${JSON.stringify(err)}${logs ? "\n" + logs.join("\n") : ""}`, sig, err, logs);
    };
    try {
      let polls = 0;
      let nextPoll = isL1 && subId !== null ? Date.now() + 1_500 : 0;
      while (Date.now() - t0 < timeoutMs) {
        const ws = wsDone as { err: unknown } | null;
        if (ws) {
          if (ws.err) await failed(ws.err);
          return;
        }
        if (Date.now() >= nextPoll) {
          nextPoll = Date.now() + pollMs;
          const st = (await conn.getSignatureStatuses([sig]).catch(() => null))?.value?.[0];
          if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized" || st.err)) {
            if (st.err) await failed(st.err);
            return;
          }
          // Blockhash expiry check (L1 only; cheap enough every few polls).
          if (isL1 && ++polls % 5 === 0) {
            const h = await conn.getBlockHeight(C).catch(() => 0);
            if (h > bh.lastValidBlockHeight) throw new TxError(`transaction ${sig} expired`, sig, "BlockhashExpired", null);
          }
        }
        await sleep(isL1 ? 100 : pollMs);
      }
      throw new TxError(`timeout confirming ${sig}`, sig, "Timeout", null);
    } finally {
      // web3.js drops a signature subscription by itself once it has fired.
      if (subId !== null && !wsDone) void conn.removeSignatureListener(subId).catch(() => undefined);
    }
  }
}

/** Distinct prize indices won in results[0..used] whose claimed bit is not set yet. */
export function unclaimedPrizeIndices(s: Pick<SessionAccount, "results" | "used" | "claimedMask">): number[] {
  const set = new Set<number>();
  for (let k = 0; k < s.used; k++) {
    const code = s.results[k];
    if (code !== LOSE && ((s.claimedMask >>> k) & 1) === 0) set.add(code);
  }
  return [...set].sort((a, b) => a - b);
}

/** Wins as {index, count} (claimed or not) for display. */
export function sessionWins(s: Pick<SessionAccount, "results" | "used">): { index: number; count: number }[] {
  const m = new Map<number, number>();
  for (let k = 0; k < s.used; k++) if (s.results[k] !== LOSE) m.set(s.results[k], (m.get(s.results[k]) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([index, count]) => ({ index, count }));
}

/** Credits still available for pulls. */
export const creditsLeft = (s: Pick<SessionAccount, "credits" | "used" | "pending">) => s.credits - s.used - s.pending;

/** True if the machine is a claw machine (pulls are 1 at a time). */
export const isClaw = (m: Pick<MachineAccount, "kind">) => m.kind === KIND.CLAW;
