"use client";

import { useState } from "react";
import { MachineCard2D, PREVIEW_STYLE, type MachineStyle } from "@/components/machines";
import { Icon } from "@/components/ui/icons";
import { LinkButton } from "@/components/ui/primitives";
import { Podium, studioBackground } from "./MachineThumb";

/* Body swatches from the design's colour rail (.k1–.k6). Picking one recolours the preview: a taste of the create flow. */
const BODIES = [
  { name: "Cherry", body: "#E8233F", led: "#FF6CB4" },
  { name: "Bubblegum", body: "#F7B6D8", led: "#FF8FD6" },
  { name: "Matcha", body: "#9DBB7C", led: "#A6E36B" },
  { name: "Tangerine", body: "#FF8A2A", led: "#FFC94A" },
  { name: "Mint", body: "#7FE3C8", led: "#4FF2C6" },
  { name: "Cobalt", body: "#2F4FD8", led: "#4C83FF" },
] as const;

export function CreateBand() {
  const [pick, setPick] = useState(2);
  const style: MachineStyle = { ...PREVIEW_STYLE, body: BODIES[pick].body, led: BODIES[pick].led, accent: "#E9C46A" };

  return (
    <section aria-label="Create a machine" className="wrap pt-[72px] md:pt-[120px]">
      <div className="relative flex flex-col overflow-hidden rounded-stage bg-s1 lg:h-[480px] lg:flex-row">
        <div className="relative z-[2] p-6 pt-8 sm:p-10 lg:w-[56%] lg:p-[72px]">
          <p className="text-[15px] font-bold text-pink-text">For creators</p>
          <h2 className="d mt-4 text-[clamp(40px,5vw,60px)] leading-none font-extrabold tracking-[-0.028em]">Build your own machine.</h2>
          <p className="mt-5 max-w-[500px] text-[17px] text-tx2 md:text-[19px]">
            Pick a body, stock it with tokens or NFTs, set the price and the odds. Every pull pays you, minus a small protocol fee.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-3">
            <LinkButton href="/create" variant="primary" size="lg">
              Create a machine
              <Icon name="plus" className="h-[22px] w-[22px]" />
            </LinkButton>
            <LinkButton href="/me" variant="link">
              My machines
            </LinkButton>
          </div>
        </div>

        <div className="relative h-[400px] lg:absolute lg:top-0 lg:right-0 lg:h-full lg:w-[640px] lg:max-w-[48%]">
          <div className="absolute inset-0" style={studioBackground(style)} />
          <Podium className="bottom-[6%] h-[18%] w-[52%]" />
          <div className="absolute inset-x-0 top-[10%] bottom-[19%] flex items-end justify-center pr-16">
            <MachineCard2D kind={0} style={style} className="h-full w-auto drop-shadow-[0_18px_30px_rgba(0,0,0,.55)]" />
          </div>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 hidden lg:block"
            style={{ background: "linear-gradient(90deg,var(--color-s1) 0,rgba(21,16,31,.7) 70px,rgba(21,16,31,0) 240px)" }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 lg:hidden"
            style={{ background: "linear-gradient(180deg,var(--color-s1) 0,rgba(21,16,31,0) 80px)" }}
          />
          <div className="absolute top-8 right-4 z-[2] flex w-14 flex-col items-center sm:right-10 lg:top-[72px]">
            <p className="text-[13px] font-bold text-tx2">Body</p>
            <div role="radiogroup" aria-label="Body colour" className="mt-3 flex flex-col items-center gap-3 rounded-full bg-s2 py-3.5 shadow-rail w-14">
              {BODIES.map((b, i) => (
                <button
                  key={b.name}
                  type="button"
                  role="radio"
                  aria-checked={pick === i}
                  aria-label={b.name}
                  onClick={() => setPick(i)}
                  className={`h-7 w-7 shrink-0 rounded-full transition-shadow ${pick === i ? "shadow-swatch-on" : ""}`}
                  style={{ background: b.body }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
