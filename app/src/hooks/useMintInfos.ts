"use client";

import { useConnection } from "@solana/wallet-adapter-react";
import { getMintInfos, type MintInfo } from "@/lib/mints";
import { useAsync } from "./useAsync";

/** Decimals / symbol / name / image for a set of mints (cached, batched). */
export function useMintInfos(mints: string[]): Record<string, MintInfo> {
  const { connection } = useConnection();
  const key = mints.length ? [...new Set(mints)].sort().join(",") : null;
  const { data } = useAsync(key, () => getMintInfos(connection, mints));
  return data ?? {};
}
