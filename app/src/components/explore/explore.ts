import type { PublicKey } from "@solana/web3.js";
import { KIND, LOSE, STATUS, type MachineAccount, type MachineStateAccount } from "@lootcade/sdk";
import type { BadgeColor } from "@/components/ui/primitives";
import { machineStatus } from "@/lib/machineStatus";
import type { MachineWithState } from "@/hooks/useMachines";

/*
 * Pure helpers for the Explore page. Every number here is derived from on-chain Machine / MachineState data.
 */

export const nowSec = () => Date.now() / 1000;

/** Prize stock: remaining / total across all prize tiers (box: capsules left; fixed: prize inventory left). */
export function stock(m: MachineAccount, state: MachineStateAccount | null): { remaining: number; total: number } {
  const total = m.prizes.reduce((a, p) => a + p.totalQty, 0);
  const remaining = state ? state.remaining.slice(0, m.prizes.length).reduce((a, b) => a + b, 0) : total;
  return { remaining, total };
}

export const pulls = (s: MachineStateAccount | null) => (s ? Number(s.totalPulls) : 0);

/** Recent pulls (ring buffer, newest first). */
export function recentPulls(s: MachineStateAccount | null) {
  return (s?.recent ?? []).filter((r) => r.ts > 0).sort((a, b) => b.ts - a.ts);
}

function fmtLeft(sec: number): string {
  const h = Math.floor(sec / 3600);
  if (h >= 1) return `${h}h`;
  return `${Math.max(1, Math.ceil(sec / 60))}m`;
}

export interface TileBadge {
  label: string;
  color: BadgeColor;
}

/**
 * At most one badge per tile (handoff §4 priority): closed state → "N playing" (pulls in the last 60 s) → Hot (≥ 5 pulls in 24 h)
 * → New (live < 48 h) → Ends in Xh (< 24 h) → Almost gone (< 15 % left).
 */
export function tileBadge(m: MachineAccount, state: MachineStateAccount | null, now = nowSec()): TileBadge | null {
  const st = machineStatus(m, state, now);
  if (st.label === "Draft") return { label: "Draft", color: "neutral" };
  if (st.label === "Sold out") return { label: "Sold out", color: "sold" };
  if (st.label === "Ended") return { label: "Ended", color: "sold" };
  const recent = recentPulls(state);
  const players = new Set(recent.filter((r) => now - r.ts <= 60).map((r) => r.player.toBase58())).size;
  if (players > 0) return { label: `${players} playing`, color: "live" };
  if (recent.filter((r) => now - r.ts <= 86_400).length >= 5) return { label: "Hot", color: "hot" };
  if (m.liveAt > 0 && now - m.liveAt < 48 * 3600) return { label: "New", color: "new" };
  if (m.endsAt > 0 && m.endsAt - now < 86_400) return { label: `Ends in ${fmtLeft(m.endsAt - now)}`, color: "amber" };
  const { remaining, total } = stock(m, state);
  if (total > 0 && remaining / total < 0.15) return { label: "Almost gone", color: "amber" };
  return null;
}

/** The hero machine: the playable machine with the most pulls, gacha preferred. */
/** Machine pinned to the home hero (NEXT_PUBLIC_FEATURED_MACHINE, e.g. the pink Bubblegum Cloud) while it is playable. */
const PINNED_FEATURED = process.env.NEXT_PUBLIC_FEATURED_MACHINE?.trim() || null;
export const isPinnedFeatured = (x: MachineWithState) => !!PINNED_FEATURED && x.machine.address.toBase58() === PINNED_FEATURED;

export function pickFeatured(list: MachineWithState[]): MachineWithState | null {
  const playable = list.filter((x) => machineStatus(x.machine, x.state).playable);
  const pinned = PINNED_FEATURED && playable.find((x) => x.machine.address.toBase58() === PINNED_FEATURED);
  if (pinned) return pinned;
  const best = (xs: MachineWithState[]) => xs.reduce<MachineWithState | null>((a, b) => (!a || pulls(b.state) > pulls(a.state) ? b : a), null);
  return best(playable.filter((x) => x.machine.kind === KIND.GACHA)) ?? best(playable);
}

export interface HeroStats {
  live: number;
  pulls: number;
  prizesLocked: number;
}

export function heroStats(list: MachineWithState[]): HeroStats {
  let live = 0;
  let total = 0;
  let locked = 0;
  for (const { machine, state } of list) {
    total += pulls(state);
    if (machineStatus(machine, state).playable) {
      live++;
      locked += stock(machine, state).remaining;
    }
  }
  return { live, pulls: total, prizesLocked: locked };
}

export interface LatestWin {
  machine: MachineAccount;
  player: PublicKey;
  prize: number;
  ts: number;
}

/** The newest winning pull across all listed machines (from each MachineState's recent-pulls ring buffer). */
export function latestWin(list: MachineWithState[]): LatestWin | null {
  let best: LatestWin | null = null;
  for (const { machine, state } of list) {
    for (const r of recentPulls(state)) {
      if (r.prize === LOSE || r.prize >= machine.prizes.length) continue;
      if (!best || r.ts > best.ts) best = { machine, player: r.player, prize: r.prize, ts: r.ts };
      break; // newest win of this machine is enough
    }
  }
  return best;
}

export type TypeFilter = "all" | "gacha" | "claw";
export type StatusFilter = "any" | "live" | "closed";
export type SortKey = "popular" | "new" | "gone";

/** Public listing: not a draft and not from a hidden (test) creator. `me` always sees their own machines. */
export function isListed(m: MachineAccount, hidden: ReadonlySet<string>, me?: string) {
  if (m.status === STATUS.DRAFT) return false;
  const creator = m.creator.toBase58();
  return creator === me || !hidden.has(creator);
}

export function filterSort(list: MachineWithState[], type: TypeFilter, status: StatusFilter, sort: SortKey): MachineWithState[] {
  const rows = list
    .map((x) => ({ x, playable: machineStatus(x.machine, x.state).playable }))
    .filter(({ x, playable }) => {
      if (type === "gacha" && x.machine.kind !== KIND.GACHA) return false;
      if (type === "claw" && x.machine.kind !== KIND.CLAW) return false;
      if (status === "live" && !playable) return false;
      if (status === "closed" && playable) return false;
      return true;
    });
  const frac = (x: MachineWithState) => {
    const s = stock(x.machine, x.state);
    return s.total ? s.remaining / s.total : 1;
  };
  const key = (x: MachineWithState) =>
    sort === "popular" ? -pulls(x.state) : sort === "new" ? -(x.machine.liveAt || x.machine.createdAt) : frac(x);
  // playable machines always come first; sold out / ended sink to the end
  return rows
    .sort((a, b) => Number(b.playable) - Number(a.playable) || key(a.x) - key(b.x) || b.x.machine.createdAt - a.x.machine.createdAt)
    .map((r) => r.x);
}
