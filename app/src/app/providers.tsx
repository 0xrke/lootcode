"use client";

import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import { RPC_URL } from "@/lib/env";
import { rpcFetch } from "@/lib/rpcFetch";
import { DevnetBurnerWalletAdapter } from "@/lib/devnetBurnerWallet";
import { ToastProvider } from "@/components/ui/Toasts";

export function Providers({ children }: { children: ReactNode }) {
  // Phantom, Solflare, Backpack… register through the Wallet Standard and are auto-detected.
  // The devnet burner lets anyone test without installing a wallet.
  // Only constructed in the browser (the adapter logs a devnet-only warning on construction).
  const wallets = useMemo(() => (typeof window === "undefined" ? [] : [new DevnetBurnerWalletAdapter()]), []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed", fetch: rpcFetch, disableRetryOnRateLimit: true }}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <ToastProvider>{children}</ToastProvider>
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
