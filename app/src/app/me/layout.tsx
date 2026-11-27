import type { Metadata } from "next";

export const metadata: Metadata = { title: "My machines", description: "Your lootcade machines, their revenue and the prizes you still have to collect." };

export default function MeLayout({ children }: { children: React.ReactNode }) {
  return children;
}
