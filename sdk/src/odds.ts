/**
 * Pure odds / EV math and the client-side mirror of the on-chain `resolve` algorithm (INTERFACE.md §2.14).
 * Browser-safe: sha256 from @noble/hashes (no node:crypto).
 */
import { sha256 } from "@noble/hashes/sha256";
import { KIND, LOSE, ODDS } from "./constants";

/** Minimal structural inputs so the math works with decoded accounts and plain test fixtures. */
export interface OddsPrize {
  totalQty: number;
  oddsBps: number;
  value: bigint | number;
}
export interface OddsMachine {
  kind: number;
  oddsMode: number;
  gripBps: number;
  price: bigint | number;
  prizes: OddsPrize[];
}
export interface OddsState {
  remaining: number[];
}

export interface PrizeOdds {
  index: number;
  /** Probability that ONE pull wins this prize, given the current remaining counts. */
  perPull: number;
  /** CLAW + BOX only: probability of this prize given the grab succeeded. */
  ifCaught?: number;
}

/** remaining[] for the machine's prizes; a missing state (Draft) means "everything still in the box". */
function remainingOf(machine: OddsMachine, state: OddsState | null | undefined): number[] {
  return machine.prizes.map((p, i) => (state ? state.remaining[i] ?? 0 : p.totalQty));
}

export function prizeOdds(machine: OddsMachine, state: OddsState | null | undefined): PrizeOdds[] {
  const rem = remainingOf(machine, state);
  const total = rem.reduce((a, b) => a + b, 0);
  if (machine.oddsMode === ODDS.BOX) {
    const isClaw = machine.kind === KIND.CLAW;
    const grip = isClaw ? machine.gripBps / 10_000 : 1;
    return rem.map((r, index) => {
      const share = total > 0 ? r / total : 0;
      return isClaw ? { index, perPull: share * grip, ifCaught: share } : { index, perPull: share };
    });
  }
  return machine.prizes.map((p, index) => ({
    index,
    perPull: total > 0 && rem[index] > 0 ? p.oddsBps / 10_000 : 0,
  }));
}

/** Probability that a pull loses (or 1 when sold out). */
export function loseChance(machine: OddsMachine, state: OddsState | null | undefined): number {
  const win = prizeOdds(machine, state).reduce((a, o) => a + o.perPull, 0);
  return Math.max(0, 1 - win);
}

/**
 * Expected declared value of one pull (payment-mint base units) and RTP = EV / price.
 * Value-based: uses each prize's creator-declared `value`.
 */
export function machineEV(
  machine: OddsMachine,
  state: OddsState | null | undefined,
): { ev: number; rtp: number; winChance: number } {
  const odds = prizeOdds(machine, state);
  let ev = 0;
  let winChance = 0;
  for (const o of odds) {
    ev += o.perPull * Number(machine.prizes[o.index].value);
    winChance += o.perPull;
  }
  const price = Number(machine.price);
  return { ev, rtp: price > 0 ? ev / price : 0, winChance };
}

function u64le(h: Uint8Array, at: number): bigint {
  let v = BigInt(0);
  for (let i = 7; i >= 0; i--) v = (v << BigInt(8)) | BigInt(h[at + i]);
  return v;
}

/** h_k = sha256(randomness ‖ [k as u8]); a = u64_le(h[0..8]); b = u64_le(h[8..16]). */
export function pullHash(randomness: Uint8Array, k: number): { h: Uint8Array; a: bigint; b: bigint } {
  const buf = new Uint8Array(randomness.length + 1);
  buf.set(randomness, 0);
  buf[randomness.length] = k & 0xff;
  const h = sha256(buf);
  return { h, a: u64le(h, 0), b: u64le(h, 8) };
}

export interface ResolveSimulation {
  /** One code per consumed pull (prize index or LOSE). Shorter than `pending` if the machine sold out mid-batch. */
  results: number[];
  /** remaining[] after the batch. */
  remaining: number[];
  soldOut: boolean;
}

/** Full mirror of the on-chain resolve loop. Does not mutate its inputs. */
export function simulateResolve(
  randomness: Uint8Array | number[],
  pending: number,
  machine: OddsMachine,
  state: OddsState | null | undefined,
): ResolveSimulation {
  const rnd = randomness instanceof Uint8Array ? randomness : Uint8Array.from(randomness);
  if (rnd.length !== 32) throw new Error("randomness must be 32 bytes");
  const n = machine.prizes.length;
  const rem = remainingOf(machine, state);
  const results: number[] = [];
  let soldOut = false;
  for (let k = 0; k < pending; k++) {
    const { a, b } = pullHash(rnd, k);
    let T = 0;
    for (let i = 0; i < n; i++) T += rem[i];
    if (T === 0) {
      soldOut = true;
      break;
    }
    let code = LOSE;
    if (machine.oddsMode === ODDS.BOX) {
      if (machine.kind === KIND.CLAW && a % BigInt(10_000) >= BigInt(machine.gripBps)) {
        code = LOSE;
      } else {
        const x = b % BigInt(T);
        let cum = BigInt(0);
        for (let i = 0; i < n; i++) {
          cum += BigInt(rem[i]);
          if (x < cum) {
            code = i;
            break;
          }
        }
      }
    } else {
      const x = a % BigInt(10_000);
      let cum = BigInt(0);
      for (let i = 0; i < n; i++) {
        cum += BigInt(machine.prizes[i].oddsBps);
        if (x < cum) {
          code = rem[i] > 0 ? i : LOSE;
          break;
        }
      }
    }
    if (code !== LOSE) rem[code] -= 1;
    results.push(code);
  }
  if (rem.reduce((x, y) => x + y, 0) === 0) soldOut = true;
  return { results, remaining: rem, soldOut };
}

/** Mirror of §2.14: the result codes a VRF delivery produces for `pending` pulls. */
export function resolveOutcomes(
  randomness: Uint8Array | number[],
  pending: number,
  machine: OddsMachine,
  state: OddsState | null | undefined,
): number[] {
  return simulateResolve(randomness, pending, machine, state).results;
}
