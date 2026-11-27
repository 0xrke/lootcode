import type { PublicKey } from "@solana/web3.js";
import type { LootcadeClient } from "@lootcade/sdk";

/**
 * ER `finish` signed by the player's wallet instead of the session burner (used when the burner key
 * is not on this device). Thin wrapper over `LootcadeClient.finishWithWallet` (ER blockhash, wallet signs).
 */
export function finishWithWallet(client: LootcadeClient, session: PublicKey): Promise<string> {
  return client.finishWithWallet(session, client.wallet);
}
