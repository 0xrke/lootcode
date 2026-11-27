import { Connection, PublicKey, type ParsedAccountData } from "@solana/web3.js";
import { publicKey as umiPk } from "@metaplex-foundation/umi";
import { fetchAllDigitalAsset } from "@metaplex-foundation/mpl-token-metadata";
import { SOL_MINT, tusdcMintPda } from "@lootcade/sdk";
import { CRITTER_SYMBOL, findCritter } from "./critters";
import { makeUmi } from "./umi";

export interface MintInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  image?: string;
  /** decimals 0 and supply 1 (classic NFT). */
  isNft: boolean;
  known: boolean;
  /** Metaplex metadata was found (name/symbol are real, not the mint-address fallback). */
  hasMetadata?: boolean;
}

export const DEVNET_USDC = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
export const TUSDC_MINT = tusdcMintPda();

export const KNOWN_MINTS: Record<string, MintInfo> = {
  [SOL_MINT.toBase58()]: { mint: SOL_MINT.toBase58(), symbol: "SOL", name: "Solana", decimals: 9, isNft: false, known: true },
  [TUSDC_MINT.toBase58()]: {
    mint: TUSDC_MINT.toBase58(),
    symbol: "tUSDC",
    name: "Lootcade test USDC",
    decimals: 6,
    isNft: false,
    known: true,
  },
  [DEVNET_USDC.toBase58()]: { mint: DEVNET_USDC.toBase58(), symbol: "USDC", name: "USD Coin (devnet)", decimals: 6, isNft: false, known: true },
};

export function isSol(mint: PublicKey | string): boolean {
  return (typeof mint === "string" ? mint : mint.toBase58()) === SOL_MINT.toBase58();
}

const cache = new Map<string, Promise<MintInfo>>();

const fallback = (mint: string, decimals = 0, isNft = false): MintInfo => ({
  mint,
  symbol: mint.slice(0, 4),
  name: `${mint.slice(0, 4)}…${mint.slice(-4)}`,
  decimals,
  isNft,
  known: false,
});

async function fetchJsonImage(uri: string, symbol: string): Promise<string | undefined> {
  // Our own Capsule Critters (".../api/nft/<id>"): the image ships with the app, so resolve it locally.
  // This also covers NFTs minted while the site ran on another host (e.g. localhost), whose URI is unreachable.
  const critter = symbol === CRITTER_SYMBOL ? findCritter(uri.match(/\/api\/nft\/([a-z-]+)\/?$/)?.[1] ?? "") : undefined;
  if (critter) return `/critters/${critter.id}.webp`;
  try {
    const r = await fetch(uri);
    if (!r.ok) return undefined;
    const j = (await r.json()) as { image?: string };
    return typeof j.image === "string" ? j.image : undefined;
  } catch {
    return undefined;
  }
}

async function fetchBatch(connection: Connection, mints: string[]): Promise<Map<string, MintInfo>> {
  const out = new Map<string, MintInfo>();
  // 1) decimals + supply (works for mints without Metaplex metadata, e.g. devnet USDC)
  for (let i = 0; i < mints.length; i += 100) {
    const chunk = mints.slice(i, i + 100);
    const infos = await connection.getMultipleParsedAccounts(chunk.map((m) => new PublicKey(m)));
    infos.value.forEach((acc, j) => {
      const data = acc?.data as ParsedAccountData | undefined;
      const info = data?.parsed?.info as { decimals?: number; supply?: string } | undefined;
      const decimals = info?.decimals ?? 0;
      out.set(chunk[j], fallback(chunk[j], decimals, decimals === 0 && info?.supply === "1"));
    });
  }
  // 2) Metaplex metadata (name/symbol/uri), missing ones are skipped
  const umi = makeUmi(connection);
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    try {
      const assets = await fetchAllDigitalAsset(umi, chunk.map((m) => umiPk(m)));
      await Promise.all(
        assets.map(async (a) => {
          const m = a.mint.publicKey.toString();
          const clean = (s: string) => s.replace(/\0/g, "").trim();
          const uri = clean(a.metadata.uri);
          const prev = out.get(m) ?? fallback(m, a.mint.decimals);
          out.set(m, {
            ...prev,
            name: clean(a.metadata.name) || prev.name,
            symbol: clean(a.metadata.symbol) || prev.symbol,
            decimals: a.mint.decimals,
            isNft: a.mint.decimals === 0 && a.mint.supply === BigInt(1),
            hasMetadata: true,
            image: uri ? await fetchJsonImage(uri, clean(a.metadata.symbol)) : undefined,
          });
        }),
      );
    } catch {
      /* metadata is optional */
    }
  }
  return out;
}

/** Batched, cached mint info lookup (known mints are answered locally). */
export async function getMintInfos(connection: Connection, mints: string[]): Promise<Record<string, MintInfo>> {
  const result: Record<string, MintInfo> = {};
  const missing: string[] = [];
  for (const m of new Set(mints)) {
    if (KNOWN_MINTS[m]) result[m] = KNOWN_MINTS[m];
    else if (!cache.has(m)) missing.push(m);
  }
  if (missing.length) {
    const batch = fetchBatch(connection, missing);
    for (const m of missing) {
      cache.set(
        m,
        batch.then((b) => b.get(m) ?? fallback(m)).catch(() => {
          cache.delete(m);
          return fallback(m);
        }),
      );
    }
  }
  await Promise.all(
    [...new Set(mints)]
      .filter((m) => !result[m])
      .map(async (m) => {
        result[m] = await cache.get(m)!;
      }),
  );
  return result;
}

export function mintLabel(info: MintInfo | undefined, mint: string): string {
  return info?.symbol || `${mint.slice(0, 4)}…`;
}
