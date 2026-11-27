import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import BN from "bn.js";
import { PROGRAM_ID } from "./constants";

export type U64Like = BN | bigint | number | string;

/**
 * u64 little-endian bytes. Written byte by byte (no `Buffer#writeBigUInt64LE`), so it works with any
 * `Buffer` polyfill a bundler injects (e.g. buffer@5 has no BigInt methods).
 */
export function u64Le(v: U64Like): Buffer {
  let n = BigInt(BN.isBN(v) ? (v as BN).toString() : (v as bigint | number | string));
  if (n < BigInt(0) || n > BigInt("0xffffffffffffffff")) throw new Error(`u64 out of range: ${n}`);
  const b = Buffer.alloc(8);
  const mask = BigInt(0xff);
  const eight = BigInt(8);
  for (let i = 0; i < 8; i++) {
    b[i] = Number(n & mask);
    n >>= eight;
  }
  return b;
}

const enc = (s: string) => Buffer.from(s, "utf8");
const find = (seeds: Buffer[], programId = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, programId)[0];

export function configPda(programId = PROGRAM_ID): PublicKey {
  return find([enc("config")], programId);
}
export function machinePda(creator: PublicKey, id: U64Like, programId = PROGRAM_ID): PublicKey {
  return find([enc("machine"), creator.toBuffer(), u64Le(id)], programId);
}
export function vaultPda(machine: PublicKey, programId = PROGRAM_ID): PublicKey {
  return find([enc("vault"), machine.toBuffer()], programId);
}
export function statePda(machine: PublicKey, programId = PROGRAM_ID): PublicKey {
  return find([enc("state"), machine.toBuffer()], programId);
}
export function sessionPda(machine: PublicKey, player: PublicKey, nonce: U64Like, programId = PROGRAM_ID): PublicKey {
  return find([enc("session"), machine.toBuffer(), player.toBuffer(), u64Le(nonce)], programId);
}
export function tusdcMintPda(programId = PROGRAM_ID): PublicKey {
  return find([enc("tusdc")], programId);
}
/** ATA(vault, mint) — the vault PDA is off-curve. */
export function vaultAta(machine: PublicKey, mint: PublicKey, programId = PROGRAM_ID): PublicKey {
  return getAssociatedTokenAddressSync(mint, vaultPda(machine, programId), true);
}
/** ATA(owner, mint), allowing off-curve owners. */
export function ata(owner: PublicKey, mint: PublicKey): PublicKey {
  return getAssociatedTokenAddressSync(mint, owner, true);
}
