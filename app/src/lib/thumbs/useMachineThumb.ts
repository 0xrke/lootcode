"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import type { MachineStyle } from "@lootcade/sdk";
import { thumbKey, thumbSpec } from "./key";
import { staticThumbUrl } from "./manifest";
import { cachedThumbUrl, clientThumbsEnabled, getThumbUrl } from "./service";

/**
 * Image URL of a machine's 3D still: the pre-rendered static file when the key is in the manifest,
 * otherwise a client render, requested only once the element is near the viewport. `null` until available.
 */
export function useMachineThumb(
  kind: number,
  style: Partial<MachineStyle> | null | undefined,
  title: string | null | undefined,
  ref: RefObject<HTMLElement | null>,
): { src: string | null; onError: () => void } {
  const s = style ?? {};
  const pal = (s.palette ?? []).join(",");
  const spec = useMemo(
    () => thumbSpec(kind, { body: s.body, accent: s.accent, led: s.led, trim: s.trim, size: s.size, globe: s.globe, palette: pal ? pal.split(",") : [] }, title),
    [kind, s.body, s.accent, s.led, s.trim, s.size, s.globe, pal, title],
  );
  const key = useMemo(() => thumbKey(spec), [spec]);
  const [staticBroken, setStaticBroken] = useState<string | null>(null);
  const stat = staticBroken === key ? null : staticThumbUrl(key);
  const [rendered, setRendered] = useState<{ key: string; url: string } | null>(null);

  // already rendered in this tab (another card with the same look, or a revisit): no observer needed
  const memUrl = stat ? null : cachedThumbUrl(key);
  const needClient = !stat && !memUrl && rendered?.key !== key;
  useEffect(() => {
    if (!needClient) return;
    const el = ref.current;
    if (!el || !clientThumbsEnabled(spec.kind) || typeof IntersectionObserver === "undefined") return;
    let ctrl: AbortController | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        const near = entries.some((e) => e.isIntersecting);
        if (near && !ctrl) {
          const c = (ctrl = new AbortController());
          getThumbUrl(spec, c.signal).then(
            (url) => {
              if (!c.signal.aborted) setRendered({ key, url });
            },
            () => {
              /* aborted / no WebGL: keep the 2D placeholder */
            },
          );
        } else if (!near && ctrl) {
          // scrolled away before the render started: drop the request (a started one still lands in the cache)
          ctrl.abort();
          ctrl = null;
        }
      },
      { rootMargin: "320px 0px" },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      ctrl?.abort();
    };
  }, [needClient, key, spec, ref]);

  const src = stat ?? memUrl ?? (rendered?.key === key ? rendered.url : null);
  return { src, onError: () => setStaticBroken(key) };
}
