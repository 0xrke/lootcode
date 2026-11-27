"use client";

import { useEffect } from "react";
import { errorMessage } from "@/lib/format";
import { LogoSymbol } from "@/components/brand/Logo";
import { Button, LinkButton } from "./primitives";

/** Shared body of the per-route `error.tsx` boundaries. */
export function ErrorView({ error, retry, where }: { error: unknown; retry: () => void; where: string }) {
  useEffect(() => {
    console.error(`[${where}]`, error);
  }, [error, where]);
  return (
    <div className="wrap py-12 md:py-20">
      <div className="mx-auto flex max-w-xl flex-col items-center rounded-stage bg-s1 px-6 py-12 text-center sm:px-10">
        <LogoSymbol size={56} className="opacity-90 grayscale" />
        <h2 className="d mt-6 text-[clamp(28px,5vw,36px)] leading-tight font-extrabold">This capsule got stuck</h2>
        <p className="mt-3 text-[15px] break-words text-error">{errorMessage(error)}</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button variant="secondary" onClick={() => retry()}>
            Try again
          </Button>
          <LinkButton href="/" variant="link">
            Back to Explore
          </LinkButton>
        </div>
      </div>
    </div>
  );
}
