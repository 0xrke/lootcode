"use client";

import Link from "next/link";
import type { KeyboardEvent, ReactNode } from "react";
import { KIND, LOSE, MAX_PULLS_PER_REQUEST, type SessionAccount } from "@lootcade/sdk";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { Icon } from "@/components/ui/icons";
import { Button, Spinner, TIER_COLORS } from "@/components/ui/primitives";
import { explorerTx, formatUnits, pct } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import type { PlayStep, PullRecord } from "@/hooks/usePlay";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export const QTY_OPTIONS = [1, 5, 10] as const;

export interface PlayPanelProps {
  kind: number;
  connected: boolean;
  playable: boolean;
  /** Why the machine does not take pulls ("Sold out", "Ended", "Draft"), when !playable. */
  statusLabel: string;
  price: bigint;
  decimals: number;
  symbol: string;
  ev: number;
  rtp: number;
  /** Claw + box: grip probability (0..1). */
  grip: number | null;
  session: SessionAccount | null;
  /** GACHA: the session as the page shows it (pre-result while a capsule animates): drives "Turn 2 of 5". */
  shownSession?: SessionAccount | null;
  creditsLeft: number;
  /** Pulls of the round in flight (0 = none; n > 1 = "Turn all"). */
  inFlight?: number;
  /** Unclaimed wins of the active session (as of the last finished animation). */
  unclaimed: number;
  busy: string | null;
  step: PlayStep;
  phase: string;
  history: PullRecord[];
  prizes: PrizeDisplay[];
  qty: number;
  onQty: (n: number) => void;
  /** GACHA: buy(qty) (credits only, no turn) · CLAW: playRound(qty) (buys when needed, then steer). */
  onPlay: (n: number) => void;
  /** GACHA: one prepaid turn of the crank. */
  onTurn?: () => void;
  /** GACHA: every credit left (≤ 10) in one request. */
  onTurnAll?: () => void;
  onCollect: () => void;
  collecting: boolean;
}

/** Credits a click on the CTA will use: prepaid ones first (no popup), else a fresh buy of `qty`. */
export function plannedPull(p: { creditsLeft: number; qty: number }) {
  if (p.creditsLeft > 0)
    return {
      n: Math.min(p.qty, p.creditsLeft, MAX_PULLS_PER_REQUEST),
      prepaid: true,
    };
  return { n: p.qty, prepaid: false };
}

/**
 * The one pink button. Paying only buys credits; every round is launched by the player:
 * CLAW "Play ×N · price" (buy, then steer + DROP) / "Next round (3 left)" · GACHA "Buy N pulls · price" / "Turn the crank (3 left)".
 */
export function ctaLabel(p: Pick<PlayPanelProps, "kind" | "creditsLeft" | "qty" | "price" | "decimals" | "symbol">): string {
  const claw = p.kind === KIND.CLAW;
  const { n, prepaid } = plannedPull(p);
  const cost = `${formatUnits(p.price * BigInt(n), p.decimals)} ${p.symbol}`;
  if (claw) return prepaid ? `Next round (${p.creditsLeft} left)` : `Play ×${n} · ${cost}`;
  return prepaid ? `Turn the crank (${p.creditsLeft} left)` : `Buy ${n} pull${n === 1 ? "" : "s"} · ${cost}`;
}

/** GACHA secondary action: the credits left in one request (≤ MAX_PULLS_PER_REQUEST). */
export function turnAllLabel(left: number): string {
  return left > MAX_PULLS_PER_REQUEST ? `Turn ${MAX_PULLS_PER_REQUEST} at once (${left} left)` : `Turn all (${left} left)`;
}

export const STEP_LABEL: Record<Exclude<PlayStep, null>, [string, string]> = {
  confirm: ["Confirm in wallet…", "Approve 1 transaction: it buys your credits and opens a session"],
  delegating: ["Opening session…", "Moving your session into the MagicBlock Ephemeral Rollup"],
  rolling: ["Rolling…", "Waiting for MagicBlock VRF · no popup, no fee"],
  revealing: ["Popping…", "Here it comes"],
  steering: ["Steer the claw, then DROP!", "Arrows / WASD or the stick to steer · Space or DROP to drop"],
};

export function PlayPanel(p: PlayPanelProps) {
  const { setVisible } = useWalletModal();
  const claw = p.kind === KIND.CLAW;
  const working = !!p.busy || p.collecting;
  const steering = claw && p.phase === "ready";
  const priceStr = formatUnits(p.price, p.decimals);
  const showCredits = p.connected && !!p.session && p.creditsLeft > 0;
  const step = steering ? "steering" : p.step;
  /** GACHA with prepaid credits: the player turns the crank (no qty choice, no popup). */
  const crank = !claw && p.playable && showCredits;
  const buying = step === "confirm" || step === "delegating";
  const prog = !claw && p.connected && p.playable && !buying ? turnProgress(p.shownSession ?? p.session, p.inFlight ?? 0, p.creditsLeft) : null;

  let cta: ReactNode;
  if (!p.connected) {
    cta = (
      <Button size="xl" arrow onClick={() => setVisible(true)}>
        Connect wallet to play
      </Button>
    );
  } else if (!p.playable) {
    cta = (
      <Button size="xl" disabled>
        {p.statusLabel === "Draft" ? "Not live yet" : p.statusLabel === "Sold out" ? "Sold out" : "This machine has ended"}
      </Button>
    );
  } else if (steering) {
    cta = (
      <Button size="xl" disabled>
        Steer the claw, then DROP!
      </Button>
    );
  } else if (working && step) {
    cta = (
      <Button size="xl" disabled aria-busy className="!text-tx2">
        <Spinner />
        {STEP_LABEL[step][0]}
      </Button>
    );
  } else {
    cta = (
      <>
        <Button size="xl" arrow disabled={working} onClick={() => (crank ? p.onTurn?.() : p.onPlay(p.qty))} data-testid="play-cta">
          {ctaLabel(p)}
        </Button>
        {crank && p.creditsLeft > 1 && p.onTurnAll && (
          <Button variant="secondary" className="mt-2.5 h-12 w-full" disabled={working} onClick={p.onTurnAll} data-testid="turn-all">
            {turnAllLabel(p.creditsLeft)}
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="rounded-panel bg-s1 p-5 sm:p-6" data-testid="play-card">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2.5">
          <b className="d text-[clamp(34px,8vw,44px)] leading-none font-extrabold tracking-[-0.02em] whitespace-nowrap">
            {priceStr} {p.symbol}
          </b>
          <span className="text-base font-semibold whitespace-nowrap text-tx2">per {claw ? "play" : "pull"}</span>
        </p>
        {showCredits ? (
          <p className="flex shrink-0 flex-col items-end text-right" data-testid="credits">
            <span className="order-2 text-sm text-tx2">credits left</span>
            <span className="d order-1 text-[28px] leading-none font-extrabold">{p.creditsLeft}</span>
            <span className="sr-only"> prepaid, no popup per {claw ? "round" : "pull"}</span>
          </p>
        ) : (
          <p className="shrink-0 text-right max-sm:text-left">
            <b className="block text-lg font-extrabold whitespace-nowrap sm:text-xl">
              EV {formatUnits(BigInt(Math.round(p.ev)), p.decimals, p.ev < 10 ** p.decimals ? 3 : 2)} {p.symbol}
            </b>
            <span className="text-sm text-tx2">
              {p.grip != null ? `Grip ${pct(p.grip, 0)} · ` : ""}RTP {pct(p.rtp, 0)}
            </span>
          </p>
        )}
      </div>

      {prog ? (
        <TurnProgress {...prog} />
      ) : (
        !showCredits &&
        p.playable && (
          <div
            role="radiogroup"
            aria-label={claw ? "Number of plays" : "Number of pulls"}
            className="mt-[22px] grid grid-cols-3 gap-2"
            onKeyDown={(e) => qtyKeys(e, p)}
          >
            {QTY_OPTIONS.map((n) => {
              const on = p.qty === n;
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  tabIndex={on ? 0 : -1}
                  disabled={working || steering}
                  onClick={() => p.onQty(n)}
                  className={cx(
                    "flex h-[52px] items-center justify-center rounded-full text-lg font-extrabold transition-colors disabled:cursor-not-allowed",
                    on ? "bg-tx text-on-light" : "bg-s2 text-tx hover:bg-s3 disabled:text-tx3",
                  )}
                >
                  ×{n}
                </button>
              );
            })}
          </div>
        )
      )}

      <div className="mt-4">{cta}</div>

      <p
        className={cx("mt-3.5 flex items-center justify-center gap-2 text-center text-sm text-tx2", step && working && "text-tx")}
        aria-live="off"
        data-testid="play-status"
      >
        {step && (working || steering) ? (
          <>
            {step !== "steering" && <span className="live pulse" aria-hidden />}
            {STEP_LABEL[step][1]}
          </>
        ) : !p.connected ? (
          <span>
            No wallet? Pick <b className="text-tx">Burner Wallet</b>, then grab test tokens on the{" "}
            <Link href="/faucet" className="font-bold text-tx underline decoration-tx/35 underline-offset-[3px]">
              Faucet
            </Link>
            .
          </span>
        ) : crank ? (
          <>
            <Icon name="shield-check" className="h-[18px] w-[18px] shrink-0 text-cyan" />
            <span>
              Drag the crank<span className="[@media(pointer:coarse)]:hidden"> or press Space</span> · no popup, result in ~1 s
            </span>
          </>
        ) : (
          <>
            <Icon name="shield-check" className="h-[18px] w-[18px] shrink-0 text-cyan" />
            {showCredits
              ? "Prepaid: rounds need no popup · result in ~1 s via MagicBlock VRF"
              : claw
                ? "Loot escrowed · result in ~1 s via MagicBlock VRF"
                : "Loot escrowed · each turn rolled by MagicBlock VRF in ~1 s"}
          </>
        )}
      </p>

      {p.connected && p.session && !p.busy && !steering && (
        <div className="mt-5 border-t border-line pt-5">
          <Button variant="secondary" className="h-12 w-full" disabled={working || steering} loading={p.collecting} onClick={p.onCollect}>
            Collect prizes
            {p.unclaimed || p.creditsLeft ? (
              <span className="font-semibold text-tx2">
                ·{" "}
                {[
                  p.unclaimed ? `${p.unclaimed} prize${p.unclaimed === 1 ? "" : "s"}` : "",
                  p.creditsLeft ? `${p.creditsLeft} credit${p.creditsLeft === 1 ? "" : "s"} back` : "",
                ]
                  .filter(Boolean)
                  .join(" + ")}
              </span>
            ) : null}
          </Button>
          <p className="mt-2 text-center text-[13px] text-tx3">One signature · prizes go to your wallet · unused credits are refunded</p>
        </div>
      )}

      {p.history.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold text-tx2">Your results</h3>
          <ul className="mt-2 space-y-2">
            {p.history.map((h) => (
              <li key={h.erSig} className="flex items-start gap-3">
                <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {h.codes.map((c, i) =>
                    c === LOSE ? (
                      <span key={i} className="inline-flex h-7 items-center rounded-full bg-s2 px-2.5 text-[13px] font-semibold text-tx3">
                        no prize
                      </span>
                    ) : (
                      <span
                        key={i}
                        className="inline-flex h-7 max-w-full items-center gap-1.5 truncate rounded-full bg-s2 px-2.5 text-[13px] font-bold"
                        style={{ color: TIER_COLORS[p.prizes[c]?.rarity ?? 0] }}
                      >
                        {p.prizes[c]?.label ?? `#${c}`}
                      </span>
                    ),
                  )}
                  {h.codes.length === 0 && <span className="text-[13px] text-tx3">sold out: credit kept for refund</span>}
                </div>
                <a
                  href={explorerTx(h.erSig, "er")}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 shrink-0 text-[13px] font-semibold text-tx2 underline decoration-tx3/50 underline-offset-[3px] hover:text-tx"
                >
                  tx
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

interface Progress {
  total: number;
  done: number;
  inFlight: number;
  label: string;
}

/** GACHA "Turn 2 of 5": shown while the session has credits left or one of its turns is running. */
export function turnProgress(s: SessionAccount | null | undefined, inFlight: number, left: number): Progress | null {
  if (!s || s.credits < 1 || (left <= 0 && inFlight <= 0)) return null;
  const total = s.credits;
  const done = Math.min(s.used, total);
  const cur = Math.min(total, done + 1);
  const last = Math.min(total, done + Math.max(1, inFlight));
  const label = total === 1 ? (inFlight ? "Your pull" : "1 pull ready") : last > cur ? `Turns ${cur}–${last} of ${total}` : `Turn ${cur} of ${total}`;
  return { total, done, inFlight, label };
}

function TurnProgress({ total, done, inFlight, label }: Progress) {
  return (
    <div className="mt-[22px] flex h-[52px] items-center justify-between gap-4 rounded-full bg-s2 pr-5 pl-6" data-testid="turn-progress">
      <b className="text-[17px] font-extrabold whitespace-nowrap">{label}</b>
      {total <= MAX_PULLS_PER_REQUEST && (
        <span aria-hidden className="flex items-center gap-1.5">
          {Array.from({ length: total }, (_, i) => (
            <i
              key={i}
              className={cx(
                "h-2.5 w-2.5 rounded-full",
                i < done ? "bg-tx" : i < done + inFlight ? "animate-pulse bg-pink-text" : i === done ? "bg-tx2/45 ring-2 ring-tx2/70" : "bg-track",
              )}
            />
          ))}
        </span>
      )}
    </div>
  );
}

function qtyKeys(e: KeyboardEvent, p: PlayPanelProps) {
  const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!dir) return;
  e.preventDefault();
  const i = QTY_OPTIONS.indexOf(p.qty as (typeof QTY_OPTIONS)[number]);
  const next = QTY_OPTIONS[(i + dir + QTY_OPTIONS.length) % QTY_OPTIONS.length];
  p.onQty(next);
  const group = e.currentTarget as HTMLElement;
  requestAnimationFrame(() => group.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
}
