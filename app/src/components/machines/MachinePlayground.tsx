"use client";

import { useRef, useState } from "react";
import { MachineCard2D } from "./MachineCard2D";
import { MachineStage } from "./MachineStage";
import { DEFAULT_PALETTE, PREVIEW_STYLE, RARITY_COLORS, RARITY_NAMES } from "./styleUtils";
import type { MachineKind, MachinePhase, MachineStageHandle, MachineStyle, PlayOutcome, PrizeVisual } from "./types";

const PRESETS: { name: string; style: MachineStyle }[] = [
  { name: "Candy", style: PREVIEW_STYLE },
  {
    name: "Midnight",
    style: { version: 1, body: "#27245a", accent: "#ff4fd8", trim: 2, size: 2, led: "#5cf2ff", palette: ["#ff4fd8", "#5cf2ff", "#ffe066", "#8a7dff"], globe: 2 },
  },
  {
    name: "Mint",
    style: { version: 1, body: "#7fd8be", accent: "#ffffff", trim: 3, size: 0, led: "#fff27a", palette: ["#ffadad", "#ffd6a5", "#caffbf", "#9bf6ff", "#bdb2ff"], globe: 0 },
  },
  {
    name: "Retro",
    style: { version: 1, body: "#d7263d", accent: "#f4d35e", trim: 1, size: 3, led: "#ffffff", palette: DEFAULT_PALETTE, globe: 1 },
  },
];

const PRIZES: PrizeVisual[] = [
  { index: 0, label: "0.01 SOL", rarity: 0 },
  { index: 1, label: "5 USDC", rarity: 1 },
  { index: 2, label: "Boba Panda", rarity: 2, image: "/critters/boba-panda.webp" },
  { index: 3, label: "Astro Hamster", rarity: 3, image: "/critters/astro-hamster.webp" },
];

/** Wall clock for the timing log (outside the component: event handlers only). */
const clock = () => performance.now();

function randomOutcome(n: number, loseRate: number): PlayOutcome {
  return {
    results: Array.from({ length: n }, () => ({
      prizeIndex: Math.random() < loseRate ? null : PRIZES[Math.floor(Math.random() * PRIZES.length)].index,
    })),
  };
}

/** Dev playground: both machine kinds + buttons to simulate outcomes. Mount at /dev/machines. */
export function MachinePlayground() {
  const [preset, setPreset] = useState(0);
  const style = PRESETS[preset].style;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-xl font-bold">Machine playground</h1>
        {PRESETS.map((p, i) => (
          <button
            key={p.name}
            type="button"
            onClick={() => setPreset(i)}
            className={`rounded-full border px-3 py-1 text-sm ${i === preset ? "border-tx bg-tx text-on-light" : "border-line-strong"}`}
          >
            {p.name}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <PlaygroundMachine kind={0} style={style} />
        <PlaygroundMachine kind={1} style={style} />
      </div>
      <div className="flex flex-wrap gap-3">
        {PRESETS.map((p) => (
          <div key={p.name} className="flex gap-1 rounded-xl bg-s1 p-2">
            <MachineCard2D kind={0} style={p.style} className="h-28 w-24" />
            <MachineCard2D kind={1} style={p.style} className="h-28 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}

function PlaygroundMachine({ kind, style }: { kind: MachineKind; style: MachineStyle }) {
  const ref = useRef<MachineStageHandle>(null);
  const [phase, setPhase] = useState<MachinePhase>(kind === 1 ? "ready" : "idle");
  const [log, setLog] = useState<string>("");
  // the outcome the next drop / crank turn resolves to (chosen with the buttons); random when unset
  const armed = useRef<number | null | undefined>(undefined);
  const nextOutcome = () => {
    const o = armed.current === undefined ? randomOutcome(1, 0.4).results[0].prizeIndex : armed.current;
    armed.current = undefined;
    return o;
  };

  // claw drop / gacha turn → simulated VRF latency → resolve; the machine reports back via onResult
  const onStart = async () => {
    const t0 = clock();
    setPhase("playing");
    await new Promise((r) => setTimeout(r, 600));
    const r = await ref.current?.resolve({ prizeIndex: nextOutcome() });
    setLog(`${r?.aborted ? "aborted" : r?.prizeIndex == null ? "lose" : PRIZES[r.prizeIndex]?.label} in ${Math.round(clock() - t0)} ms`);
    setPhase(kind === 1 ? "idle" : "ready");
  };

  const arm = (prizeIndex: number | null) => {
    armed.current = prizeIndex;
    setLog(`armed: ${prizeIndex == null ? "lose" : PRIZES[prizeIndex].label} — ${kind === 1 ? "steer and DROP" : "turn the crank"}`);
    setPhase("ready");
  };
  const many = async (n: number) => {
    setPhase("busy");
    await new Promise((r) => setTimeout(r, 400));
    setPhase("playing");
    const t0 = clock();
    const r = await ref.current?.playMany(randomOutcome(n, 0.1).results);
    setLog(`played ${r?.count ?? 0}${r?.aborted ? " (aborted)" : ""} in ${Math.round(clock() - t0)} ms`);
    setPhase("idle");
  };
  const disabled = phase === "busy" || phase === "playing";

  return (
    <div className="flex flex-col gap-2 rounded-panel bg-s1 p-3">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{kind === 1 ? "Claw" : "Gacha"}</h2>
        <span className="rounded-full bg-s2 px-2.5 py-0.5 font-mono text-xs" data-testid={`playground-phase-${kind}`}>
          {phase}
        </span>
      </div>
      <div className="h-[460px] w-full overflow-hidden rounded-card bg-stage">
        <MachineStage
          ref={ref}
          kind={kind}
          style={style}
          title={kind === 1 ? "Claw Playground" : "Gacha Playground"}
          prizes={PRIZES}
          phase={phase}
          onDrop={() => void onStart()}
          onTurnStart={() => void onStart()}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {PRIZES.map((p) => (
          <button
            key={p.index}
            type="button"
            disabled={disabled}
            onClick={() => arm(p.index)}
            className="rounded-full border px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
            style={{ borderColor: RARITY_COLORS[p.rarity] }}
          >
            Win {RARITY_NAMES[p.rarity]}
          </button>
        ))}
        <button type="button" disabled={disabled} onClick={() => arm(null)} className="rounded-full border border-line-strong px-2.5 py-1 text-xs disabled:opacity-40">
          {kind === 1 ? "Miss" : "Empty"}
        </button>
        {kind === 0 && (
          <>
            <button type="button" disabled={disabled} onClick={() => void ref.current?.turn()} className="rounded-full border border-line-strong px-2.5 py-1 text-xs disabled:opacity-40">
              Turn
            </button>
            <button type="button" disabled={disabled} onClick={() => void many(5)} className="rounded-full border border-line-strong px-2.5 py-1 text-xs disabled:opacity-40">
              ×5
            </button>
            <button type="button" disabled={disabled} onClick={() => void many(10)} className="rounded-full border border-line-strong px-2.5 py-1 text-xs disabled:opacity-40">
              ×10
            </button>
          </>
        )}
        {(["idle", "busy", "ready"] as MachinePhase[]).map((p) => (
          <button key={p} type="button" onClick={() => setPhase(p)} className="rounded-full border border-dashed border-line-strong px-2.5 py-1 text-xs">
            phase:{p}
          </button>
        ))}
        <button type="button" onClick={() => ref.current?.abort()} className="rounded-full border border-line-strong px-2.5 py-1 text-xs">
          Abort
        </button>
        <button type="button" onClick={() => ref.current?.reset()} className="rounded-full border border-line-strong px-2.5 py-1 text-xs">
          Reset
        </button>
      </div>
      <div className="h-4 text-xs text-tx3">{log}</div>
    </div>
  );
}
