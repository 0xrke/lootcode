import type { Metadata } from "next";
import { LinkButton } from "@/components/ui/primitives";
import { GhostBall } from "@/components/ui/StateArt";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="wrap py-10 md:py-16">
      <div className="mx-auto flex max-w-[720px] flex-col items-center rounded-stage bg-s1 px-5 pt-14 pb-16 text-center sm:px-10">
        <p className="text-sm font-bold tracking-[0.08em] text-tx3">404</p>
        <GhostBall size={120} className="mt-5" />
        <h1 className="d mt-6 text-[clamp(36px,8vw,56px)] leading-none font-extrabold tracking-[-0.026em]">Nothing in this capsule.</h1>
        <p className="mt-4 max-w-[440px] text-lg text-tx2">This page doesn&apos;t exist, or the machine behind the link was never created.</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
          <LinkButton href="/" variant="secondary">
            Back to Explore
          </LinkButton>
          <LinkButton href="/activity" variant="link">
            See what people are pulling
          </LinkButton>
        </div>
      </div>
    </div>
  );
}
