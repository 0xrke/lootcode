/**
 * Browser burner-key persistence: localStorage key `lootcade:burner:<session>` = JSON array of the
 * 64-byte secret key. Every helper is a no-op outside the browser (guarded by typeof window).
 * Devnet only: the burner holds ~0.002 SOL of fee dust and can only sign pulls / finish.
 */
import { Keypair, PublicKey } from "@solana/web3.js";

export const BURNER_PREFIX = "lootcade:burner:";

function storage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

const key = (session: PublicKey | string) => BURNER_PREFIX + (typeof session === "string" ? session : session.toBase58());

export function saveBurner(session: PublicKey | string, burner: Keypair): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(key(session), JSON.stringify(Array.from(burner.secretKey)));
    return true;
  } catch {
    return false;
  }
}

export function loadBurner(session: PublicKey | string): Keypair | null {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(key(session));
    return raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[])) : null;
  } catch {
    return null;
  }
}

export function forgetBurner(session: PublicKey | string): void {
  try {
    storage()?.removeItem(key(session));
  } catch {
    /* ignore */
  }
}

/** Session addresses (base58) that have a stored burner in this browser. */
export function listBurnerSessions(): string[] {
  const s = storage();
  if (!s) return [];
  const out: string[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.startsWith(BURNER_PREFIX)) out.push(k.slice(BURNER_PREFIX.length));
    }
  } catch {
    /* ignore */
  }
  return out;
}
