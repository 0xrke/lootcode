"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import type { SessionAccount } from "@lootcade/sdk";
import { useLootcade } from "./useLootcade";
import { useAsync } from "./useAsync";

/** The connected player's sessions (any machine, or one machine when `machine` is given). */
export function useMySessions(machine?: string) {
  const client = useLootcade();
  const { publicKey } = useWallet();
  return useAsync(
    publicKey ? `sessions:${publicKey.toBase58()}:${machine ?? "*"}` : null,
    async (): Promise<SessionAccount[]> => {
      const all = await client.fetchPlayerSessions(publicKey!);
      return all
        .filter((s) => !machine || s.machine.toBase58() === machine)
        .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
    },
    { refreshMs: 30_000 },
  );
}
