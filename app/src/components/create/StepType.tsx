import { KIND } from "@lootcade/sdk";
import { MachineCard2D } from "@/components/machines";
import type { Draft } from "@/lib/createDraft";
import { FormPanel } from "./controls";

const OPTIONS = [
  {
    kind: KIND.GACHA,
    title: "Gacha",
    text: "Players buy credits and pull capsules. Multi-pull ×10 in one go.",
    facts: "one pull = one capsule",
  },
  {
    kind: KIND.CLAW,
    title: "Claw",
    text: "Insert a coin, steer the claw, DROP. Add a grip chance for extra suspense.",
    facts: "grip decides if it holds",
  },
] as const;

export function StepType({ draft, set }: { draft: Draft; set: (p: Partial<Draft>) => void }) {
  return (
    <FormPanel title="What kind of machine?" meta="Can't change once live" sub="Both run on the same escrow and the same MagicBlock VRF. Only the way players win is different.">
      <div role="radiogroup" aria-label="Machine type" className="mt-5 grid gap-3 sm:grid-cols-2">
        {OPTIONS.map((o) => {
          const on = draft.kind === o.kind;
          return (
            <button
              key={o.kind}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => set({ kind: o.kind, gripPct: o.kind === KIND.CLAW ? draft.gripPct : "100" })}
              className={`group relative flex min-w-0 flex-col overflow-hidden rounded-[22px] p-2 text-left transition-colors duration-150 ${
                on ? "bg-s3 shadow-[inset_0_0_0_2px_var(--color-tx)]" : "bg-s2 hover:bg-s3"
              }`}
            >
              <span className="relative flex h-[220px] items-center justify-center overflow-hidden rounded-[16px] bg-stage sm:h-[260px]">
                <span
                  aria-hidden
                  className="pointer-events-none absolute inset-x-6 -bottom-10 h-28 rounded-full opacity-70"
                  style={{ background: `radial-gradient(closest-side, ${draft.style.body}66, transparent)` }}
                />
                <MachineCard2D
                  kind={o.kind as 0 | 1}
                  style={draft.style}
                  className="relative h-[190px] w-[150px] transition-transform duration-200 ease-out-soft group-hover:-translate-y-1 sm:h-[220px] sm:w-[170px]"
                />
              </span>
              <span className="block px-3 pt-4 pb-3">
                <span className="flex items-center justify-between gap-3">
                  <b className="d text-[26px] leading-tight font-bold tracking-[-0.015em]">{o.title}</b>
                  <span
                    aria-hidden
                    className="h-[22px] w-[22px] shrink-0 rounded-full"
                    style={{ boxShadow: on ? "inset 0 0 0 7px var(--color-tx)" : "inset 0 0 0 2px #5A4F75" }}
                  />
                </span>
                <span className="mt-1.5 block text-sm leading-[1.45] text-tx2">{o.text}</span>
                <em className="mt-3.5 inline-flex h-[30px] items-center rounded-full bg-bg/50 px-3 text-[13px] font-bold text-tx2 not-italic">{o.facts}</em>
              </span>
            </button>
          );
        })}
      </div>
    </FormPanel>
  );
}
