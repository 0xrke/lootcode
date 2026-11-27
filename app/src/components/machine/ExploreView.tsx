"use client";

import { useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { KIND } from "@lootcade/sdk";
import { CreateBand } from "@/components/explore/CreateBand";
import { Hero } from "@/components/explore/Hero";
import { OddsExplainer } from "@/components/explore/OddsExplainer";
import {
  filterSort,
  heroStats,
  isListed,
  latestWin,
  pickFeatured,
  type SortKey,
  type StatusFilter,
  type TypeFilter,
} from "@/components/explore/explore";
import { Button, Empty, ErrorNote, LinkButton, LiveDot, Pill, Seg } from "@/components/ui/primitives";
import { useMachines } from "@/hooks/useMachines";
import { useMintInfos } from "@/hooks/useMintInfos";
import { HIDDEN_CREATORS } from "@/lib/env";
import { errorMessage, is429 } from "@/lib/format";
import { machineMints } from "@/lib/prizes";
import { machineStatus } from "@/lib/machineStatus";
import { MachineTile, MachineTileSkeleton } from "./MachineTile";

const SORTS = [
  { value: "popular", label: "Popular" },
  { value: "new", label: "New" },
  { value: "gone", label: "Almost gone" },
] as const satisfies readonly { value: SortKey; label: string }[];

export function ExploreView() {
  const [type, setType] = useState<TypeFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("any");
  const [sort, setSort] = useState<SortKey>("popular");
  const q = useMachines();

  const me = useWallet().publicKey?.toBase58();
  // The grid also shows the connected wallet's own machines; the hero (featured, stats, win toast) stays public.
  const listed = useMemo(() => (q.data ?? []).filter((x) => isListed(x.machine, HIDDEN_CREATORS, me)), [q.data, me]);
  const pub = useMemo(() => listed.filter((x) => isListed(x.machine, HIDDEN_CREATORS)), [listed]);
  const mints = useMemo(() => machineMints(listed.map((x) => x.machine)), [listed]);
  const infos = useMintInfos(mints);

  const featured = useMemo(() => pickFeatured(pub), [pub]);
  const stats = useMemo(() => (q.data ? heroStats(pub) : null), [q.data, pub]);
  const win = useMemo(() => latestWin(pub), [pub]);

  const counts = useMemo(() => {
    let gacha = 0;
    let live = 0;
    for (const x of listed) {
      if (x.machine.kind === KIND.GACHA) gacha++;
      if (machineStatus(x.machine, x.state).playable) live++;
    }
    return { all: listed.length, gacha, claw: listed.length - gacha, live, closed: listed.length - live };
  }, [listed]);
  const visible = useMemo(() => filterSort(listed, type, status, sort), [listed, type, status, sort]);
  const loading = q.loading && !q.data;

  return (
    <div className="pb-2">
      <Hero featured={featured} stats={stats} win={win} infos={infos} loading={loading} />

      <section aria-labelledby="pick-h" className="wrap pt-10 lg:pt-14">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <h2 id="pick-h" className="d text-[clamp(30px,4.5vw,44px)] leading-[1.05] font-extrabold">
            Pick a machine
          </h2>
          <p className="text-[16px] text-tx2">Box odds update live as each machine drains.</p>
        </div>

        <div className="mt-7 flex flex-col gap-3 xl:flex-row xl:items-center">
          <div className="no-scrollbar -mx-4 flex items-center gap-3 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="group" aria-label="Filter machines">
            <Pill on={type === "all"} count={counts.all} onClick={() => setType("all")}>
              All
            </Pill>
            <Pill on={type === "gacha"} count={counts.gacha} onClick={() => setType("gacha")}>
              Gacha
            </Pill>
            <Pill on={type === "claw"} count={counts.claw} onClick={() => setType("claw")}>
              Claw
            </Pill>
            <span aria-hidden className="w-2 shrink-0 sm:w-5" />
            <Pill on={status === "live"} count={counts.live} onClick={() => setStatus(status === "live" ? "any" : "live")}>
              <LiveDot />
              Live
            </Pill>
            <Pill on={status === "closed"} count={counts.closed} onClick={() => setStatus(status === "closed" ? "any" : "closed")}>
              Sold out & ended
            </Pill>
          </div>
          <div className="no-scrollbar -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0 xl:ml-auto">
            <Seg options={SORTS} value={sort} onChange={setSort} label="Sort machines" />
          </div>
        </div>

        {q.error !== undefined && (
          <ErrorNote className="mt-6">
            {is429(q.error) ? "The public devnet RPC is rate-limiting (429). Retrying shortly…" : `Could not load machines: ${errorMessage(q.error)}`}{" "}
            <Button variant="ghost" size="sm" className="ml-2" onClick={q.reload}>
              Retry
            </Button>
          </ErrorNote>
        )}

        {loading ? (
          <div className="mt-10 grid gap-x-6 gap-y-12 md:grid-cols-2 xl:grid-cols-3 xl:gap-x-8 xl:gap-y-16" aria-busy="true" aria-label="Loading machines">
            {Array.from({ length: 6 }, (_, i) => (
              <MachineTileSkeleton key={i} />
            ))}
          </div>
        ) : visible.length === 0 && q.data ? (
          listed.length === 0 ? (
            <Empty className="mt-10" title="No machines yet" action={<LinkButton href="/create">Create the first one</LinkButton>}>
              Be the first to stock a machine with loot.
            </Empty>
          ) : (
            <Empty
              className="mt-10"
              title="Nothing matches"
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setType("all");
                    setStatus("any");
                  }}
                >
                  Show all machines
                </Button>
              }
            >
              No {status === "live" ? "live " : status === "closed" ? "sold-out or ended " : ""}
              {type === "all" ? "machines" : `${type} machines`} right now.
            </Empty>
          )
        ) : (
          <div className="mx-auto mt-10 grid max-w-[480px] gap-x-6 gap-y-12 md:max-w-none md:grid-cols-2 xl:grid-cols-3 xl:gap-x-8 xl:gap-y-16">
            {visible.map(({ machine, state }) => (
              <MachineTile key={machine.address.toBase58()} machine={machine} state={state} infos={infos} />
            ))}
          </div>
        )}
      </section>

      <OddsExplainer />
      <CreateBand />
    </div>
  );
}
