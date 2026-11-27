"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { thumbKey, thumbSpec, type ThumbSpec } from "@/lib/thumbs/key";
import { thumbTuning } from "@/lib/thumbs/service";

/*
 * Path-traced card stills (photoreal plan WP5; dev only, not linked anywhere, never used by the cards).
 *   /dev/thumb-pt?kind=0&body=c8102e&accent=f4f4f4&led=ffffff&trim=0&size=1&globe=0&palette=ff4d6d,ffb703&title=Cherry%20Pop
 *       renders one PT still next to the live raster still → window.__thumbPt and the images below.
 *   &spp=64  &ss=2 (trace at 2×, 1200×1600)  &rig=none (skip the runtime photo rig)  &exp=1 (exposure trim)
 * Always: window.__renderThumbPt(spec, opts) → { pt, raster, compare (data URLs), stats, timings, report },
 * used by scripts/gen-thumbs-pt.mjs.
 *
 * Photo rig: when the embeds do not build the shared photo hall themselves yet (WP2/WP3 pending), the page
 * applies WP1's runtime integration (/dev/lab/photo applyPhoto) so the raster and the PT see the same rig.
 */

type Opts = { spp?: number; ss?: number; rig?: "auto" | "none"; exposureTrim?: number; cardGain?: number; cardDistance?: number; fStop?: number; settleMs?: number; debugFlat?: boolean };
type Result = {
  pt: string;
  raster: string;
  compare: string;
  key: string;
  rig: string;
  stats: unknown;
  timings: Record<string, unknown>;
  report: unknown;
  look: unknown;
  flat?: string[] | null;
};
type StillResult = {
  rig: string;
  ptCanvas: HTMLCanvasElement;
  rasterCanvas: HTMLCanvasElement;
  stats: { subjectMeanLDiffPct: number; pt: { subject: Record<string, number> }; raster: { subject: Record<string, number> } };
  timings: Record<string, unknown>;
  report: unknown;
  look: { exposure: number };
  flatPreview: string[] | null;
};
type PtLib = {
  renderPtStill(o: Record<string, unknown>): Promise<StillResult>;
  sideBySide(a: HTMLCanvasElement, b: HTMLCanvasElement, o: { title?: string; notes?: string[] }): string;
  webgpuAvailable(): boolean;
};

declare global {
  interface Window {
    __renderThumbPt?: (spec: ThumbSpec, opts?: Opts) => Promise<Result>;
    __thumbPt?: Result | { error: string };
  }
}

async function renderOne(spec: ThumbSpec, opts: Opts = {}): Promise<Result> {
  const lib = (await import("@/lib/pt/index.js")) as unknown as PtLib;
  const { applyPhoto } = (await import("@/app/dev/lab/photo/applyPhoto.js")) as unknown as {
    applyPhoto: (ctx: unknown, o: { quality: string }) => Promise<unknown>;
  };
  const s = thumbSpec(spec.kind, spec.style, spec.title);
  const kind = s.kind === 1 ? "claw" : "gacha";
  const r = await lib.renderPtStill({
    kind,
    style: { ...s.style },
    title: s.title,
    zoomOut: thumbTuning[s.kind].zoomOut,
    spp: opts.spp,
    ss: opts.ss,
    rig: opts.rig,
    exposureTrim: opts.exposureTrim,
    cardGain: opts.cardGain,
    cardDistance: opts.cardDistance,
    fStop: opts.fStop,
    settleMs: opts.settleMs,
    debugFlat: opts.debugFlat,
    applyRig: (ctx: unknown) => applyPhoto(ctx, { quality: "high" }),
  });
  const ps = r.stats.pt.subject, rs = r.stats.raster.subject;
  const t = r.timings as { samples: number; renderMs: number; denoiseMs: number; traceTotalMs: number; size: string };
  const compare = lib.sideBySide(r.rasterCanvas, r.ptCanvas, {
    title: s.title,
    notes: [
      `subject meanL raster ${rs.meanL} / PT ${ps.meanL} (${r.stats.subjectMeanLDiffPct > 0 ? "+" : ""}${r.stats.subjectMeanLDiffPct}%)  p90 ${rs.p90} / ${ps.p90}  chroma ${rs.chroma} / ${ps.chroma}`,
      `rig ${r.rig} · exposure ${r.look.exposure.toFixed(2)} · ${t.size} ${t.samples} spp ${t.renderMs} ms + OIDN ${t.denoiseMs} ms`,
    ],
  });
  return {
    pt: r.ptCanvas.toDataURL("image/webp", 0.9),
    raster: r.rasterCanvas.toDataURL("image/webp", 0.9),
    compare,
    key: thumbKey(s),
    rig: r.rig,
    stats: r.stats,
    timings: r.timings,
    report: r.report,
    look: r.look,
    flat: r.flatPreview,
  };
}

function specFromParams(q: URLSearchParams): ThumbSpec {
  const c = (k: string) => {
    const v = q.get(k);
    return v ? (v.startsWith("#") ? v : `#${v}`) : undefined;
  };
  const n = (k: string) => (q.get(k) === null ? undefined : Number(q.get(k)));
  return thumbSpec(
    Number(q.get("kind") ?? 0),
    {
      body: c("body"),
      accent: c("accent"),
      led: c("led"),
      trim: n("trim") as never,
      size: n("size") as never,
      globe: n("globe") as never,
      palette: (q.get("palette") ?? "")
        .split(",")
        .filter(Boolean)
        .map((x) => (x.startsWith("#") ? x : `#${x}`)),
    },
    q.get("title") ?? "LOOTCADE",
  );
}

function Inner() {
  const q = useSearchParams();
  const qs = q.toString();
  const single = q.has("kind");
  const spec = useMemo(() => specFromParams(new URLSearchParams(qs)), [qs]);
  const [res, setRes] = useState<Result | null>(null);
  const [info, setInfo] = useState(single ? "rendering…" : "ready (window.__renderThumbPt)");
  useEffect(() => {
    window.__renderThumbPt = renderOne;
    return () => {
      delete window.__renderThumbPt;
    };
  }, []);
  useEffect(() => {
    if (!single) return;
    let alive = true;
    const p = new URLSearchParams(qs);
    const num = (k: string) => (p.get(k) ? Number(p.get(k)) : undefined);
    renderOne(spec, { spp: num("spp"), ss: num("ss"), exposureTrim: num("exp"), rig: p.get("rig") === "none" ? "none" : "auto" }).then(
      (r) => {
        if (!alive) return;
        window.__thumbPt = r;
        setRes(r);
        setInfo(`${r.key} · rig ${r.rig} · ${JSON.stringify(r.timings)}`);
      },
      (e) => {
        window.__thumbPt = { error: String((e as Error)?.stack || e) };
        if (alive) setInfo(`error: ${String(e)}`);
      },
    );
    return () => {
      alive = false;
    };
  }, [single, spec, qs]);
  return (
    <div className="wrap py-8">
      <h1 className="d mb-6 text-2xl font-bold">Path-traced stills (dev)</h1>
      <p className="mb-4 text-sm text-tx2" data-testid="thumb-pt-info">
        {info}
      </p>
      {res && (
        // eslint-disable-next-line @next/next/no-img-element
        <img id="thumb-pt-compare" src={res.compare} alt="" className="max-w-full" />
      )}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}
