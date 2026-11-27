import { LOSE, type SessionAccount } from "@lootcade/sdk";

export function creditsLeft(s: SessionAccount): number {
  return Math.max(0, s.credits - s.used - s.pending);
}

/** Result slots that won a prize and have not been paid yet. */
export function unclaimedWins(s: SessionAccount): number[] {
  const out: number[] = [];
  for (let k = 0; k < s.used; k++) {
    if (s.results[k] !== LOSE && ((s.claimedMask >>> k) & 1) === 0) out.push(s.results[k]);
  }
  return out;
}

export function isExpired(s: SessionAccount): boolean {
  return Date.now() / 1000 > Number(s.expiresAt);
}

export type SessionPhase = "playable" | "pending" | "spent" | "settle";

/**
 * playable: delegated with credits left · pending: a VRF request in flight ·
 * spent: delegated, no credits left (finish then claim) · settle: back on L1 (claim + close).
 */
export function sessionPhase(s: SessionAccount): SessionPhase {
  if (!s.delegated) return "settle";
  if (s.pending > 0) return "pending";
  return creditsLeft(s) > 0 ? "playable" : "spent";
}
