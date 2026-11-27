"use client";

import { useCallback, useState, type ReactNode } from "react";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Icon } from "@/components/ui/icons";
import { Avatar, Button, ExtLink, TIER_COLORS, TIER_NAMES } from "@/components/ui/primitives";
import { Coin, PoppedCapsule } from "@/components/ui/StateArt";
import { useToasts } from "@/components/ui/Toasts";
import { useLootcade } from "@/hooks/useLootcade";
import { useErrorToast, useTx } from "@/hooks/useTx";
import { useWalletAssets } from "@/hooks/useWalletAssets";
import { CRITTERS, CRITTER_SYMBOL, RARITY_INDEX, type Critter } from "@/lib/critters";
import { errorMessage, explorerTx, formatUnits, is429, shortAddr } from "@/lib/format";
import { TUSDC_MINT } from "@/lib/mints";
import { makeUmi, mintTestNft } from "@/lib/umi";

const TUSDC_AMOUNT = BigInt(1000) * BigInt(1_000_000);
/** Below this a wallet cannot pay for the starter pack's 4 txs (fees + token/NFT account rent). */
const LOW_SOL = BigInt(0.02 * LAMPORTS_PER_SOL);

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

function TokRow({ coin, title, sub, action }: { coin: ReactNode; title: string; sub: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid min-h-[84px] grid-cols-[48px_minmax(0,1fr)] items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[52px_minmax(0,1fr)_auto] [&+&]:border-t [&+&]:border-line">
      {coin}
      <p className="min-w-0">
        <b className="block text-lg leading-[1.3] font-extrabold">{title}</b>
        <span className="text-sm text-tx2">{sub}</span>
      </p>
      {action && <div className="col-span-2 flex justify-end sm:col-span-1">{action}</div>}
    </div>
  );
}

const MINI = "btn-q h-11 px-4 text-sm bg-s3 hover:bg-[#33294a]";

export function FaucetView() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { setVisible } = useWalletModal();
  const client = useLootcade();
  const tx = useTx();
  const toasts = useToasts();
  const assets = useWalletAssets();
  const [busy, setBusy] = useState<string | null>(null);
  const reportError = useErrorToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  /** The last drop that landed in this browser session (shown on the art panel). */
  const [landed, setLanded] = useState<{ title: string; sig?: string } | null>(null);

  const sol = assets.data?.find((a) => a.kind === "sol");
  const tusdc = assets.data?.find((a) => a.mint === TUSDC_MINT.toBase58());
  const nfts = assets.data?.filter((a) => a.kind === "nft") ?? [];
  const addr = wallet.publicKey?.toBase58() ?? "";
  const lowSol = !!assets.data && (sol?.amount ?? BigInt(0)) < LOW_SOL;

  const guard = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      reportError("Faucet action failed", e);
    } finally {
      setBusy(null);
      assets.reload();
    }
  };

  const airdrop = () =>
    guard("airdrop", async () => {
      const id = toasts.push({ kind: "pending", title: "Requesting 1 devnet SOL…" });
      try {
        const sig = await connection.requestAirdrop(wallet.publicKey!, LAMPORTS_PER_SOL);
        const bh = await connection.getLatestBlockhash("confirmed");
        await connection.confirmTransaction({ signature: sig, ...bh }, "confirmed");
        toasts.update(id, { kind: "success", title: "Airdropped 1 SOL", link: { href: explorerTx(sig), label: "View tx" } });
        setLanded({ title: "1 test SOL sent!", sig });
      } catch (e) {
        toasts.update(id, {
          kind: "error",
          title: "Airdrop failed",
          detail:
            is429(e) || /airdrop|limit|faucet/i.test(errorMessage(e))
              ? "The devnet faucet is rate-limited. Try again later or use faucet.solana.com (link on this page)."
              : errorMessage(e).slice(0, 200),
          link: { href: "https://faucet.solana.com", label: "faucet.solana.com" },
        });
        return; // already toasted (with the faucet.solana.com link)
      }
    });

  const mintTusdc = useCallback(async () => {
    const t = await client.buildFaucetTx(TUSDC_AMOUNT);
    const sig = await tx("Mint 1,000 tUSDC", () => client.sendL1(t));
    setLanded({ title: "1,000 test USDC sent!", sig: typeof sig === "string" ? sig : undefined });
    return sig;
  }, [client, tx]);

  const mintCritter = useCallback(
    (c: Critter) =>
      tx(`Mint NFT “${c.name}”`, async () => {
        const umi = makeUmi(connection, wallet);
        const r = await mintTestNft(umi, { name: c.name, symbol: CRITTER_SYMBOL, uri: `${window.location.origin}/api/nft/${c.id}` });
        return r.signature;
      }),
    [connection, wallet, tx],
  );

  const starterPack = () =>
    guard("starter", async () => {
      await mintTusdc();
      const shuffled = [...CRITTERS].sort(() => Math.random() - 0.5).slice(0, 3);
      for (const c of shuffled) await mintCritter(c);
      setLanded({ title: "Starter pack landed!" });
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked: the address is selectable */
    }
  };

  const solBal = sol ? formatUnits(sol.amount, 9) : "…";
  const usdcBal = tusdc ? formatUnits(tusdc.amount, 6, 2) : assets.data ? "0" : "…";

  return (
    <div className="wrap pb-6">
      <section className="grid items-start gap-10 pt-8 md:pt-14 lg:grid-cols-[minmax(0,600px)_minmax(0,1fr)] lg:gap-16">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-3 text-[15px] font-semibold text-tx2">
            <span className="inline-flex h-8 items-center gap-2 rounded-full bg-s1 px-3 text-[13px] font-bold text-tx2">
              <span className="live" aria-hidden />
              Devnet
            </span>
            <span>
              Test tokens only, worth <b className="text-tx">exactly zero</b>
            </span>
          </p>
          <h1 className="d mt-6 text-[clamp(48px,11vw,84px)] leading-[0.98] font-extrabold tracking-[-0.026em]">
            Free coins for <span className="text-pink-text">test pulls.</span>
          </h1>
          <p className="mt-5 max-w-[520px] text-[clamp(17px,2.2vw,19px)] text-tx2">
            Grab test SOL for fees, test USDC for pulls and a few Capsule Critters to stock a machine. Everything here is test money on Solana devnet.
          </p>

          <div className="mt-10 rounded-stage bg-s1 p-5 sm:p-7">
            {wallet.connected ? (
              <>
                <span className="block text-sm font-bold text-tx2">Send to</span>
                <div className="mt-2.5 flex h-[60px] items-center gap-3 rounded-full bg-s2 pr-2 pl-4">
                  <Avatar size={28} />
                  <span className="mono min-w-0 flex-1 truncate text-base" title={addr}>
                    <span className="hidden sm:inline">{addr}</span>
                    <span className="sm:hidden">{shortAddr(addr, 6)}</span>
                  </span>
                  <button type="button" className={MINI} onClick={() => void copy()} aria-label="Copy address">
                    <Icon name={copied ? "check" : "copy"} className="h-4 w-4 text-tx2" />
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <p className="mt-2.5 flex items-center gap-2 text-sm text-tx2">
                  <Icon name="check" className="h-4 w-4 text-cyan" />
                  Connected wallet · {wallet.wallet?.adapter.name ?? "wallet"}
                </p>

                <div className="mt-6">
                  <TokRow
                    coin={<Coin label="SOL" size={48} className="text-[#B9A6FF]" />}
                    title="1 test SOL"
                    sub={
                      <>
                        Pays network fees · balance {solBal} SOL
                      </>
                    }
                    action={
                      <Button variant="secondary" className={MINI} loading={busy === "airdrop"} disabled={!!busy} onClick={() => void airdrop()}>
                        Airdrop 1 SOL
                      </Button>
                    }
                  />
                  <TokRow
                    coin={<Coin label="USDC" size={48} className="text-common" />}
                    title="1,000 test USDC"
                    sub={<>Spend it on pulls · balance {usdcBal} tUSDC</>}
                    action={
                      <Button variant="secondary" className={MINI} loading={busy === "tusdc"} disabled={!!busy} onClick={() => void guard("tusdc", mintTusdc)}>
                        Mint 1,000 tUSDC
                      </Button>
                    }
                  />
                  <TokRow
                    coin={
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src="/critters/mochi-cat.webp" alt="" className="h-12 w-12 rounded-full bg-[#241C33] object-contain p-0.5" />
                    }
                    title="3 Capsule Critters"
                    sub={
                      <>
                        Prize NFTs for your machines · You hold {nfts.length} NFT{nfts.length === 1 ? "" : "s"}
                      </>
                    }
                  />
                </div>

                <Button size="xl" className="mt-5" loading={busy === "starter"} disabled={!!busy} onClick={() => void starterPack()} arrow>
                  Mint a starter pack
                </Button>
                <p className="mt-3.5 text-center text-sm text-tx2">
                  {lowSol ? (
                    <>
                      Low on SOL: airdrop first, or use <ExtLink href="https://faucet.solana.com">faucet.solana.com</ExtLink>.
                    </>
                  ) : (
                    "1,000 tUSDC + 3 random Critters. Your wallet signs 4 transactions."
                  )}
                </p>
              </>
            ) : (
              <div className="flex flex-col items-center py-4 text-center">
                <p className="d text-2xl font-bold">Connect a wallet first</p>
                <p className="mt-2 max-w-sm text-[15px] text-tx2">The “Burner Wallet” option needs no extension. Devnet only: its key lives in this browser.</p>
                <Button size="lg" className="mt-6" onClick={() => setVisible(true)}>
                  <Icon name="wallet" className="h-[22px] w-[22px]" />
                  Connect wallet
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* art: popped capsule, floating coins */}
        <div
          aria-hidden={!landed}
          className="relative hidden h-[760px] overflow-hidden rounded-stage lg:block"
          style={{
            background:
              "radial-gradient(closest-side at 50% 58%,rgba(255,61,154,.16),rgba(255,61,154,0) 70%),radial-gradient(closest-side at 64% 48%,rgba(43,228,255,.10),rgba(43,228,255,0) 80%),var(--color-stage)",
          }}
        >
          {landed && (
            <div role="status" className="absolute top-7 right-7 z-[3] flex w-[340px] items-center gap-3.5 rounded-toast bg-[rgba(29,23,41,.96)] py-3.5 pr-[18px] pl-3.5 shadow-float">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#1E2A1A] text-new">
                <Icon name="check" className="h-5 w-5" />
              </span>
              <p className="min-w-0">
                <b className="block text-base leading-[1.3] font-extrabold">{landed.title}</b>
                <span className="mt-0.5 block text-sm leading-[1.35] text-tx2">
                  Landed in {shortAddr(addr)}
                  {landed.sig && (
                    <>
                      {" · "}
                      <ExtLink href={explorerTx(landed.sig)}>View tx</ExtLink>
                    </>
                  )}
                </span>
              </p>
            </div>
          )}
          <div className="absolute top-1/2 left-1/2 h-[760px] w-[600px] -translate-x-1/2 -translate-y-1/2">
            {[
              { l: 150, t: 140, s: 64, label: "USDC", c: "text-common", d: "-2.2s" },
              { l: 318, t: 160, s: 92, label: "USDC", c: "text-common", d: "-1.4s" },
              { l: 200, t: 236, s: 112, label: "SOL", c: "text-[#B9A6FF]", d: "0s" },
              { l: 110, t: 300, s: 56, label: "SOL", c: "text-[#B9A6FF]", d: "-.7s" },
            ].map((c, i) => (
              <Coin
                key={i}
                label={c.label}
                size={c.s}
                className={cx("absolute border-[3px] motion-safe:animate-bob", c.c)}
                style={{ left: c.l, top: c.t, animationDelay: c.d }}
              />
            ))}
            <PoppedCapsule tier={0} className="absolute top-[300px] left-[68px] w-[480px]" />
          </div>
          <p className="absolute right-0 bottom-10 left-0 px-6 text-center text-[15px] text-tx2">
            {wallet.connected && assets.data ? (
              <>
                You hold <b className="text-tx">{solBal} SOL</b> · <b className="text-tx">{usdcBal} tUSDC</b> · <b className="text-tx">{nfts.length} NFTs</b>
              </>
            ) : (
              "Test coins drop straight into your wallet"
            )}
          </p>
        </div>
      </section>

      <section aria-label="Faucet rules" className="grid gap-4 pt-16 md:grid-cols-3 md:gap-6 md:pt-24">
        {[
          {
            icon: <Icon name="clock" className="h-6 w-6 text-tx2" />,
            t: "Airdrops are rationed",
            p: (
              <>
                Solana&apos;s devnet faucet rate-limits SOL. If it says no, try <ExtLink href="https://faucet.solana.com">faucet.solana.com</ExtLink>.
              </>
            ),
          },
          { icon: <Icon name="shield-check" className="h-6 w-6 text-tx2" />, t: "Devnet only", p: "Same machines, same VRF, fake money. Perfect for trying a ×10 without the sweat." },
          {
            icon: (
              <svg viewBox="0 0 24 24" className="h-6 w-6 text-tx2" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M13 3L5 13.5h6L10 21l8-10.5h-6L13 3z" />
              </svg>
            ),
            t: "Out of SOL?",
            p: "Pulls are gasless in the rollup. You only need SOL to buy credits and collect.",
          },
        ].map((r) => (
          <div key={r.t} className="rounded-panel bg-s1 p-6 sm:p-7">
            {r.icon}
            <h3 className="d mt-4 text-2xl font-bold">{r.t}</h3>
            <p className="mt-1.5 text-base text-tx2">{r.p}</p>
          </div>
        ))}
      </section>

      {wallet.connected && (
        <section aria-label="Capsule Critters" className="pt-16 md:pt-24">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="d text-[clamp(28px,5vw,40px)] leading-[1.05] font-extrabold tracking-[-0.022em]">Pick your Critters</h2>
              <p className="mt-2 max-w-[560px] text-base text-tx2">Test NFTs to stock a machine with. Tap a few, then mint them in one go.</p>
            </div>
            <Button
              variant="secondary"
              disabled={!picked.length || !!busy}
              loading={busy === "nfts"}
              onClick={() =>
                void guard("nfts", async () => {
                  for (const id of picked) await mintCritter(CRITTERS.find((c) => c.id === id)!);
                  setPicked([]);
                })
              }
            >
              {picked.length ? `Mint ${picked.length} selected` : "Select Critters to mint"}
            </Button>
          </div>
          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {CRITTERS.map((c) => {
              const on = picked.includes(c.id);
              const r = RARITY_INDEX[c.rarity];
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))}
                  className={cx("group rounded-card p-2 text-left transition-colors", on ? "bg-s2" : "hover:bg-s1")}
                >
                  <span className={cx("relative block aspect-square overflow-hidden rounded-[18px] bg-shot", on && "shadow-[inset_0_0_0_2px_var(--color-tx)]")}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/critters/${c.id}.webp`} alt="" className="h-full w-full object-contain p-2 transition-transform duration-200 group-hover:scale-[1.03]" />
                    {on && (
                      <span className="absolute top-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-tx text-on-light">
                        <Icon name="check" className="h-4 w-4" />
                      </span>
                    )}
                  </span>
                  <span className="mt-2.5 block truncate px-1 text-[15px] font-bold">{c.name}</span>
                  <span className="block px-1 text-[13px] font-bold" style={{ color: TIER_COLORS[r] }}>
                    {TIER_NAMES[r]}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-5 text-sm text-tx3">
            Each Critter is a classic Metaplex NFT whose metadata is served by this site at /api/nft/&lt;id&gt;. Wallets and explorers only show the image when the site is on a public URL.
          </p>
        </section>
      )}
    </div>
  );
}
