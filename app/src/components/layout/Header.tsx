"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { LogoLockup } from "@/components/brand/Logo";
import { Icon } from "@/components/ui/icons";
import { WalletButton } from "./WalletButton";

const NAV = [
  { href: "/", label: "Explore" },
  { href: "/create", label: "Create machine" },
  { href: "/me", label: "My machines" },
  { href: "/activity", label: "Activity" },
];

/** Design `.hdr`: 88 px row · L12 lockup · nav pills · devnet faucet · wallet. Below 1280 px the nav folds into a sheet. */
export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  // Close the mobile menu on navigation (state adjusted during render, no effect needed).
  const [lastPath, setLastPath] = useState(path);
  if (lastPath !== path) {
    setLastPath(path);
    setOpen(false);
  }
  const isActive = (href: string) => (href === "/" ? path === "/" || path.startsWith("/m/") : path.startsWith(href));
  const pill = (active: boolean) =>
    `flex h-11 items-center rounded-full px-[18px] text-[15px] font-semibold whitespace-nowrap transition-colors ${
      active ? "bg-s2 text-tx" : "text-tx2 hover:bg-s2/60 hover:text-tx"
    }`;
  const faucetOn = path.startsWith("/faucet");

  return (
    <header className="relative z-40">
      <div className="wrap flex h-[72px] items-center gap-2 min-[400px]:gap-3 lg:h-[88px] xl:gap-8 min-[1400px]:gap-12">
        <Link href="/" aria-label="lootcade" className="flex h-11 shrink-0 items-center rounded-xs focus-visible:outline-offset-[6px]">
          <LogoLockup height={30} className="relative -top-0.5 hidden sm:block" />
          <LogoLockup height={20} className="relative -top-px min-[400px]:hidden" />
          <LogoLockup height={24} className="relative -top-px hidden min-[400px]:block sm:hidden" />
        </Link>
        <nav aria-label="Main" className="hidden flex-1 gap-1 xl:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className={pill(isActive(n.href))} aria-current={isActive(n.href) ? "page" : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-2 xl:ml-0 xl:gap-3">
          <Link
            href="/faucet"
            title="Solana devnet: free test SOL, tUSDC and NFTs"
            className={`hidden h-9 items-center gap-2 rounded-full px-3.5 text-sm font-semibold transition-colors xl:flex ${
              faucetOn ? "bg-s2 text-tx" : "text-tx3 hover:bg-s2/60 hover:text-tx"
            }`}
          >
            <Icon name="drop" className="h-4 w-4" />
            <span>
              Faucet<span className="ml-1.5 hidden text-[12px] font-bold tracking-wide text-tx3 uppercase min-[1400px]:inline">devnet</span>
            </span>
          </Link>
          <WalletButton />
          <button
            type="button"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-s2 text-tx transition-colors hover:bg-s3 xl:hidden"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="mobile-nav"
            onClick={() => setOpen((o) => !o)}
          >
            <Icon name={open ? "close" : "menu"} />
          </button>
        </div>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Main" className="wrap pb-4 xl:hidden">
          <div className="rounded-panel bg-s1 p-2">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} className={`${pill(isActive(n.href))} h-12`} aria-current={isActive(n.href) ? "page" : undefined}>
                {n.label}
              </Link>
            ))}
            <Link href="/faucet" className={`${pill(faucetOn)} h-12 gap-2`}>
              <Icon name="drop" className="h-4 w-4" />
              Faucet
              <span className="text-[12px] font-bold tracking-wide text-tx3 uppercase">devnet</span>
            </Link>
          </div>
          <p className="mt-3 px-2 text-[13px] text-tx3">Solana devnet · test tokens only</p>
        </nav>
      )}
    </header>
  );
}
