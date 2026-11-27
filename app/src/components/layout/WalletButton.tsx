"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Avatar } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icons";
import { useWalletBalance, type WalletBalance } from "@/hooks/useWalletBalance";
import { explorerAddr, shortAddr } from "@/lib/format";

function fmtBalance(b: WalletBalance | undefined): { value: string; symbol: string } | null {
  if (!b) return null;
  if (b.tusdc !== null) {
    const v = Number(b.tusdc) / 1e6;
    return { value: v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), symbol: "tUSDC" };
  }
  const sol = b.lamports / LAMPORTS_PER_SOL;
  return { value: sol.toLocaleString("en-US", { maximumFractionDigits: sol < 1 ? 4 : 3 }), symbol: "SOL" };
}

/**
 * Header wallet control (design: `.btn-q` "Connect wallet" / `.wallet` pill with balance + `.addr` chip).
 * The `wallet-adapter-button` class is kept on the trigger: scripts/ui-e2e.mjs reads its text to detect the connection.
 */
function WalletControl() {
  const { publicKey, connecting, disconnect, wallet } = useWallet();
  const { setVisible } = useWalletModal();
  const bal = useWalletBalance();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!publicKey) {
    return (
      <button type="button" className="wallet-adapter-button lc-wallet" onClick={() => setVisible(true)} disabled={connecting}>
        <Icon name="wallet" className="h-5 w-5" />
        <span className="hidden min-[400px]:inline">{connecting ? "Connecting…" : "Connect wallet"}</span>
        <span className="min-[400px]:hidden">{connecting ? "…" : "Connect"}</span>
      </button>
    );
  }

  const addr = publicKey.toBase58();
  const b = fmtBalance(bal.data);
  const sol = bal.data ? bal.data.lamports / LAMPORTS_PER_SOL : null;
  const tusdc = bal.data?.tusdc ?? null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };

  const item = "flex h-11 w-full items-center gap-3 rounded-full px-4 text-left text-[15px] font-semibold text-tx2 transition-colors hover:bg-s3 hover:text-tx";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="wallet-adapter-button lc-wallet lc-wallet-on"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          if (!open) bal.reload();
        }}
      >
        {b && (
          <span className="hidden items-baseline gap-1.5 min-[400px]:flex">
            <span className="text-[15px] font-bold text-tx">{b.value}</span>
            <small className="text-[13px] font-semibold text-tx2">{b.symbol}</small>
          </span>
        )}
        <span className="flex h-11 items-center gap-2 rounded-full bg-s3 pr-3 pl-2 text-[13px] font-bold text-tx min-[400px]:h-9 min-[400px]:pr-3.5 min-[400px]:pl-1.5 min-[400px]:text-sm">
          <Avatar size={24} />
          <span className="mono">{shortAddr(addr)}</span>
        </span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(300px,calc(100vw-32px))] rounded-[22px] bg-s2 p-2 shadow-float">
          <div className="px-4 pb-3 pt-3">
            <div className="text-[13px] font-semibold text-tx3">{wallet?.adapter.name ?? "Wallet"} · devnet</div>
            <div className="mono mt-1 break-all text-sm text-tx">{shortAddr(addr, 6)}</div>
            <dl className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-2xl bg-s1 px-3 py-2">
                <dt className="text-[13px] font-semibold text-tx3">tUSDC</dt>
                <dd className="text-[15px] font-bold">{tusdc === null ? (bal.data ? "0" : "…") : (Number(tusdc) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}</dd>
              </div>
              <div className="rounded-2xl bg-s1 px-3 py-2">
                <dt className="text-[13px] font-semibold text-tx3">SOL</dt>
                <dd className="text-[15px] font-bold">{sol === null ? "…" : sol.toLocaleString("en-US", { maximumFractionDigits: 4 })}</dd>
              </div>
            </dl>
          </div>
          <button type="button" role="menuitem" className={item} onClick={copy}>
            <Icon name={copied ? "check" : "copy"} className="h-[18px] w-[18px]" />
            {copied ? "Copied" : "Copy address"}
          </button>
          <a role="menuitem" className={item} href={explorerAddr(addr)} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
            <Icon name="external" className="h-[18px] w-[18px]" />
            View on Explorer
          </a>
          <Link role="menuitem" className={item} href="/faucet" onClick={() => setOpen(false)}>
            <Icon name="drop" className="h-[18px] w-[18px]" />
            Devnet faucet
          </Link>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setVisible(true);
            }}
          >
            <Icon name="swap" className="h-[18px] w-[18px]" />
            Change wallet
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              void disconnect().catch(() => {});
            }}
          >
            <Icon name="logout" className="h-[18px] w-[18px]" />
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}

// Client-only: wallet state depends on browser extensions/localStorage.
export const WalletButton = dynamic(() => Promise.resolve(WalletControl), {
  ssr: false,
  loading: () => <div className="h-12 w-[116px] rounded-full bg-s2 min-[400px]:w-[180px]" aria-hidden />,
});
