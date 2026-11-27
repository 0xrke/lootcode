import { Icon } from "@/components/ui/icons";

export interface RailStep {
  name: string;
  sub: string;
  done: boolean;
}

/**
 * Step rail (design `.rail`): a vertical list at ≥1280 px, a horizontally scrolling pill row below.
 * Each button's accessible name is "N. Name" (scripts/ui-e2e.mjs clicks "3. Basics" etc.).
 */
export function WizardRail({ steps, current, onPick, locked }: { steps: RailStep[]; current: number; onPick: (i: number) => void; locked: boolean }) {
  return (
    <nav aria-label="Create steps" className="min-w-0 xl:sticky xl:top-6 xl:rounded-panel xl:bg-s1 xl:p-3">
      <ol className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 xl:mx-0 xl:flex-col xl:gap-0 xl:overflow-visible xl:px-0">
        {steps.map((s, i) => {
          const cur = i === current;
          const state = cur ? "cur" : s.done ? "done" : "todo";
          return (
            <li key={s.name} className="shrink-0">
              <button
                type="button"
                disabled={locked}
                aria-label={`${i + 1}. ${s.name}`}
                aria-current={cur ? "step" : undefined}
                onClick={() => onPick(i)}
                className={`flex h-12 w-full items-center gap-2.5 rounded-full py-1.5 pr-4 pl-1.5 text-left transition-colors duration-150 xl:grid xl:h-auto xl:min-h-[68px] xl:grid-cols-[36px_1fr] xl:gap-3 xl:rounded-[20px] xl:px-3.5 xl:py-2.5 ${
                  cur ? "bg-s3" : "bg-s1 hover:bg-s2 xl:bg-transparent"
                } disabled:cursor-not-allowed disabled:opacity-60`}
              >
                <span
                  aria-hidden
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-extrabold ${
                    state === "cur" ? "bg-tx text-on-light" : state === "done" ? "bg-[#2E2645] text-tx" : "bg-s2 text-tx2"
                  }`}
                >
                  {state === "done" ? <Icon name="check" className="h-[18px] w-[18px]" /> : i + 1}
                </span>
                <span aria-hidden className="min-w-0">
                  <b className={`block text-[15px] leading-[1.3] font-bold whitespace-nowrap xl:text-base ${state === "todo" ? "text-tx2" : "text-tx"}`}>{s.name}</b>
                  <span className={`hidden text-[13px] leading-[1.35] font-semibold xl:block ${state === "done" ? "text-tx2" : "text-tx3"}`}>{s.sub}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="mx-1.5 mt-2 mb-1.5 hidden gap-2.5 border-t border-line px-3 pt-3.5 pb-1 text-[13px] leading-[1.45] text-tx2 xl:flex">
        <Icon name="shield-check" className="mt-px h-[18px] w-[18px] shrink-0 text-cyan" />
        Your loot moves into the vault only at the last step.
      </p>
    </nav>
  );
}
