import { PublicKey } from "@solana/web3.js";

/** Reads a public env var without crashing in the browser. Next.js inlines `process.env.NEXT_PUBLIC_*` literals. */
function envOr(fallback: string, ...values: (() => string | undefined)[]): string {
  for (const read of values) {
    try {
      const v = read();
      if (v) return v;
    } catch {
      /* process is not defined (browser without inlining) */
    }
  }
  return fallback;
}

export const PROGRAM_ID = new PublicKey("Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ");
export const ER_VALIDATOR = new PublicKey("MUS3hc9TCw4cGC12vHNoYcCGzJG1txjgQLZWVoeNHNd");
export const EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const DELEGATION_PROGRAM_ID = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
/** `Pubkey::default()` — used as the "mint" of native SOL (prizes and payment). */
export const SOL_MINT = PublicKey.default;
export const ADMIN = new PublicKey("Dkgo49szcDokNqERyzDRGcZXCR3wk6RGBZf98yrjszTk");

export const MAX_PRIZES = 32;
export const MAX_CREDITS = 30;
export const MAX_PULLS_PER_REQUEST = 10;
export const RECENT_LEN = 16;
export const SESSION_TTL = 86_400;
export const FEE_BPS_CAP = 2000;
export const DEFAULT_FEE_BPS = 500;
export const LOSE = 255;
/** Lamports the buy tx transfers from the player to the burner (ER fee-payer dust). */
export const BURNER_DUST_LAMPORTS = 2_000_000;
/** Devnet faucet cap per call (test-USDC base units, 6 decimals). */
export const FAUCET_MAX = BigInt(1_000_000_000);
export const TUSDC_DECIMALS = 6;

export const KIND = { GACHA: 0, CLAW: 1 } as const;
export const ODDS = { BOX: 0, FIXED: 1 } as const;
export const STATUS = { DRAFT: 0, LIVE: 1, ENDED: 2 } as const;
export const PRIZE_KIND = { SOL: 0, TOKEN: 1 } as const;
export const RARITY = { COMMON: 0, RARE: 1, EPIC: 2, LEGENDARY: 3 } as const;
export const RARITY_NAMES = ["Common", "Rare", "Epic", "Legendary"] as const;
export const KIND_NAMES = ["Gacha", "Claw"] as const;
export const STATUS_NAMES = ["Draft", "Live", "Ended"] as const;

export const DEFAULT_RPC = envOr(
  "https://api.devnet.solana.com",
  () => process.env.NEXT_PUBLIC_RPC_URL,
  () => process.env.RPC_URL,
);
export const DEFAULT_ER_RPC = envOr(
  "https://devnet-us.magicblock.app",
  () => process.env.NEXT_PUBLIC_ER_RPC_URL,
  () => process.env.ER_RPC_URL,
);
export const DEFAULT_ER_WS = envOr(
  DEFAULT_ER_RPC.replace(/^http/, "ws"),
  () => process.env.NEXT_PUBLIC_ER_WS_URL,
  () => process.env.ER_WS_URL,
);
