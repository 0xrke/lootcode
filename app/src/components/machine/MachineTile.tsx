import Link from "next/link";
import { KIND, type MachineAccount, type MachineStateAccount } from "@lootcade/sdk";
import { MachineThumb } from "@/components/explore/MachineThumb";
import { preloadMachine } from "@/components/machines";
import { stock, tileBadge, pulls } from "@/components/explore/explore";
import { machineVars } from "@/components/ui/machineColor";
import { Badge, ProgressBar } from "@/components/ui/primitives";
import { shortAddr } from "@/lib/format";
import type { MintInfo } from "@/lib/mints";
import { describePrizes, formatPrice, headlinePrize } from "@/lib/prizes";
import { machineStatus } from "@/lib/machineStatus";

/** Explore card (design `a.card`): no box, a 3:4 image tile + text on the page. */
export function MachineTile({
  machine,
  state,
  infos,
}: {
  machine: MachineAccount;
  state: MachineStateAccount | null;
  infos: Record<string, MintInfo>;
}) {
  const prizes = describePrizes(machine, infos);
  const head = headlinePrize(machine, prizes);
  const price = formatPrice(machine, infos);
  const { remaining, total } = stock(machine, state);
  const st = machineStatus(machine, state);
  const badge = tileBadge(machine, state);
  const claw = machine.kind === KIND.CLAW;
  const type = claw ? "Claw" : "Gacha";

  return (
    <Link
      href={`/m/${machine.address.toBase58()}`}
      className="group block min-w-0 rounded-card"
      style={machineVars(machine.styleDecoded)}
      // warm the 3D bundle of this machine kind before the click
      onPointerEnter={() => preloadMachine(claw ? 1 : 0)}
      onFocus={() => preloadMachine(claw ? 1 : 0)}
    >
      <div className="transition-transform duration-[240ms] ease-out-soft group-hover:-translate-y-1 motion-reduce:transform-none">
        <MachineThumb machine={machine} closed={st.closed}>
          {badge && (
            <Badge overlay color={badge.color} className="absolute top-4 left-4 z-10">
              {badge.label}
            </Badge>
          )}
          {st.closed && (
            <div className="absolute inset-x-0 top-[43%] z-10 px-4 text-center">
              <p className="d text-[30px] leading-tight font-bold">{st.label === "Sold out" ? (claw ? "All grabbed" : "All popped") : "Machine closed"}</p>
              <span className="mt-1 block text-[15px] text-tx2">
                {pulls(state).toLocaleString("en-US")} {claw ? "plays" : "pulls"} · {total.toLocaleString("en-US")} prizes
              </span>
            </div>
          )}
        </MachineThumb>
      </div>
      <div className="mt-5 flex items-baseline justify-between gap-4">
        <h3 className="d min-w-0 truncate text-[clamp(22px,2vw,27px)] leading-[1.15] font-bold tracking-[-0.015em]">{machine.name}</h3>
        <span className="text-[18px] font-extrabold whitespace-nowrap">
          {price.amount} {price.symbol} <small className="text-sm font-semibold text-tx3">/ {claw ? "play" : "pull"}</small>
        </span>
      </div>
      <p className="mt-1 truncate text-[15px] text-tx2">
        {type}
        {head && (
          <>
            {" "}
            · top prize <b className="font-bold text-tx">{head.short}</b>
          </>
        )}{" "}
        · <span className="mono">{shortAddr(machine.creator)}</span>
      </p>
      <div className="mt-4 flex items-center gap-4">
        <ProgressBar value={remaining} max={total} label={`${remaining} of ${total} prizes left`} className="flex-1" />
        <span className="text-sm font-semibold whitespace-nowrap text-tx2">
          <b className="font-bold text-tx">{remaining.toLocaleString("en-US")}</b> / {total.toLocaleString("en-US")} left
        </span>
      </div>
    </Link>
  );
}

/** Loading placeholder with the card's footprint. */
export function MachineTileSkeleton() {
  return (
    <div aria-hidden className="min-w-0">
      <div className="skeleton aspect-[3/4] rounded-card" />
      <div className="skeleton mt-5 h-7 w-2/3 rounded-lg" />
      <div className="skeleton mt-2 h-5 w-5/6 rounded-lg" />
      <div className="skeleton mt-5 h-1 w-full rounded-full" />
    </div>
  );
}
