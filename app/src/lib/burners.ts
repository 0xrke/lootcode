import { Keypair, PublicKey } from "@solana/web3.js";
import { forgetBurner, loadBurner, saveBurner } from "@lootcade/sdk";

/**
 * Browser-local storage of session burner keys (pull authorities) and the creator "utility" burner.
 * Devnet only: these keys hold dust and are only allowed to sign ER pulls/finish for their session.
 */
const UTILITY_KEY = "lootcade:utility-burner";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readKey(key: string): Keypair | null {
  const s = storage();
  const raw = s?.getItem(key);
  if (!raw) return null;
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
  } catch {
    return null;
  }
}

function writeKey(key: string, kp: Keypair) {
  try {
    storage()?.setItem(key, JSON.stringify(Array.from(kp.secretKey)));
  } catch {
    /* storage unavailable (private window): the burner only lives in memory */
  }
}

/** Same storage format as the SDK (`lootcade:burner:<session>`). */
export function saveSessionBurner(session: PublicKey, burner: Keypair) {
  saveBurner(session, burner);
}

/**
 * Finds the burner for a session: first our own key, then any key the SDK stored under another name
 * (matched by `pullAuthority`).
 */
export function loadSessionBurner(session: PublicKey, pullAuthority?: PublicKey): Keypair | null {
  const own = loadBurner(session);
  if (own) return own;
  if (!pullAuthority) return null;
  const s = storage();
  if (!s) return null;
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (!k || !k.toLowerCase().includes("burner")) continue;
    const kp = readKey(k);
    if (kp && kp.publicKey.equals(pullAuthority)) return kp;
  }
  return null;
}

export function forgetSessionBurner(session: PublicKey) {
  forgetBurner(session);
}

/** A persistent local keypair used as the signer of permissionless ER txs (e.g. end_machine). */
export function utilityBurner(): Keypair {
  const existing = readKey(UTILITY_KEY);
  if (existing) return existing;
  const kp = Keypair.generate();
  writeKey(UTILITY_KEY, kp);
  return kp;
}
