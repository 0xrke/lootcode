import { PublicKey } from "@solana/web3.js";
import BN from "bn.js";
import { describe, expect, it } from "vitest";
import { PROGRAM_ID } from "../src/constants";
import { configPda, machinePda, sessionPda, statePda, u64Le, vaultAta, vaultPda } from "../src/pda";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";

const creator = new PublicKey("Dkgo49szcDokNqERyzDRGcZXCR3wk6RGBZf98yrjszTk");

describe("pda", () => {
  it("u64Le", () => {
    expect([...u64Le(1n)]).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect([...u64Le(new BN(258))]).toEqual([2, 1, 0, 0, 0, 0, 0, 0]);
    expect([...u64Le("18446744073709551615")]).toEqual(new Array(8).fill(255));
    expect(() => u64Le(-1n)).toThrow();
  });
  it("matches raw findProgramAddressSync seeds", () => {
    const id = 7n;
    const raw = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
    const m = machinePda(creator, id);
    expect(configPda()).toEqual(raw([Buffer.from("config")]));
    expect(m).toEqual(raw([Buffer.from("machine"), creator.toBuffer(), Buffer.from([7, 0, 0, 0, 0, 0, 0, 0])]));
    expect(machinePda(creator, new BN(7))).toEqual(m);
    expect(machinePda(creator, 7)).toEqual(m);
    expect(vaultPda(m)).toEqual(raw([Buffer.from("vault"), m.toBuffer()]));
    expect(statePda(m)).toEqual(raw([Buffer.from("state"), m.toBuffer()]));
    expect(sessionPda(m, creator, 42n)).toEqual(
      raw([Buffer.from("session"), m.toBuffer(), creator.toBuffer(), Buffer.from([42, 0, 0, 0, 0, 0, 0, 0])]),
    );
    const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
    expect(vaultAta(m, mint)).toEqual(getAssociatedTokenAddressSync(mint, vaultPda(m), true));
  });
});
