import { KIND, ODDS, prizeOdds, machineEV, type OddsMachine, type OddsState } from "@lootcade/sdk";
import { TIER_NAMES, TIER_TEXT, TierDot } from "@/components/ui/primitives";
import { pct } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import { fmtAmount, groupLabel, isBox, isClaw, seeded, stockOf, stockNoun, tierGroups } from "./machineMath";
import { TierIcon } from "./PrizeArt";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ------------------------------------------------------------------------------------------------
 * "What's inside": compact tier list for the machine page's right column (design `.tiers`).
 * ---------------------------------------------------------------------------------------------- */
export function TierList({ machine, state, prizes }: { machine: OddsMachine; state: OddsState | null; prizes: PrizeDisplay[] }) {
  const groups = tierGroups(machine, state, prizes);
  const fixed = machine.oddsMode === ODDS.FIXED;
  const lose = Math.max(0, 1 - groups.reduce((a, g) => a + g.odds, 0));
  return (
    <div data-testid="tier-list">
      <p className="flex justify-between px-1 pb-2 text-sm font-semibold text-tx2">
        <span>What&apos;s inside</span>
        <span>{fixed ? "left · odds" : "left · odds now"}</span>
      </p>
      <ul>
        {groups.map((g) => {
          const gone = !!state && g.left === 0;
          return (
            <li
              key={g.rarity}
              className={cx("grid h-14 grid-cols-[44px_minmax(0,1fr)_auto_64px] items-center gap-3 px-1 sm:grid-cols-[44px_minmax(0,1fr)_76px_72px] sm:gap-3.5 [&+li]:border-t [&+li]:border-line", gone && "opacity-45")}
            >
              <TierIcon prize={g.lead} />
              <p className="min-w-0">
                <small className={cx("block text-[13px] leading-[1.2] font-bold", TIER_TEXT[g.rarity])}>{TIER_NAMES[g.rarity]}</small>
                <b className={cx("block truncate text-base leading-[1.35] font-bold", g.rarity === 3 && "text-jackpot")}>{groupLabel(g, prizes)}</b>
              </p>
              <p className="text-right text-base font-bold whitespace-nowrap">
                {g.left} <small className="text-[13px] font-semibold text-tx3">/ {g.total}</small>
              </p>
              <p className="text-right text-base font-bold text-tx2">{pct(gone ? 0 : g.odds)}</p>
            </li>
          );
        })}
        {(fixed || isClaw(machine)) && (
          <li className="grid h-14 grid-cols-[44px_minmax(0,1fr)_64px] items-center gap-3 border-t border-line px-1 text-tx3 sm:grid-cols-[44px_minmax(0,1fr)_72px] sm:gap-3.5">
            <span />
            <p className="text-[15px] font-semibold">{isClaw(machine) && !fixed ? "Claw slips" : "No prize"}</p>
            <p className="text-right text-base font-bold">{pct(lose)}</p>
          </li>
        )}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * "Odds & value" section body: box map (box mode) + EV maths.
 * ---------------------------------------------------------------------------------------------- */
const DOT_BG = ["bg-tier-0", "bg-tier-1", "bg-tier-2", "bg-tier-3 shadow-jackpot"] as const;

export function BoxMap({ machine, state, prizes, seed }: { machine: OddsMachine; state: OddsState | null; prizes: PrizeDisplay[]; seed: string }) {
  const groups = tierGroups(machine, state, prizes);
  const { left, total } = stockOf(machine, state);
  const popped = total - left;
  const dots = total <= 400;
  let cells: number[] = [];
  if (dots) {
    const rest: number[] = [];
    for (const g of groups) for (let k = 0; k < g.left; k++) rest.push(g.rarity);
    const rnd = seeded(seed);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    cells = [...Array<number>(popped).fill(-1), ...rest];
  }
  const noun = stockNoun(machine);
  return (
    <div className="rounded-stage bg-s1 p-5 sm:p-10">
      {dots ? (
        <div
          role="img"
          aria-label={`Box map: ${left} of ${total} ${noun} left`}
          className="grid grid-cols-[repeat(20,minmax(0,12px))] gap-[5px] sm:grid-cols-[repeat(20,20px)] sm:gap-2"
        >
          {cells.map((c, i) => (
            <i key={i} className={cx("aspect-square w-full rounded-full", c < 0 ? "shadow-[inset_0_0_0_2px_#3A3050]" : DOT_BG[c])} />
          ))}
        </div>
      ) : (
        <div role="img" aria-label={`${left} of ${total} ${noun} left`} className="flex h-6 w-full overflow-hidden rounded-full bg-track">
          {groups.map((g) => (
            <i key={g.rarity} className={cx("h-full", DOT_BG[g.rarity])} style={{ width: `${(g.left / total) * 100}%` }} />
          ))}
        </div>
      )}
      <div className="mt-7 flex flex-wrap gap-x-[18px] gap-y-2.5 text-[15px] text-tx2">
        {groups.map((g) => (
          <span key={g.rarity} className="flex items-center gap-2">
            <TierDot rarity={g.rarity} size={12} />
            <b className="text-tx">{g.left}</b> {TIER_NAMES[g.rarity]}
          </span>
        ))}
        <span className="flex items-center gap-2">
          <i className="h-3 w-3 rounded-full shadow-[inset_0_0_0_2px_#4A3F63]" />
          <b className="text-tx">{popped}</b> {isClaw(machine) ? "won" : "popped"}
        </span>
      </div>
    </div>
  );
}

export function EvMaths({
  machine,
  state,
  prizes,
  decimals,
  symbol,
  priceLabel,
}: {
  machine: OddsMachine;
  state: OddsState | null;
  prizes: PrizeDisplay[];
  decimals: number;
  symbol: string;
  priceLabel: string;
}) {
  const { ev, rtp, winChance } = machineEV(machine, state);
  const groups = tierGroups(machine, state, prizes);
  const { left } = stockOf(machine, state);
  const box = isBox(machine);
  const unit = 10 ** decimals;
  const claw = isClaw(machine);
  const grip = claw && box ? machine.gripBps / 10_000 : 1;
  return (
    <div className="min-w-0">
      <p className="flex items-baseline gap-3.5">
        <b className="d text-[clamp(56px,12vw,80px)] leading-none font-extrabold tracking-[-0.03em]">{fmtAmount(ev, decimals, 3)}</b>
        <span className="text-[22px] font-extrabold tracking-[-0.01em] sm:text-[28px]">{symbol}</span>
      </p>
      <p className="mt-2.5 text-lg text-tx2">
        back for every {priceLabel} {claw ? "play" : "pull"}, on average · <b className="text-tx">RTP {pct(rtp, 0)}</b>
      </p>
      <ul className="mt-9">
        {groups.map((g) => {
          const one = g.values.length === 1;
          const val = one ? `${fmtAmount(g.values[0], decimals)} ${symbol}` : `avg ${fmtAmount(g.left ? g.ev / Math.max(g.odds, 1e-12) : 0, decimals)} ${symbol}`;
          const x = box ? `${val} × ${g.left} / ${left}${grip < 1 ? ` × grip ${pct(grip, 0)}` : ""}` : `${val} × ${pct(g.odds)}`;
          return (
            <li key={g.rarity} className="grid h-[52px] grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 text-[15px] sm:grid-cols-[120px_minmax(0,1fr)_130px] sm:text-base [&+li]:border-t [&+li]:border-line">
              <span className={TIER_TEXT[g.rarity]}>{TIER_NAMES[g.rarity]}</span>
              <span className="truncate text-tx2">{x}</span>
              <span className="text-right font-bold">{(g.ev / unit).toFixed(3)}</span>
            </li>
          );
        })}
        <li className="grid h-[52px] grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 border-t-2 border-[#3A3050] font-extrabold sm:grid-cols-[120px_minmax(0,1fr)_130px]">
          <span>Per {claw ? "play" : "pull"}</span>
          <span className="font-medium text-tx2">sum of all tiers</span>
          <span className="text-right text-lg whitespace-nowrap">
            {fmtAmount(ev, decimals, 3)} {symbol}
          </span>
        </li>
      </ul>
      <p className="mt-5 text-[15px] text-tx2">
        {box
          ? claw
            ? `The claw holds ${pct(grip, 0)} of the time; then a ball is drawn from what's left. Win chance now ${pct(winChance, 1)}.`
            : "Pull a common and the jackpot odds go up a little. When a tier runs out, its odds drop to zero."
          : `Fixed odds: each prize keeps its chance while in stock; once it's gone its share becomes "no prize". Win chance now ${pct(winChance, 1)}.`}{" "}
        Values are the creator&apos;s declared prize values.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Legacy exports (used by the create wizard's "Player odds" preview). Same props as before.
 * ---------------------------------------------------------------------------------------------- */
export function OddsTable({ machine, state, prizes }: { machine: OddsMachine; state: OddsState | null; prizes: PrizeDisplay[] }) {
  const odds = prizeOdds(machine, state);
  const isClawBox = machine.kind === KIND.CLAW && machine.oddsMode === ODDS.BOX;
  const isFixed = machine.oddsMode === ODDS.FIXED;
  const lose = Math.max(0, 1 - odds.reduce((a, o) => a + o.perPull, 0));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[300px] text-sm">
        <thead>
          <tr className="text-left text-[13px] text-tx2">
            <th className="py-2 pr-2 font-semibold">Prize</th>
            <th className="py-2 pr-2 font-semibold">Tier</th>
            <th className="py-2 pr-2 text-right font-semibold">Left</th>
            <th className="py-2 pr-2 text-right font-semibold">Per pull</th>
            {isClawBox && <th className="py-2 text-right font-semibold">If caught</th>}
          </tr>
        </thead>
        <tbody>
          {machine.prizes.map((p, i) => {
            const d = prizes[i];
            const o = odds[i];
            const left = state ? state.remaining[i] ?? 0 : p.totalQty;
            const r = d?.rarity ?? 0;
            return (
              <tr key={i} className={cx("border-t border-line", left === 0 && "opacity-45")}>
                <td className="py-2 pr-2">
                  <div className="flex items-center gap-2">
                    <TierIcon prize={d} className="h-8 w-8 rounded-lg" />
                    <span className="font-semibold text-tx">{d?.label ?? `#${i}`}</span>
                  </div>
                </td>
                <td className={cx("py-2 pr-2 font-bold", TIER_TEXT[r])}>{TIER_NAMES[r]}</td>
                <td className="py-2 pr-2 text-right font-semibold text-tx2">
                  {left}/{p.totalQty}
                </td>
                <td className="py-2 pr-2 text-right font-bold text-tx">{state && left === 0 ? "Gone" : pct(o?.perPull ?? 0)}</td>
                {isClawBox && <td className="py-2 text-right text-tx2">{pct(o?.ifCaught ?? 0)}</td>}
              </tr>
            );
          })}
          <tr className="border-t border-line text-tx3">
            <td className="py-2 pr-2" colSpan={3}>
              {isFixed ? "Lose" : "No prize"}
            </td>
            <td className="py-2 pr-2 text-right font-bold">{pct(lose)}</td>
            {isClawBox && <td />}
          </tr>
        </tbody>
      </table>
      {isFixed && <p className="mt-2 text-[13px] text-tx3">Fixed odds: each prize keeps its chance while in stock; once a prize is gone, its share becomes Lose.</p>}
      {isClawBox && <p className="mt-2 text-[13px] text-tx3">Claw grip: {pct(machine.gripBps / 10000, 1)} chance the claw holds a ball; then a ball is drawn by remaining stock.</p>}
    </div>
  );
}

export function EvBox({ machine, state, decimals, symbol }: { machine: OddsMachine; state: OddsState | null; decimals: number; symbol: string }) {
  const { ev, rtp, winChance } = machineEV(machine, state);
  return (
    <div className="grid grid-cols-3 gap-2 text-center">
      <MiniStat label="EV / pull" value={`${fmtAmount(ev, decimals)} ${symbol}`} />
      <MiniStat label="RTP" value={pct(rtp, 1)} />
      <MiniStat label="Win chance" value={pct(winChance, 1)} />
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[20px] bg-s2 p-3">
      <div className="text-[13px] font-semibold text-tx2">{label}</div>
      <div className="mt-0.5 text-[15px] font-bold text-tx">{value}</div>
    </div>
  );
}
