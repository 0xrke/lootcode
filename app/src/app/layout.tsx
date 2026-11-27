import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";

const display = Bricolage_Grotesque({ subsets: ["latin"], axes: ["opsz"], variable: "--nf-display", display: "swap" });
const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--nf-sans", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3917"),
  title: { default: "lootcade · Pop a capsule. Keep the loot.", template: "%s · lootcade" },
  description:
    "Little gacha and claw machines stocked with real tokens and NFTs, locked in an on-chain vault. Provably fair pulls on Solana devnet with MagicBlock VRF.",
  applicationName: "lootcade",
  openGraph: { title: "lootcade", description: "Pop a capsule. Keep the loot. Provably fair gacha & claw machines on Solana devnet.", images: ["/brand/logo-1200.png"] },
};

export const viewport: Viewport = { themeColor: "#0C0914", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} h-full`}>
      <body className="flex min-h-full flex-col bg-bg text-tx">
        <Providers>
          <Header />
          {/* Pages own their width: wrap content in `.wrap` (1280 container), or go full-bleed for heroes. */}
          <main className="flex w-full flex-1 flex-col">{children}</main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
