"use client";

import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { getWalletAssets } from "@/lib/tokens";
import { useAsync } from "./useAsync";

export function useWalletAssets() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  return useAsync(publicKey ? `assets:${publicKey.toBase58()}` : null, () => getWalletAssets(connection, publicKey!));
}
