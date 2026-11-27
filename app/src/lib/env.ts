import { DEFAULT_ER_RPC, DEFAULT_ER_WS, DEFAULT_RPC } from "@lootcade/sdk";

// `process.env.NEXT_PUBLIC_*` literals are inlined by Next.js at build time; the SDK defaults are the fallback.
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || DEFAULT_RPC;
export const ER_RPC_URL = process.env.NEXT_PUBLIC_ER_RPC_URL || DEFAULT_ER_RPC;
export const ER_WS_URL =
  process.env.NEXT_PUBLIC_ER_WS_URL ||
  (process.env.NEXT_PUBLIC_ER_RPC_URL ? process.env.NEXT_PUBLIC_ER_RPC_URL.replace(/^http/, "ws") : DEFAULT_ER_WS);

/** Creators whose machines are hidden from the Explore grid (test / e2e keys), comma-separated pubkeys. */
export const HIDDEN_CREATORS: ReadonlySet<string> = new Set(
  (process.env.NEXT_PUBLIC_HIDDEN_CREATORS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);
