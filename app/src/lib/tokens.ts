import { Connection, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { SOL_MINT } from "@lootcade/sdk";
import { getMintInfos, type MintInfo } from "./mints";

export interface WalletAsset {
  mint: string;
  /** base units */
  amount: bigint;
  decimals: number;
  kind: "sol" | "token" | "nft";
  info: MintInfo;
}

/**
 * SOL + classic SPL Token balances (Token-2022 is not supported as loot in v1).
 * Uses getParsedTokenAccountsByOwner (supported by the public devnet RPC, no gPA on the token program).
 */
export async function getWalletAssets(connection: Connection, owner: PublicKey): Promise<WalletAsset[]> {
  const [lamports, parsed] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    connection.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }, "confirmed"),
  ]);
  const balances = new Map<string, { amount: bigint; decimals: number }>();
  for (const a of parsed.value) {
    const info = a.account.data.parsed.info as { mint: string; tokenAmount: { amount: string; decimals: number } };
    const prev = balances.get(info.mint)?.amount ?? BigInt(0);
    balances.set(info.mint, { amount: prev + BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals });
  }
  const mints = [...balances.entries()].filter(([, b]) => b.amount > BigInt(0)).map(([m]) => m);
  const infos = await getMintInfos(connection, [SOL_MINT.toBase58(), ...mints]);
  const sol: WalletAsset = {
    mint: SOL_MINT.toBase58(),
    amount: BigInt(lamports),
    decimals: 9,
    kind: "sol",
    info: infos[SOL_MINT.toBase58()],
  };
  const tokens = mints.map((m): WalletAsset => {
    const b = balances.get(m)!;
    const info = infos[m];
    const isNft = b.decimals === 0 && b.amount === BigInt(1) && (info?.isNft ?? false);
    return { mint: m, amount: b.amount, decimals: b.decimals, kind: isNft ? "nft" : "token", info: { ...info, decimals: b.decimals } };
  });
  return [sol, ...tokens];
}

