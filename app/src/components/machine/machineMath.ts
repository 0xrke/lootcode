import { KIND, ODDS, prizeOdds, type OddsMachine, type OddsState } from "@lootcade/sdk";
import { formatUnits } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";

export interface TierGroup {
  rarity: 0 | 1 | 2 | 3;
  indices: number[];
  left: number;
  total: number;
  /** Probability that one pull wins something from this tier right now. */
  odds: number;
  /** EV contribution of this tier per pull, in payment-mint base units. */
  ev: number;
  /** Distinct declared values (base units) of the prizes in this tier. */
  values: bigint[];
  /** Representative prize (first one still in stock, else the first). */
  lead: PrizeDisplay | undefined;
}

/** Live stock: sum of remaining vs sum of totalQty (a missing state = nothing popped yet). */
export function stockOf(machine: OddsMachine, state: OddsState | null | undefined): { left: number; total: number } {
  let left = 0;
  let total = 0;
  machine.prizes.forEach((p, i) => {
    total += p.totalQty;
    left += state ? state.remaining[i] ?? 0 : p.totalQty;
  });
  return { left, total };
}

/** Prizes grouped by tier, legendary → common (only tiers that exist). */
export function tierGroups(machine: OddsMachine, state: OddsState | null | undefined, prizes: PrizeDisplay[]): TierGroup[] {
  const odds = prizeOdds(machine, state);
  const out: TierGroup[] = [];
  for (const r of [3, 2, 1, 0] as const) {
    const idx = machine.prizes.map((p, i) => ({ p, i })).filter(({ i }) => (prizes[i]?.rarity ?? 0) === r);
    if (!idx.length) continue;
    const g: TierGroup = { rarity: r, indices: [], left: 0, total: 0, odds: 0, ev: 0, values: [], lead: undefined };
    for (const { p, i } of idx) {
      const left = state ? state.remaining[i] ?? 0 : p.totalQty;
      g.indices.push(i);
      g.left += left;
      g.total += p.totalQty;
      g.odds += odds[i]?.perPull ?? 0;
      g.ev += (odds[i]?.perPull ?? 0) * Number(p.value);
      const v = BigInt(p.value.toString());
      if (!g.values.includes(v)) g.values.push(v);
      if (!g.lead && left > 0) g.lead = prizes[i];
    }
    g.lead ??= prizes[idx[0].i];
    out.push(g);
  }
  return out;
}

/** "50 tUSDC" for one prize, "Capsule Critter NFT" / "3 prizes" for a group. */
export function groupLabel(g: TierGroup, prizes: PrizeDisplay[]): string {
  if (g.indices.length === 1) return prizes[g.indices[0]]?.label ?? `Prize #${g.indices[0]}`;
  const ps = g.indices.map((i) => prizes[i]).filter(Boolean);
  const labels = [...new Set(ps.map((p) => p.label))];
  if (labels.length === 1) return labels[0];
  if (ps.every((p) => p.isNft)) return `${ps.length} NFTs`;
  return `${ps.length} prizes`;
}

export function isBox(m: OddsMachine) {
  return m.oddsMode === ODDS.BOX;
}
export function isClaw(m: { kind: number }) {
  return m.kind === KIND.CLAW;
}

/** Unit noun for the stock line: capsules (gacha box) · balls (claw box) · prizes (fixed odds). */
export function stockNoun(m: OddsMachine): string {
  if (!isBox(m)) return "prizes";
  return isClaw(m) ? "balls" : "capsules";
}

/** Base units → "0.91" with up to `frac` decimals. */
export function fmtAmount(base: number | bigint, decimals: number, frac = 4): string {
  const b = typeof base === "bigint" ? base : BigInt(Math.round(Math.max(0, base)));
  return formatUnits(b, decimals, frac);
}

/** Deterministic PRNG for the box-map shuffle (seeded by the machine address). */
export function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
