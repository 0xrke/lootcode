import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icons";
import { TIER_COLORS } from "@/components/ui/primitives";

/* "How odds work": the two odds modes, the randomness and the escrow, in four short panels. Illustrations are diagrams, not data. */

function BoxDiagram() {
  // 4 rows × 10: popped capsules first (outlined), then the rest by tier
  const tiers = [3, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const popped = 12;
  return (
    <div aria-hidden className="grid grid-cols-10 gap-1.5">
      {Array.from({ length: popped }, (_, i) => (
        <span key={`p${i}`} className="aspect-square rounded-full shadow-[inset_0_0_0_2px_#3A3050]" />
      ))}
      {tiers.map((t, i) => (
        <span key={i} className={`aspect-square rounded-full ${t === 3 ? "shadow-jackpot" : ""}`} style={{ background: TIER_COLORS[t] }} />
      ))}
    </div>
  );
}

function FixedDiagram() {
  const parts: [string, number][] = [
    [TIER_COLORS[0], 46],
    [TIER_COLORS[1], 18],
    [TIER_COLORS[2], 6],
    [TIER_COLORS[3], 2],
    ["#2B2340", 28],
  ];
  return (
    <div aria-hidden>
      <div className="flex h-3 gap-1">
        {parts.map(([c, w], i) => (
          <span key={i} className="h-full rounded-full" style={{ width: `${w}%`, background: c }} />
        ))}
      </div>
      <div className="mt-3 flex justify-between text-[13px] text-tx3">
        <span>prize tiers, fixed %</span>
        <span>no prize</span>
      </div>
    </div>
  );
}

function Item({ title, children, art }: { title: string; children: ReactNode; art: ReactNode }) {
  return (
    <li className="flex flex-col rounded-panel bg-s1 p-7">
      <div className="flex h-[84px] items-center">{art}</div>
      <h3 className="d mt-6 text-[22px] leading-tight font-bold tracking-[-0.02em]">{title}</h3>
      <p className="mt-2 text-[15px] leading-relaxed text-tx2">{children}</p>
    </li>
  );
}

function IconArt({ name, color }: { name: "shield-check" | "sparkle"; color: string }) {
  return (
    <span className="grid h-14 w-14 place-items-center rounded-full bg-s2" style={{ color }}>
      <Icon name={name} className="h-7 w-7" />
    </span>
  );
}

export function OddsExplainer() {
  return (
    <section id="how-odds-work" aria-labelledby="how-odds-work-h" className="wrap scroll-mt-8 pt-[72px] md:pt-[120px]">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
        <h2 id="how-odds-work-h" className="d text-[clamp(32px,4.5vw,48px)] leading-[1.05] font-extrabold tracking-[-0.024em]">
          How odds work
        </h2>
        <p className="text-[16px] text-tx2 md:text-[18px]">Every machine shows its odds before you pay.</p>
      </div>
      <ul className="mt-10 grid gap-6 md:grid-cols-2 xl:grid-cols-4">
        <Item title="Box odds: every capsule counted" art={<div className="w-full max-w-[260px]"><BoxDiagram /></div>}>
          The machine holds a fixed set of prizes. Your chance of a tier is what&apos;s left of it divided by everything left, so odds shift
          after every pull until the box is empty.
        </Item>
        <Item title="Fixed odds: set percentages" art={<div className="w-full max-w-[260px]"><FixedDiagram /></div>}>
          Each tier has a fixed chance set by the creator. The rest of the roll is no prize. Odds stay the same until a tier&apos;s stock runs
          out.
        </Item>
        <Item title="Rolled by MagicBlock VRF" art={<IconArt name="sparkle" color="var(--color-tx)" />}>
          Each pull asks MagicBlock&apos;s verifiable random function for a number inside an Ephemeral Rollup. Nobody, the creator included, can
          pick or replay the result, and anyone can check it on-chain.
        </Item>
        <Item title="Loot locked in escrow" art={<IconArt name="shield-check" color="var(--color-cyan)" />}>
          Prizes sit in the machine&apos;s on-chain vault before the first pull. The creator can&apos;t take them back until the machine sells out
          or reaches its end date.
        </Item>
      </ul>
    </section>
  );
}
