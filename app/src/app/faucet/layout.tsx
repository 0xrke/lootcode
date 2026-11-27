import type { Metadata } from "next";

export const metadata: Metadata = { title: "Faucet", description: "Free devnet SOL, test USDC and Capsule Critter NFTs for lootcade." };

export default function FaucetLayout({ children }: { children: React.ReactNode }) {
  return children;
}
