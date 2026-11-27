import { PublicKey } from "@solana/web3.js";
import {
  DEFAULT_STYLE,
  KIND,
  MAX_PRIZES,
  ODDS,
  PRIZE_KIND,
  SOL_MINT,
  type CreateMachineInput,
  type MachineStyle,
  type OddsMachine,
  type PrizeInput,
} from "@lootcade/sdk";
import { parseUnits } from "./format";
import { DEFAULT_LOOK_COLOR, deriveStyle, normalizeColors } from "./style/derive";
import { KNOWN_MINTS, TUSDC_MINT, type MintInfo } from "./mints";
import type { WalletAsset } from "./tokens";

export type Currency = "SOL" | "tUSDC" | "custom";

export interface DraftPrize {
  uid: string;
  mint: string;
  assetKind: WalletAsset["kind"];
  amount: string; // UI units per win
  qty: string;
  rarity: 0 | 1 | 2 | 3;
  oddsPct: string; // FIXED only
  value: string; // payment currency UI units per win
}

export interface Draft {
  kind: number;
  /** look v4: the 1–3 picked colours (main first); `style` is always derived from them (withLook). */
  colors: string[];
  /** the on-chain style, derived from `kind` + `colors` (lib/style/derive.ts) */
  style: MachineStyle;
  name: string;
  price: string;
  currency: Currency;
  customMint: string;
  endsAt: string; // datetime-local, "" = none
  oddsMode: number;
  gripPct: string;
  prizes: DraftPrize[];
}

/** look v4: `d` with its style re-derived from its kind + colours (size / version stay the SDK defaults). */
export function withLook(d: Draft): Draft {
  const colors = normalizeColors(d.colors ?? []);
  const { style } = deriveStyle(d.kind === KIND.CLAW ? 1 : 0, colors);
  return { ...d, colors, style: { version: DEFAULT_STYLE.version, size: DEFAULT_STYLE.size, ...style } };
}

export const INITIAL_DRAFT: Draft = withLook({
  kind: KIND.GACHA,
  colors: [DEFAULT_LOOK_COLOR],
  style: { ...DEFAULT_STYLE, palette: [...DEFAULT_STYLE.palette] },
  name: "",
  price: "0.05",
  currency: "SOL",
  customMint: "",
  endsAt: "",
  oddsMode: ODDS.BOX,
  gripPct: "35",
  prizes: [],
});

export function paymentMintOf(d: Draft): PublicKey | null {
  if (d.currency === "SOL") return SOL_MINT;
  if (d.currency === "tUSDC") return TUSDC_MINT;
  try {
    return new PublicKey(d.customMint.trim());
  } catch {
    return null;
  }
}

export interface DraftCheck {
  errors: Partial<Record<"basics" | "odds" | "prizes" | "look", string[]>>;
  ok: boolean;
  input: CreateMachineInput | null;
  prizeInputs: PrizeInput[];
  /** Structural machine for odds/EV previews (works with partially valid drafts). */
  oddsMachine: OddsMachine;
  paymentDecimals: number | null;
  paymentSymbol: string;
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

export function checkDraft(d: Draft, ctx: { assets: WalletAsset[]; infos: Record<string, MintInfo>; now?: number }): DraftCheck {
  const errors: DraftCheck["errors"] = {};
  const push = (k: keyof DraftCheck["errors"], m: string) => (errors[k] ??= []).push(m);

  // basics
  const name = d.name.trim();
  if (bytes(name) < 1) push("basics", "Name is required.");
  if (bytes(name) > 32) push("basics", "Name must be at most 32 bytes.");
  const payMint = paymentMintOf(d);
  if (!payMint) push("basics", "Custom payment mint is not a valid address.");
  const payInfo = payMint ? KNOWN_MINTS[payMint.toBase58()] ?? ctx.infos[payMint.toBase58()] : undefined;
  const paymentDecimals = payInfo ? payInfo.decimals : null;
  if (payMint && paymentDecimals === null) push("basics", "Loading the payment mint…");
  const price = paymentDecimals !== null ? parseUnits(d.price, paymentDecimals) : null;
  if (price === null || price <= BigInt(0)) push("basics", "Price must be a positive number.");
  let endsAt = 0;
  if (d.endsAt) {
    endsAt = Math.floor(new Date(d.endsAt).getTime() / 1000);
    if (!Number.isFinite(endsAt) || endsAt <= (ctx.now ?? Date.now() / 1000) + 60) push("basics", "End date must be in the future.");
  }

  // odds
  const gripPct = Number(d.gripPct);
  const clawBox = d.kind === KIND.CLAW && d.oddsMode === ODDS.BOX;
  const gripBps = clawBox ? Math.round(gripPct * 100) : 10_000;
  if (clawBox && (!Number.isFinite(gripPct) || gripBps < 1 || gripBps > 10_000)) push("odds", "Claw grip must be between 0.01% and 100%.");

  // prizes
  if (d.prizes.length === 0) push("prizes", "Add at least one prize.");
  if (d.prizes.length > MAX_PRIZES) push("prizes", `At most ${MAX_PRIZES} prizes.`);
  const prizeInputs: PrizeInput[] = [];
  const need = new Map<string, bigint>();
  let oddsSum = 0;
  const oddsPrizes: OddsMachine["prizes"] = [];
  d.prizes.forEach((p, i) => {
    const asset = ctx.assets.find((a) => a.mint === p.mint);
    const decimals = p.assetKind === "sol" ? 9 : asset?.decimals ?? ctx.infos[p.mint]?.decimals ?? 0;
    const amount = parseUnits(p.amount, decimals);
    const qty = Number(p.qty);
    const oddsBps = d.oddsMode === ODDS.FIXED ? Math.round(Number(p.oddsPct) * 100) : 0;
    const value = paymentDecimals !== null ? parseUnits(p.value || "0", paymentDecimals) : null;
    const label = `Prize ${i + 1}`;
    if (amount === null || amount <= BigInt(0)) push("prizes", `${label}: amount per win must be positive.`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 65_535) push("prizes", `${label}: quantity must be 1…65535.`);
    if (d.oddsMode === ODDS.FIXED && (!Number.isFinite(oddsBps) || oddsBps < 0 || oddsBps > 10_000)) push("odds", `${label}: odds must be 0…100%.`);
    if (value === null) push("prizes", `${label}: declared value is not a number.`);
    if (amount && qty > 0) need.set(p.mint, (need.get(p.mint) ?? BigInt(0)) + amount * BigInt(qty));
    oddsSum += Number.isFinite(oddsBps) ? oddsBps : 0;
    oddsPrizes.push({ totalQty: Number.isInteger(qty) && qty > 0 ? qty : 0, oddsBps: Number.isFinite(oddsBps) ? oddsBps : 0, value: value ?? BigInt(0) });
    if (amount && amount > BigInt(0) && Number.isInteger(qty) && qty > 0) {
      prizeInputs.push({
        kind: p.assetKind === "sol" ? PRIZE_KIND.SOL : PRIZE_KIND.TOKEN,
        mint: p.assetKind === "sol" ? undefined : new PublicKey(p.mint),
        amount,
        qty,
        rarity: p.rarity,
        oddsBps: d.oddsMode === ODDS.FIXED ? oddsBps : 0,
        value: value ?? BigInt(0),
      });
    }
  });
  for (const [mint, n] of need) {
    const asset = ctx.assets.find((a) => a.mint === mint);
    const have = asset?.amount ?? BigInt(0);
    if (n > have) push("prizes", `Not enough ${asset?.info.symbol ?? mint.slice(0, 4)} in your wallet for the prizes.`);
  }
  if (d.oddsMode === ODDS.FIXED) {
    if (oddsSum > 10_000) push("odds", `Fixed odds add up to ${(oddsSum / 100).toFixed(2)}% (max 100%).`);
    if (oddsSum <= 0 && d.prizes.length) push("odds", "Fixed odds must add up to more than 0%.");
  }

  const ok = Object.keys(errors).length === 0;
  const input: CreateMachineInput | null =
    ok && payMint && price !== null
      ? { kind: d.kind, oddsMode: d.oddsMode, gripBps, paymentMint: payMint, price, endsAt, name, uri: "", style: d.style }
      : null;

  return {
    errors,
    ok,
    input,
    prizeInputs,
    oddsMachine: { kind: d.kind, oddsMode: d.oddsMode, gripBps, price: price ?? BigInt(0), prizes: oddsPrizes },
    paymentDecimals,
    paymentSymbol: payInfo?.symbol ?? (payMint ? payMint.toBase58().slice(0, 4) : "?"),
  };
}
