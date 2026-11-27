import { LOSE, PRIZE_KIND, type MachineAccount } from "@lootcade/sdk";
import { formatUnits } from "./format";
import { KNOWN_MINTS, type MintInfo } from "./mints";

type Prize = MachineAccount["prizes"][number];

export interface PrizeDisplay {
  index: number;
  label: string;
  /** "0.5 SOL", "100 tUSDC", "Star Dragon" */
  short: string;
  image?: string;
  isNft: boolean;
  rarity: 0 | 1 | 2 | 3;
}

export function describePrize(p: Prize, index: number, infos: Record<string, MintInfo>): PrizeDisplay {
  const mint = p.mint.toBase58();
  const info = p.kind === PRIZE_KIND.SOL ? KNOWN_MINTS[mint] : infos[mint];
  const decimals = p.kind === PRIZE_KIND.SOL ? 9 : info?.decimals ?? 0;
  // A decimals-0 mint paid out one at a time is shown as an NFT when its supply is 1 or when it has no
  // Metaplex metadata at all (a plain SPL "NFT": "1 6YSq…" reads worse than "NFT 6YSq…").
  const isNft =
    p.kind === PRIZE_KIND.TOKEN && decimals === 0 && Number(p.amount) === 1 && (info ? info.isNft || !info.hasMetadata : true);
  const amount = formatUnits(BigInt(p.amount.toString()), decimals);
  const symbol = info?.symbol ?? `${mint.slice(0, 4)}…`;
  const short = isNft ? (info?.hasMetadata ? info.name : `NFT ${mint.slice(0, 4)}…`) : `${amount} ${symbol}`;
  return {
    index,
    label: isNft ? short : `${amount} ${symbol}`,
    short,
    image: info?.image,
    isNft,
    rarity: Math.min(3, Math.max(0, p.rarity)) as 0 | 1 | 2 | 3,
  };
}

export function describePrizes(m: MachineAccount, infos: Record<string, MintInfo>): PrizeDisplay[] {
  return m.prizes.map((p, i) => describePrize(p, i, infos));
}

export function resultLabel(code: number, prizes: PrizeDisplay[]): string {
  if (code === LOSE) return "No prize";
  return prizes[code]?.label ?? `Prize #${code}`;
}

/** The highest-value prize (by declared value, then rarity). */
export function headlinePrize(m: MachineAccount, prizes: PrizeDisplay[]): PrizeDisplay | undefined {
  let best = -1;
  m.prizes.forEach((p, i) => {
    if (best < 0) best = i;
    else {
      const a = BigInt(p.value.toString());
      const b = BigInt(m.prizes[best].value.toString());
      if (a > b || (a === b && p.rarity > m.prizes[best].rarity)) best = i;
    }
  });
  return best >= 0 ? prizes[best] : undefined;
}

/** "0.1 SOL" for the machine price. */
export function formatPrice(m: MachineAccount, infos: Record<string, MintInfo>): { amount: string; symbol: string; decimals: number } {
  const mint = m.paymentMint.toBase58();
  const info = KNOWN_MINTS[mint] ?? infos[mint];
  const decimals = info?.decimals ?? 0;
  return { amount: formatUnits(BigInt(m.price.toString()), decimals), symbol: info?.symbol ?? `${mint.slice(0, 4)}…`, decimals };
}

/** All mints referenced by machines (payment + prizes), for useMintInfos. */
export function machineMints(ms: MachineAccount[]): string[] {
  const s = new Set<string>();
  for (const m of ms) {
    s.add(m.paymentMint.toBase58());
    for (const p of m.prizes) if (p.kind !== PRIZE_KIND.SOL) s.add(p.mint.toBase58());
  }
  return [...s];
}
