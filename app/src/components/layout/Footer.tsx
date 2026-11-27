import Link from "next/link";
import { LogoMono } from "@/components/brand/Logo";

const LINKS = [
  { href: "/", label: "Explore" },
  { href: "/create", label: "Create" },
  { href: "/activity", label: "Activity" },
  { href: "/faucet", label: "Faucet" },
];

/** Design `.ftr`: one line · mono lockup in tx2 · links · devnet note. */
export function Footer() {
  return (
    <footer className="mt-[72px] border-t border-line-ftr md:mt-[120px]">
      <div className="wrap flex flex-wrap items-center gap-x-10 gap-y-4 py-8 xl:h-[104px] xl:flex-nowrap xl:py-0">
        <Link href="/" aria-label="lootcade" className="flex h-11 shrink-0 items-center rounded-xs text-tx2 focus-visible:outline-offset-[6px]">
          <LogoMono height={24} className="relative -top-px" />
        </Link>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-2 text-[15px] font-semibold text-tx2">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="transition-colors hover:text-tx">
              {l.label}
            </Link>
          ))}
          <a href="https://docs.magicblock.gg" target="_blank" rel="noreferrer" className="transition-colors hover:text-tx">
            MagicBlock
          </a>
        </nav>
        <p className="w-full text-sm text-tx3 xl:ml-auto xl:w-auto xl:text-right">Devnet · randomness by MagicBlock VRF · loot escrowed on Solana</p>
      </div>
    </footer>
  );
}
