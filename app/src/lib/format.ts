import { PublicKey } from "@solana/web3.js";
import { ER_RPC_URL } from "./env";

export type Layer = "l1" | "er";

export function shortAddr(a: PublicKey | string | null | undefined, n = 4): string {
  if (!a) return "—";
  const s = typeof a === "string" ? a : a.toBase58();
  return s.length <= n * 2 + 1 ? s : `${s.slice(0, n)}…${s.slice(-n)}`;
}

export function toBigInt(v: bigint | number | string | { toString(): string }): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "number") return BigInt(Math.trunc(v));
  return BigInt(v.toString());
}

/** Formats base units as a decimal string, trimming trailing zeros (max `maxFrac` fraction digits). */
export function formatUnits(amount: bigint | number, decimals: number, maxFrac = 4): string {
  const a = toBigInt(amount);
  const neg = a < BigInt(0);
  const abs = neg ? -a : a;
  const base = BigInt(10) ** BigInt(decimals);
  const whole = abs / base;
  let frac = (abs % base).toString().padStart(decimals, "0").slice(0, Math.min(decimals, maxFrac));
  frac = frac.replace(/0+$/, "");
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${w}${frac ? `.${frac}` : ""}`;
}

/** Parses a user-entered decimal string into base units. Returns null when invalid. */
export function parseUnits(input: string, decimals: number): bigint | null {
  const s = input.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(s) || s === "" || s === ".") return null;
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * BigInt(10) ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export function pct(x: number, digits = 2): string {
  if (!Number.isFinite(x)) return "—";
  return `${(x * 100).toFixed(digits)}%`;
}

export function timeAgo(tsSec: number): string {
  const d = Math.max(0, Math.floor(Date.now() / 1000 - tsSec));
  if (d < 60) return `${d}s ago`;
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}

const ER_CLUSTER = `cluster=custom&customUrl=${encodeURIComponent(ER_RPC_URL)}`;

export function explorerTx(sig: string, layer: Layer = "l1"): string {
  return `https://explorer.solana.com/tx/${sig}?${layer === "er" ? ER_CLUSTER : "cluster=devnet"}`;
}

export function explorerAddr(addr: PublicKey | string, layer: Layer = "l1"): string {
  const a = typeof addr === "string" ? addr : addr.toBase58();
  return `https://explorer.solana.com/address/${a}?${layer === "er" ? ER_CLUSTER : "cluster=devnet"}`;
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) {
    const logs = (e as { logs?: string[] }).logs;
    const custom = logs?.find((l) => l.includes("Error Message:"));
    if (custom) return custom.split("Error Message:")[1].trim();
    return e.message;
  }
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

export function is429(e: unknown): boolean {
  const m = errorMessage(e);
  return m.includes("429") || /too many requests/i.test(m) || /rate limit/i.test(m);
}
