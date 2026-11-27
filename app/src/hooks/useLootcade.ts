"use client";

import { useMemo } from "react";
import { Connection } from "@solana/web3.js";
import { useAnchorWallet, useConnection } from "@solana/wallet-adapter-react";
import { LootcadeClient } from "@lootcade/sdk";
import { ER_RPC_URL, ER_WS_URL } from "@/lib/env";

let erConnection: Connection | null = null;
export function getErConnection(): Connection {
  erConnection ??= new Connection(ER_RPC_URL, { commitment: "confirmed", wsEndpoint: ER_WS_URL });
  return erConnection;
}

/** One LootcadeClient per (L1 connection, wallet). Read-only when no wallet is connected. */
export function useLootcade(): LootcadeClient {
  const { connection } = useConnection();
  const wallet = useAnchorWallet();
  return useMemo(() => new LootcadeClient({ l1: connection, er: getErConnection(), wallet: wallet ?? null }), [connection, wallet]);
}
