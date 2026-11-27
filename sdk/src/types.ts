import type { PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import type { MachineStyle } from "./style";

/** Minimal wallet shape (compatible with wallet-adapter's AnchorWallet and Anchor's NodeWallet). */
export interface AnchorWallet {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
}

export interface ConfigAccount {
  address: PublicKey;
  admin: PublicKey;
  treasury: PublicKey;
  feeBps: number;
  defaultValidator: PublicKey;
  machineCount: bigint;
  bump: number;
}

export interface Prize {
  kind: number; // 0 SOL, 1 TOKEN
  mint: PublicKey; // PublicKey.default for SOL
  amount: bigint; // base units paid per win
  totalQty: number;
  fundedQty: number;
  rarity: number;
  oddsBps: number;
  value: bigint; // declared value of one win in payment-mint base units
}

export interface MachineAccount {
  address: PublicKey;
  creator: PublicKey;
  id: bigint;
  kind: number;
  oddsMode: number;
  gripBps: number;
  paymentMint: PublicKey;
  price: bigint;
  feeBps: number;
  status: number;
  createdAt: number; // unix seconds
  liveAt: number;
  endsAt: number; // 0 = none
  validator: PublicKey;
  name: string;
  uri: string;
  style: number[]; // raw 64 bytes
  styleDecoded: MachineStyle;
  prizes: Prize[];
  revenueSettled: bigint;
  revenueWithdrawn: bigint;
  pullsSettled: bigint;
  sessionsOpen: number;
  bump: number;
  vaultBump: number;
}

export interface RecentPull {
  player: PublicKey;
  prize: number; // 255 = lose
  ts: number;
}

export interface MachineStateAccount {
  address: PublicKey;
  machine: PublicKey;
  remaining: number[]; // trimmed to 32 entries (index-aligned with machine.prizes)
  totalPulls: bigint;
  totalWins: bigint;
  recent: RecentPull[]; // raw ring buffer (16)
  recentHead: number;
  soldOut: boolean;
  bump: number;
  /** true while owned by the delegation program on L1 (live values come from the ER) */
  delegated: boolean;
}

export interface SessionAccount {
  address: PublicKey;
  machine: PublicKey;
  player: PublicKey;
  pullAuthority: PublicKey;
  nonce: bigint;
  price: bigint;
  credits: number;
  used: number;
  pending: number;
  requestId: bigint;
  results: number[]; // full 30-byte array; only results[0..used] are meaningful
  claimedMask: number;
  createdAt: number;
  expiresAt: number;
  bump: number;
  delegated: boolean;
}

export interface CreateMachineInput {
  /** Machine id (u64). Default: random. */
  id?: bigint;
  kind: number;
  oddsMode: number;
  gripBps?: number; // CLAW+BOX only; default 10000
  paymentMint?: PublicKey; // default SOL
  price: bigint;
  endsAt?: number; // unix seconds, 0 = none
  name: string;
  uri?: string;
  style: MachineStyle | number[];
}

export interface PrizeInput {
  kind: number; // 0 SOL, 1 TOKEN
  mint?: PublicKey; // required for TOKEN
  amount: bigint; // per win, base units
  qty: number;
  rarity?: number;
  oddsBps?: number;
  value?: bigint;
}
