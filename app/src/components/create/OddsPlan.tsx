import { KIND, ODDS, prizeOdds, type OddsMachine } from "@lootcade/sdk";
import { Icon } from "@/components/ui/icons";
import { TIER_COLORS, TIER_NAMES, TIER_TEXT } from "@/components/ui/primitives";
import { pct } from "@/lib/format";
import type { PrizeDisplay } from "@/lib/prizes";
import { PrizeTile, UnitInput } from "./controls";

export type WizardPrize = PrizeDisplay & { symbol: string };

/**
 * "Odds per play" table for the draft (design `.ot`): tier split bar, one row per prize (legendary first),
 * then the "no prize" row. FIXED mode: the per-play % is editable here too.
 */
export function OddsPlan({
  machine,
  prizes,
  oddsPct,
  onOddsPct,
}: {
  machine: OddsMachine;
  prizes: WizardPrize[];
  oddsPct: string[];
  onOddsPct?: (index: number, v: string) => void;
}) {
  const odds = prizeOdds(machine, null);
  const fixed = machine.oddsMode === ODDS.FIXED;
  const clawBox = machine.kind === KIND.CLAW && !fixed;
  const lose = Math.max(0, 1 - odds.reduce((a, o) => a + o.perPull, 0));
  const order = prizes.map((p, i) => i).sort((a, b) => prizes[b].rarity - prizes[a].rarity || a - b);
  const byTier = [3, 2, 1, 0].map((t) => ({ t, p: odds.filter((o) => prizes[o.index]?.rarity === t).reduce((a, o) => a + o.perPull, 0) }));
  const cols = fixed ? "grid-cols-[40px_1fr_56px_112px] sm:grid-cols-[44px_1fr_84px_120px]" : clawBox ? "grid-cols-[40px_1fr_64px_64px] sm:grid-cols-[44px_1fr_84px_92px_92px]" : "grid-cols-[40px_1fr_56px_72px] sm:grid-cols-[44px_1fr_84px_92px]";

  return (
    <div>
      <div className="mt-5 flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label="Chance per play by tier">
        {byTier.map(({ t, p }) => (p > 0 ? <i key={t} className="block h-full" style={{ width: `${p * 100}%`, background: TIER_COLORS[t] }} /> : null))}
        {lose > 0 && <i className="block h-full bg-line-strong" style={{ width: `${lose * 100}%` }} />}
      </div>
      <div className="mt-4 text-sm">
        <div className={`grid items-center gap-2.5 pb-2 text-[13px] font-semibold text-tx3 sm:gap-3.5 ${cols}`}>
          <span />
          <span>Prize</span>
          <span className="text-right">In box</span>
          {clawBox && <span className="hidden text-right sm:block">If caught</span>}
          <span className="text-right">{fixed ? "Chance" : "Per play"}</span>
        </div>
        <ul>
          {order.map((i) => {
            const p = prizes[i];
            const o = odds[i];
            const qty = machine.prizes[i]?.totalQty ?? 0;
            return (
              <li key={i} className={`grid min-h-[60px] items-center gap-2.5 border-t border-line sm:gap-3.5 ${cols}`}>
                <PrizeTile image={p.image} symbol={p.symbol} color={TIER_COLORS[p.rarity]} />
                <span className="min-w-0">
                  <small className={`block text-[13px] leading-tight font-bold ${TIER_TEXT[p.rarity]}`}>{TIER_NAMES[p.rarity]}</small>
                  <b className="block truncate text-[15px] leading-snug font-bold sm:text-base">{p.label}</b>
                </span>
                <span className="text-right text-base font-bold text-tx2">{qty}</span>
                {clawBox && <span className="hidden text-right text-base font-bold text-tx2 sm:block">{pct(o?.ifCaught ?? 0)}</span>}
                {fixed && onOddsPct ? (
                  <UnitInput
                    label={`Chance for ${p.label} (%)`}
                    unit="%"
                    value={oddsPct[i] ?? ""}
                    onChange={(v) => onOddsPct(i, v)}
                    className="justify-end px-3"
                    inputClassName="w-12"
                  />
                ) : (
                  <span className="text-right text-base font-bold">{pct(o?.perPull ?? 0)}</span>
                )}
              </li>
            );
          })}
          {(fixed || clawBox) && (
          <li className={`grid min-h-[60px] items-center gap-2.5 border-t border-line sm:gap-3.5 ${cols}`}>
            <span className="flex h-10 w-10 items-center justify-center rounded-sm bg-s2 text-tx3">
              <Icon name="close" className="h-4 w-4" />
            </span>
            <span className="min-w-0 text-[15px] font-bold text-tx2 sm:text-base">{clawBox ? "Slip, no prize" : "No prize"}</span>
            <span />
            {clawBox && <span className="hidden sm:block" />}
            <span className="text-right text-base font-bold text-tx2">{pct(lose)}</span>
          </li>
          )}
        </ul>
      </div>
      <p className="mt-3.5 flex gap-2.5 text-sm text-tx2">
        <Icon name="info" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-tx3" />
        <span>
          {fixed
            ? "Each prize keeps its chance while it's in stock; once it's gone, its share becomes “no prize”."
            : clawBox
              ? "Right now, with a full box. Players see these live odds before they pay."
              : "Every pull wins something. Odds follow what's left, so they shift after each pull."}{" "}
          Rolled by MagicBlock VRF.
        </span>
      </p>
    </div>
  );
}
