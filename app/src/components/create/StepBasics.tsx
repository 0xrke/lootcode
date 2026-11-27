import { inputCls } from "@/components/ui/primitives";
import type { Currency, Draft } from "@/lib/createDraft";
import { FormPanel } from "./controls";

export function StepBasics({ draft, set, symbol }: { draft: Draft; set: (p: Partial<Draft>) => void; symbol: string }) {
  const nameBytes = new TextEncoder().encode(draft.name).length;
  return (
    <>
      <FormPanel title="Name it" sub="Shown on the card and the machine page. Up to 32 bytes.">
        <label className="mt-5 block">
          <span className="sr-only">Machine name</span>
          <span className="relative block">
            <input
              className={`${inputCls} h-14 pr-20 text-lg font-bold`}
              value={draft.name}
              maxLength={32}
              placeholder="Critter Capsules"
              onChange={(e) => set({ name: e.target.value })}
            />
            <span className={`pointer-events-none absolute top-1/2 right-5 -translate-y-1/2 text-[13px] font-semibold ${nameBytes > 32 ? "text-error" : "text-tx3"}`}>
              {nameBytes}/32
            </span>
          </span>
        </label>
      </FormPanel>

      <FormPanel title="Price" meta="Can't change once live" sub="Players pay this for every credit (one pull or one claw play). Prize values (step 5) are declared in the same currency.">
        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_1fr]">
          <label className="block min-w-0">
            <span className="mb-2 block text-sm font-semibold text-tx2">Currency</span>
            <select className={inputCls} value={draft.currency} onChange={(e) => set({ currency: e.target.value as Currency })}>
              <option value="SOL">SOL</option>
              <option value="tUSDC">tUSDC (devnet test USDC)</option>
              <option value="custom">Custom SPL mint…</option>
            </select>
          </label>
          <label className="block min-w-0">
            <span className="mb-2 block text-sm font-semibold text-tx2">Price per pull ({symbol})</span>
            <span className="relative block">
              <input className={`${inputCls} pr-20 text-base font-bold`} inputMode="decimal" value={draft.price} onChange={(e) => set({ price: e.target.value })} />
              <span className="pointer-events-none absolute top-1/2 right-5 max-w-16 -translate-y-1/2 truncate text-sm font-bold text-tx3">{symbol}</span>
            </span>
          </label>
        </div>
        {draft.currency === "custom" && (
          <label className="mt-3 block">
            <span className="mb-2 block text-sm font-semibold text-tx2">Payment mint address</span>
            <input className={`${inputCls} mono`} value={draft.customMint} onChange={(e) => set({ customMint: e.target.value })} placeholder="Mint address" />
            <span className="mt-1.5 block px-1 text-[13px] text-tx3">Classic SPL Token mints only.</span>
          </label>
        )}
      </FormPanel>

      <FormPanel title="End date" meta="Optional" sub="Leftover prizes can be withdrawn only after the machine sells out or after this date. Leave it empty to run until it sells out.">
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <label className="block min-w-0 flex-1 sm:max-w-[320px]">
            <span className="sr-only">End date</span>
            <input type="datetime-local" className={`${inputCls} [color-scheme:dark]`} value={draft.endsAt} onChange={(e) => set({ endsAt: e.target.value })} />
          </label>
          {draft.endsAt && (
            <button type="button" className="btn-q" onClick={() => set({ endsAt: "" })}>
              No end date
            </button>
          )}
        </div>
      </FormPanel>
    </>
  );
}
