import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import { Keypair } from "@solana/web3.js";

const STORAGE_KEY = "lootcade:devnet-burner-wallet";

/**
 * Devnet-only burner wallet: the stock UnsafeBurnerWalletAdapter forgets its key on every refresh,
 * which would strand SOL, NFTs and open sessions. This subclass keeps the key in localStorage.
 * NEVER use on mainnet.
 */
export class DevnetBurnerWalletAdapter extends UnsafeBurnerWalletAdapter {
  constructor() {
    // The base constructor warns about "UnsafeBurnerWalletAdapter" on every page load. This app is
    // devnet-only and offers the burner on purpose, so that single known warning is muted.
    const warn = console.warn;
    console.warn = (...args: unknown[]) => {
      if (typeof args[0] === "string" && args[0].includes("UnsafeBurnerWalletAdapter")) return;
      warn(...args);
    };
    try {
      super();
    } finally {
      console.warn = warn;
    }
  }

  async connect(): Promise<void> {
    let kp: Keypair | null = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw) as number[]));
    } catch {
      kp = null;
    }
    if (!kp) {
      kp = Keypair.generate();
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(kp.secretKey)));
      } catch {
        /* storage unavailable: key lives for this tab only */
      }
    }
    // `_keypair` is private in the base class typings but a plain field at runtime.
    (this as unknown as { _keypair: Keypair | null })._keypair = kp;
    this.emit("connect", kp.publicKey);
  }
}
