import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { walletAdapterIdentity, type WalletAdapter } from "@metaplex-foundation/umi-signer-wallet-adapters";
import { createNft, mplTokenMetadata } from "@metaplex-foundation/mpl-token-metadata";
import { generateSigner, percentAmount, type Umi } from "@metaplex-foundation/umi";
import { base58 } from "@metaplex-foundation/umi/serializers";
import type { Connection } from "@solana/web3.js";

/** Umi on top of the app's L1 Connection, so it shares the throttled, 429-patient fetch. */
export function makeUmi(connection: Connection, wallet?: WalletAdapter): Umi {
  const umi = createUmi(connection).use(mplTokenMetadata());
  return wallet ? umi.use(walletAdapterIdentity(wallet)) : umi;
}

/** Browser mint of a classic (non-programmable) Metaplex NFT; the connected wallet is payer + update authority. */
export async function mintTestNft(umi: Umi, opts: { name: string; symbol: string; uri: string }) {
  const mint = generateSigner(umi);
  const { signature } = await createNft(umi, {
    mint,
    name: opts.name,
    symbol: opts.symbol,
    uri: opts.uri,
    sellerFeeBasisPoints: percentAmount(0),
  }).sendAndConfirm(umi, { confirm: { commitment: "confirmed" } });
  return { mint: mint.publicKey.toString(), signature: base58.deserialize(signature)[0] };
}
