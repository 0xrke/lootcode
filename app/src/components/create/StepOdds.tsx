import type { ReactNode } from "react";
import { KIND, ODDS } from "@lootcade/sdk";
import { Icon } from "@/components/ui/icons";
import type { Draft } from "@/lib/createDraft";
import { FormPanel, OptPill } from "./controls";

const GRIP_PRESETS = [
  { name: "Tough", v: 30 },
  { name: "Fair", v: 45 },
  { name: "Gentle", v: 60 },
  { name: "Never slips", v: 100 },
];

export function StepOdds({ draft, set, children }: { draft: Draft; set: (p: Partial<Draft>) => void; children?: ReactNode }) {
  const modes = [
    {
      mode: ODDS.BOX,
      title: "Box",
      text:
        draft.kind === KIND.CLAW
          ? "Odds follow what's left. A caught ball is drawn from the box, so the last prize always goes."
          : "Odds follow what's left. Every pull empties the box a bit, the last prize always goes.",
      formula: "odds = left ÷ total",
    },
    {
      mode: ODDS.FIXED,
      title: "Fixed %",
      text: "You set a chance per prize. Whatever's left over is a loss, every single play.",
      formula: "loss = 100% − your prizes",
    },
  ];
  const clawBox = draft.kind === KIND.CLAW && draft.oddsMode === ODDS.BOX;
  const grip = Number(draft.gripPct);
  const gripOk = Number.isFinite(grip) && grip > 0 && grip <= 100;
  const setGrip = (v: number) => set({ gripPct: String(Math.max(1, Math.min(100, Math.round(v)))) });

  return (
    <>
      <FormPanel title="How do players win?" meta="Can't change once live">
        <div role="radiogroup" aria-label="Odds mode" className="mt-5 grid gap-3 sm:grid-cols-2">
          {modes.map((m) => {
            const on = draft.oddsMode === m.mode;
            return (
              <button
                key={m.mode}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => set({ oddsMode: m.mode })}
                className={`relative block w-full rounded-[22px] px-5 pt-5 pb-[18px] text-left transition-colors duration-150 ${
                  on ? "bg-s3 shadow-[inset_0_0_0_2px_var(--color-tx)]" : "bg-s2 hover:bg-s3"
                }`}
              >
                <span
                  aria-hidden
                  className="absolute top-5 right-[18px] h-[22px] w-[22px] rounded-full"
                  style={{ boxShadow: on ? "inset 0 0 0 7px var(--color-tx)" : "inset 0 0 0 2px #5A4F75" }}
                />
                <b className="block text-lg font-extrabold">{m.title}</b>
                <span className="mt-1.5 block pr-2 text-sm leading-[1.45] text-tx2">{m.text}</span>
                <em className="mt-3.5 inline-flex h-[30px] items-center rounded-full bg-bg/50 px-3 text-[13px] font-bold text-tx2 not-italic">{m.formula}</em>
              </button>
            );
          })}
        </div>
      </FormPanel>

      {clawBox && (
        <FormPanel title="Claw grip">
          <div className="mt-1.5 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
            <p className="max-w-[330px] text-[15px] leading-normal text-tx2">How often the claw holds on. A slip costs the play, the prize stays in the box.</p>
            <div className="flex items-center gap-1.5 rounded-full bg-s2 p-1">
              <button
                type="button"
                aria-label="Less grip"
                onClick={() => setGrip((gripOk ? grip : 35) - 5)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-s3 transition-colors hover:bg-[#2E2645]"
              >
                <Icon name="minus" className="h-[18px] w-[18px]" />
              </button>
              <label className="flex items-baseline gap-0.5 px-1.5">
                <input
                  aria-label="Claw grip (%)"
                  inputMode="decimal"
                  value={draft.gripPct}
                  onChange={(e) => set({ gripPct: e.target.value })}
                  className="d w-[58px] bg-transparent text-right text-[28px] font-extrabold text-tx outline-none"
                />
                <small className="text-base font-bold text-tx2">%</small>
              </label>
              <button
                type="button"
                aria-label="More grip"
                onClick={() => setGrip((gripOk ? grip : 35) + 5)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-s3 transition-colors hover:bg-[#2E2645]"
              >
                <Icon name="plus" className="h-[18px] w-[18px]" />
              </button>
            </div>
          </div>
          <div className="relative mt-5 h-11">
            <div className="absolute inset-x-0 top-[19px] h-1.5 rounded-full bg-track">
              <i className="absolute inset-y-0 left-0 rounded-full bg-tx" style={{ width: `${gripOk ? grip : 0}%` }} />
            </div>
            <span
              aria-hidden
              className="pointer-events-none absolute top-2 -ml-3.5 h-7 w-7 rounded-full bg-tx shadow-[0_0_0_6px_rgba(248,244,255,.12),0_4px_12px_rgba(0,0,0,.5)]"
              style={{ left: `${gripOk ? grip : 0}%` }}
            />
            <input
              type="range"
              min={1}
              max={100}
              step={1}
              aria-label="Grip strength slider"
              value={gripOk ? Math.round(grip) : 1}
              onChange={(e) => set({ gripPct: e.target.value })}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>
          <div className="flex justify-between text-[13px] font-semibold text-tx3">
            <span>1%</span>
            <span>25%</span>
            <span>50%</span>
            <span>75%</span>
            <span>100%</span>
          </div>
          <div className="mt-[18px] flex flex-wrap gap-2">
            {GRIP_PRESETS.map((p) => {
              const on = gripOk && grip === p.v;
              return (
                <OptPill key={p.name} on={on} onClick={() => setGrip(p.v)}>
                  {p.name}
                  <small className={`text-[13px] font-semibold ${on ? "text-on-light-2" : "text-tx3"}`}>{p.v}%</small>
                </OptPill>
              );
            })}
          </div>
        </FormPanel>
      )}

      {children}
    </>
  );
}
