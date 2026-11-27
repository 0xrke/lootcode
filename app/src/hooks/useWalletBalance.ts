"use client";

import { useEffect } from "react";
import { PublicKey, type ParsedAccountData } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { TUSDC_MINT } from "@/lib/mints";
import { useAsync } from "./useAsync";

export interface WalletBalance {
  lamports: number;
  /** Test-USDC balance in base units (6 decimals); null when the wallet has no tUSDC account yet. */
  tusdc: bigint | null;
}

/** Event other components can dispatch after a tx that moves funds: `window.dispatchEvent(new Event(BALANCE_EVENT))`. */
export const BALANCE_EVENT = "lootcade:balance";

/**
 * Header balance: SOL lamports + test-USDC in ONE getMultipleParsedAccounts call, refreshed every 45 s while the tab
 * is visible, and (debounced 1.5 s) on `BALANCE_EVENT`.
 */
export function useWalletBalance() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const res = useAsync<WalletBalance>(
    publicKey ? `balance:${publicKey.toBase58()}` : null,
    async () => {
      const owner = publicKey as PublicKey;
      const ata = getAssociatedTokenAddressSync(TUSDC_MINT, owner, true);
      const { value } = await connection.getMultipleParsedAccounts([owner, ata], { commitment: "confirmed" });
      const amount = ((value[1]?.data as ParsedAccountData | undefined)?.parsed?.info?.tokenAmount?.amount ?? null) as string | null;
      return { lamports: value[0]?.lamports ?? 0, tusdc: amount === null ? null : BigInt(amount) };
    },
    { refreshMs: 45_000 },
  );
  const { reload } = res;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onEvent = () => {
      clearTimeout(t);
      t = setTimeout(reload, 1500);
    };
    window.addEventListener(BALANCE_EVENT, onEvent);
    return () => {
      clearTimeout(t);
      window.removeEventListener(BALANCE_EVENT, onEvent);
    };
  }, [reload]);
  return res;
}
