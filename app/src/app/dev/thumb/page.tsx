"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { STATUS } from "@lootcade/sdk";
import { useMachines } from "@/hooks/useMachines";
import { THUMB_VERSION, thumbKey, thumbSpec, type ThumbSpec } from "@/lib/thumbs/key";
import { renderThumbBlob, thumbStats, thumbTuning } from "@/lib/thumbs/service";
import { staticThumbUrl } from "@/lib/thumbs/manifest";

/*
 * Dev page for machine-card stills.
 *   /dev/thumb?kind=0&body=d81e2c&accent=c9ccd2&led=ff3d9a&trim=0&size=1&globe=0&palette=ff0000,00ff00&title=CHERRY%20POP
 *       renders one still (no cache) → window.__thumb = { key, bytes, ms } and the image below.
 *   /dev/thumb?list=1
 *       lists every non-draft machine on devnet → window.__thumbList = [{ address, name, status, key, spec }].
 * Always: window.__renderThumb(spec) → data URL (webp), used by scripts/gen-thumbs.mjs.
 */

declare global {
  interface Window {
    __renderThumb?: (spec: ThumbSpec) => Promise<string>;
    __thumb?: { key: string; bytes: number; ms: number } | { error: string };
    __thumbList?: { address: string; name: string; status: number; key: string; spec: ThumbSpec }[] | { error: string };
    __thumbStats?: typeof thumbStats;
  }
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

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

function Single({ spec, zoom }: { spec: ThumbSpec; zoom: number | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [info, setInfo] = useState("rendering…");
  useEffect(() => {
    const ctrl = new AbortController();
    if (zoom) thumbTuning[spec.kind].zoomOut = zoom; // framing experiments (claw only honours it)
    const t0 = performance.now();
    renderThumbBlob(spec, ctrl.signal).then(
      (b) => {
        const ms = Math.round(performance.now() - t0);
        window.__thumb = { key: thumbKey(spec), bytes: b.size, ms };
        setInfo(`${thumbKey(spec)} · ${(b.size / 1024).toFixed(0)} KB · ${ms} ms · ${b.type}`);
        setUrl(URL.createObjectURL(b));
      },
      (e) => {
        if ((e as Error)?.name === "AbortError") return;
        window.__thumb = { error: String(e) };
        setInfo(`error: ${String(e)}`);
      },
    );
    return () => ctrl.abort();
  }, [spec, zoom]);
  const stat = staticThumbUrl(thumbKey(spec));
  return (
    <div className="flex flex-wrap items-start gap-6">
      <figure>
        <div className="aspect-[3/4] w-[300px] overflow-hidden rounded-card bg-shot">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {url && <img id="thumb" src={url} alt="" className="h-full w-full object-cover" />}
        </div>
        <figcaption className="mt-2 text-sm text-tx2" data-testid="thumb-info">
          {info}
        </figcaption>
      </figure>
      {stat && (
        <figure>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stat} alt="" className="aspect-[3/4] w-[300px] rounded-card object-cover" />
          <figcaption className="mt-2 text-sm text-tx2">static file</figcaption>
        </figure>
      )}
    </div>
  );
}

function List() {
  const { data, error } = useMachines({ refreshMs: 0 });
  const rows = useMemo(
    () =>
      (data ?? [])
        .filter(({ machine }) => machine.status !== STATUS.DRAFT)
        .map(({ machine }) => {
          const spec = thumbSpec(machine.kind, machine.styleDecoded, machine.name);
          return { address: machine.address.toBase58(), name: machine.name, status: machine.status, key: thumbKey(spec), spec };
        }),
    [data],
  );
  useEffect(() => {
    if (error) window.__thumbList = { error: String(error) };
    else if (data) window.__thumbList = rows;
  }, [data, error, rows]);
  if (error) return <p className="text-red">{String(error)}</p>;
  if (!data) return <p className="text-tx2">loading machines…</p>;
  return (
    <table className="text-sm" data-testid="thumb-list">
      <tbody>
        {rows.map((r) => (
          <tr key={r.address}>
            <td className="pr-4 mono">{r.key}</td>
            <td className="pr-4">{r.name}</td>
            <td className="pr-4">{r.status}</td>
            <td>{staticThumbUrl(r.key) ? "static" : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Inner() {
  const q = useSearchParams();
  const qs = q.toString();
  const list = q.get("list") === "1";
  const spec = useMemo(() => specFromParams(new URLSearchParams(qs)), [qs]);
  const zoom = Number(q.get("zoom")) || null;
  useEffect(() => {
    window.__thumbStats = thumbStats;
    window.__renderThumb = async (s) => blobToDataUrl(await renderThumbBlob(thumbSpec(s.kind, s.style, s.title)));
    return () => {
      delete window.__renderThumb;
    };
  }, []);
  return (
    <div className="wrap py-8">
      <h1 className="d mb-6 text-2xl font-bold">Machine stills · v{THUMB_VERSION}</h1>
      {list ? <List /> : <Single spec={spec} zoom={zoom} />}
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
