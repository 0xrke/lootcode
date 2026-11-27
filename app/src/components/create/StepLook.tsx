import { Icon } from "@/components/ui/icons";
import { deriveStyle, LOOK_SWATCHES, MAX_LOOK_COLORS, swatchName, type LookSwatch } from "@/lib/style/derive";
import { CustomSwatch, FormPanel, Swatch } from "./controls";

/*
 * look v4: the Look step is colours only. The creator picks a main colour and up to two accents; body, trim, LEDs,
 * capsule / ball shades and the backdrop light all derive from them (lib/style/derive.ts), per machine kind.
 */

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "Bubblegum + Ice" for the preview caption, the rail and the review. */
export function lookSummary(colors: readonly string[]): string {
  return colors.map(swatchName).join(" + ");
}

/** Row titles: the main colour, then the accents. */
const ROW_LABEL = ["Main colour", "Accent", "Second accent"] as const;
const ROW_HINT = ["Body and most of the $", "Lights and a third of the $", "A few rare $"] as const;

export function StepLook({ kind, colors, onChange }: { kind: number; colors: string[]; onChange: (c: string[]) => void }) {
  const setAt = (i: number, hex: string) => onChange(colors.map((c, j) => (j === i ? hex : c)));
  const pickMain = (s: LookSwatch) => {
    // the black & gold preset sets the main colour and the first accent together
    if (s.pair) onChange([s.hex, s.pair, ...colors.slice(2).filter((c) => !same(c, s.hex) && !same(c, s.pair!))].slice(0, MAX_LOOK_COLORS));
    else setAt(0, s.hex);
  };
  const remove = (i: number) => onChange(colors.filter((_, j) => j !== i));
  // the next accent: the first curated colour not in use (cool against warm, warm against cool reads best)
  const addAccent = () => {
    const free = LOOK_SWATCHES.filter((s) => !s.pair && !colors.some((c) => same(c, s.hex)));
    onChange([...colors, (free[4] ?? free[0] ?? LOOK_SWATCHES[0]).hex]);
  };
  const shades = deriveStyle(kind === 1 ? 1 : 0, colors).style.palette;
  const items = kind === 1 ? "balls" : "capsules";

  return (
    <FormPanel
      title="Make it yours"
      sub="Pick a main colour and up to two accents. The body, lights, capsules and backdrop all follow them, in one colour family."
    >
      <ul className="mt-4">
        {colors.map((c, i) => {
          const visible = LOOK_SWATCHES.filter((s) => i === 0 || !s.pair);
          const onFor = (s: LookSwatch) => same(c, s.hex) && (!s.pair || (colors[1] !== undefined && same(colors[1], s.pair)));
          return (
            <li key={i} className="border-line py-4 [&+li]:border-t">
              <div className="mb-3 flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-[15px] font-bold">{ROW_LABEL[i]}</span>
                  <span className="ml-2 hidden text-[13px] text-tx3 sm:inline">{(i === 1 && colors.length === 3 ? "Lights and a few $" : ROW_HINT[i]).replace("$", items)}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-[13px] font-semibold text-tx3">{swatchName(c)}</span>
                  {i > 0 && (
                    <button
                      type="button"
                      aria-label={`Remove ${ROW_LABEL[i].toLowerCase()}`}
                      title="Remove"
                      onClick={() => remove(i)}
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-s2 text-tx2 transition-colors hover:bg-s3 hover:text-tx"
                    >
                      <Icon name="close" className="h-3 w-3" />
                    </button>
                  )}
                </span>
              </div>
              <div role="radiogroup" aria-label={ROW_LABEL[i]} className="flex flex-wrap items-center gap-2.5">
                {visible.map((s) => {
                  const on = onFor(s);
                  return s.pair ? (
                    <Swatch
                      key={s.hex}
                      color={`linear-gradient(135deg, ${s.hex} 0 52%, ${s.pair} 52% 100%)`}
                      className="shadow-[inset_0_0_0_1px_#4A3F63]"
                      label={s.name}
                      on={on}
                      onClick={() => pickMain(s)}
                    />
                  ) : (
                    <Swatch key={s.hex} color={s.hex} label={s.name} on={on} onClick={() => (i === 0 ? pickMain(s) : setAt(i, s.hex))} />
                  );
                })}
                <CustomSwatch value={c} on={!visible.some(onFor)} label={`Custom ${ROW_LABEL[i].toLowerCase()}`} onChange={(hex) => setAt(i, hex)} />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        {colors.length < MAX_LOOK_COLORS ? (
          <button
            type="button"
            onClick={addAccent}
            className="inline-flex h-11 items-center gap-2 rounded-full bg-s2 px-4 text-sm font-bold text-tx2 transition-colors hover:bg-s3 hover:text-tx"
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
            Add accent
          </button>
        ) : (
          <span className="text-[13px] text-tx3">Three colours is the most: more would turn the capsules into confetti.</span>
        )}
        {/* the capsule / ball shades the colours make (the on-chain palette) */}
        <span className="flex items-center gap-2.5" aria-label={`${kind === 1 ? "Ball" : "Capsule"} shades`} role="img">
          <span className="text-[13px] font-semibold text-tx3">{kind === 1 ? "Balls" : "Capsules"}</span>
          <span className="flex -space-x-1.5">
            {shades.map((p, i) => (
              <i key={i} title={p.toUpperCase()} className="block h-5 w-5 rounded-full shadow-[0_0_0_2px_var(--color-s1)]" style={{ background: p }} />
            ))}
          </span>
        </span>
      </div>
    </FormPanel>
  );
}
