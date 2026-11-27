"use client";

import { useCallback, useState } from "react";
import type { SessionAccount } from "@lootcade/sdk";
import { forgetSessionBurner, loadSessionBurner } from "@/lib/burners";
import { finishWithWallet } from "@/lib/erWallet";
import { useLootcade } from "./useLootcade";
import { useTx } from "./useTx";

/**
 * "Collect prizes": finish the session in the ER (commit + undelegate), wait until it is back on L1,
 * then send the claim txs (claim_prize per won index, then close_session = refund unused credits) under one signature.
 */
export function useCollect() {
  const client = useLootcade();
  const tx = useTx();
  const [busy, setBusy] = useState<string | null>(null);

  const collect = useCallback(
    async (s: SessionAccount) => {
      setBusy(s.address.toBase58());
      const burner = loadSessionBurner(s.address, s.pullAuthority);
      try {
        if (s.delegated) {
          if (burner) {
            await tx("Finish session (ER)", () => client.finish(s.address, burner), { layer: "er" });
          } else {
            // Burner not on this device: the player's wallet may sign `finish` itself.
            await tx("Finish session (ER, signed by your wallet)", () => finishWithWallet(client, s.address), { layer: "er" });
          }
          await tx("Returning session to L1", () => client.waitForUndelegation(s.address, 90_000), { silentSuccess: true });
        }
        const txs = await tx("Preparing claim", () => client.buildClaimTxs(s.address), { silentSuccess: true });
        if (txs.length === 1) await tx("Claim prizes", () => client.sendL1(txs[0]));
        // Several claim txs (many prizes): one wallet popup for all of them.
        else if (txs.length > 1) await tx(`Claim prizes (${txs.length} txs, 1 signature)`, async () => (await client.sendL1All(txs)).at(-1) ?? "");
        // Best effort: sweep the burner's leftover fee dust back to the player (signed by the burner, no popup).
        if (burner) await client.reclaimBurner(burner, s.player).catch(() => null);
        forgetSessionBurner(s.address);
      } finally {
        setBusy(null);
      }
    },
    [client, tx],
  );

  return { collect, busy };
}
