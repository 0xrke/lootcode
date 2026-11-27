"use client";

import { useEffect } from "react";
import { errorMessage, is429 } from "@/lib/format";
import { Icon } from "./icons";
import { Button, LinkButton } from "./primitives";
import { PoppedCapsule } from "./StateArt";

/**
 * Route error boundary body (design/screens/states.html "Errors"): say what happened, say the loot is safe,
 * offer one fix. Used by app/error.tsx and the per-route error.tsx files.
 */
export function RouteErrorView({ error, retry, where }: { error: unknown; retry: () => void; where: string }) {
  useEffect(() => {
    console.error(`[${where}]`, error);
  }, [error, where]);
  const msg = errorMessage(error);
  const network = is429(error) || /fetch|network|timed? ?out|429|ECONN|socket/i.test(msg);
  return (
    <div className="wrap py-10 md:py-16">
      <div className="mx-auto flex max-w-[640px] flex-col items-center rounded-stage bg-s1 px-5 pt-12 pb-14 text-center sm:px-10">
        <PoppedCapsule tier="none" className="w-[200px] sm:w-[230px]" />
        <h1 className="d mt-6 text-[clamp(30px,6vw,40px)] leading-[1.05] font-extrabold tracking-[-0.024em]">
          {network ? "Can’t reach Solana devnet." : "This capsule got stuck."}
        </h1>
        <p className="mt-3 max-w-[460px] text-base text-tx2">
          {network ? "Balances and stock may be out of date." : "Something broke while loading this page."} <b className="text-tx">Your loot is safe in its vault.</b>
        </p>
        <div className="mt-6 flex w-full max-w-[460px] items-start gap-3 rounded-[20px] bg-s2 px-4 py-3 text-left">
          <Icon name="alert" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-error" />
          <p className="min-w-0 text-sm break-words text-tx2">{msg.length > 240 ? `${msg.slice(0, 240)}…` : msg}</p>
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
          <Button variant="secondary" onClick={() => retry()}>
            <Icon name="refresh" className="h-[18px] w-[18px] text-tx2" />
            Retry now
          </Button>
          <LinkButton href="/" variant="link">
            Back to Explore
          </LinkButton>
        </div>
      </div>
    </div>
  );
}
