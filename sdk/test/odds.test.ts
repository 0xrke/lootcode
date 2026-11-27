import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { LOSE } from "../src/constants";
import { loseChance, machineEV, prizeOdds, pullHash, resolveOutcomes, simulateResolve } from "../src/odds";

const p = (totalQty: number, oddsBps = 0, value: bigint = 0n) => ({ totalQty, oddsBps, value });
const RND = Uint8Array.from({ length: 32 }, (_, i) => i); // 00 01 02 .. 1f
const RND2 = new Uint8Array(32).fill(0xab);

const gacha = { kind: 0, oddsMode: 0, gripBps: 10_000, price: 100n, prizes: [p(1), p(3), p(10)] };
const claw = { kind: 1, oddsMode: 0, gripBps: 3000, price: 100n, prizes: [p(2), p(5)] };
const fixed = { kind: 0, oddsMode: 1, gripBps: 10_000, price: 100n, prizes: [p(1, 500), p(5, 2000), p(0, 1000)] };

describe("pullHash", () => {
  it("is sha256(randomness ‖ [k]) with u64 LE words", () => {
    for (const k of [0, 1, 9, 29]) {
      const ref = createHash("sha256").update(Buffer.concat([Buffer.from(RND), Buffer.from([k])])).digest();
      const { h, a, b } = pullHash(RND, k);
      expect(Buffer.from(h).toString("hex")).toBe(ref.toString("hex"));
      expect(a).toBe(ref.readBigUInt64LE(0));
      expect(b).toBe(ref.readBigUInt64LE(8));
    }
  });
  it("fixed vector k=0", () => {
    const { h, a, b } = pullHash(RND, 0);
    expect(Buffer.from(h).toString("hex")).toBe("1b170dcb8d81735abf2c1e096158e067f3fc8dd8d5821f65cc0caea2c6fc7e68");
    expect(a).toBe(6517695531732244251n);
    expect(b).toBe(7485079754477808831n);
  });
});

describe("resolveOutcomes fixed vectors (§2.14)", () => {
  it("gacha BOX, full box", () => {
    expect(simulateResolve(RND, 10, gacha, null)).toEqual({ results: [2, 1, 2, 2, 2, 2, 2, 2, 1, 2], remaining: [1, 1, 2], soldOut: false });
  });
  it("gacha BOX sells out mid-batch (rest unconsumed)", () => {
    expect(simulateResolve(RND2, 10, gacha, { remaining: [1, 0, 2] })).toEqual({ results: [0, 2, 2], remaining: [0, 0, 0], soldOut: true });
  });
  it("claw BOX with grip 30%", () => {
    expect(simulateResolve(RND, 10, claw, null)).toEqual({
      results: [LOSE, LOSE, 1, 1, LOSE, LOSE, 0, LOSE, 1, 1], remaining: [1, 1], soldOut: false,
    });
  });
  it("FIXED: depleted prize share becomes lose", () => {
    expect(simulateResolve(RND, 10, fixed, { remaining: [1, 5, 0] })).toEqual({
      results: [LOSE, LOSE, 1, 1, LOSE, LOSE, 1, LOSE, LOSE, 1], remaining: [1, 1, 0], soldOut: false,
    });
    expect(resolveOutcomes(RND2, 10, fixed, { remaining: [1, 5, 0] })).toEqual([LOSE, LOSE, LOSE, LOSE, LOSE, 1, LOSE, LOSE, LOSE, LOSE]);
  });
  it("does not mutate the input state", () => {
    const st = { remaining: [1, 3, 10] };
    simulateResolve(RND, 10, gacha, st);
    expect(st.remaining).toEqual([1, 3, 10]);
  });
  it("sold-out machine consumes nothing", () => {
    expect(simulateResolve(RND, 3, gacha, { remaining: [0, 0, 0] })).toEqual({ results: [], remaining: [0, 0, 0], soldOut: true });
  });
  it("box conserves inventory over many random batches", () => {
    for (let s = 0; s < 50; s++) {
      const r = Uint8Array.from({ length: 32 }, (_, i) => (i * 31 + s * 7) & 0xff);
      const sim = simulateResolve(r, 10, gacha, { remaining: [1, 3, 10] });
      const won = sim.results.filter((c) => c !== LOSE).length;
      expect(14 - sim.remaining.reduce((a, b) => a + b, 0)).toBe(won);
      expect(sim.remaining.every((x) => x >= 0)).toBe(true);
    }
  });
  it("rejects bad randomness length", () => {
    expect(() => resolveOutcomes(new Uint8Array(31), 1, gacha, null)).toThrow();
  });
});

describe("prizeOdds / machineEV", () => {
  it("BOX gacha: remaining-weighted", () => {
    const o = prizeOdds(gacha, { remaining: [1, 3, 0] });
    expect(o.map((x) => x.perPull)).toEqual([0.25, 0.75, 0]);
    expect(loseChance(gacha, { remaining: [1, 3, 0] })).toBe(0);
  });
  it("BOX claw: grip × share, ifCaught = share", () => {
    const o = prizeOdds(claw, { remaining: [2, 6] });
    expect(o[0].perPull).toBeCloseTo(0.075);
    expect(o[0].ifCaught).toBeCloseTo(0.25);
    expect(loseChance(claw, { remaining: [2, 6] })).toBeCloseTo(0.7);
  });
  it("FIXED: odds_bps / 10000, depleted = 0", () => {
    const o = prizeOdds(fixed, { remaining: [1, 0, 3] });
    expect(o.map((x) => x.perPull)).toEqual([0.05, 0, 0.1]);
  });
  it("EV and RTP", () => {
    const m = { kind: 0, oddsMode: 1, gripBps: 10_000, price: 1000n, prizes: [p(1, 1000, 5000n), p(1, 2000, 1000n)] };
    const { ev, rtp, winChance } = machineEV(m, null);
    expect(ev).toBeCloseTo(700);
    expect(rtp).toBeCloseTo(0.7);
    expect(winChance).toBeCloseTo(0.3);
  });
  it("draft (no state) uses totalQty", () => {
    expect(prizeOdds(gacha, null).map((x) => x.perPull)).toEqual([1 / 14, 3 / 14, 10 / 14]);
  });
});
