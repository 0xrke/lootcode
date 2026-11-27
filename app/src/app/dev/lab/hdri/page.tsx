"use client";

/*
 * Look-dev lab: real photographic lighting (HDRI) for the vendored claw / gacha machines.
 *   /dev/lab/hdri?kind=claw|gacha&w=1200&h=900
 * Mounts the vendored factory with debug internals; window.__lab (see lab.js) swaps the environment at runtime.
 * Experiment only: nothing here is used by production pages.
 */
import { useEffect, useRef, useState } from "react";

export default function Page() {
  const ref = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("loading");
  // Read the size once on mount (client-only page), not via setState inside the effect.
  const [dims] = useState(() => {
    if (typeof window === "undefined") return { w: 1200, h: 900 };
    const q = new URLSearchParams(window.location.search);
    return { w: Number(q.get("w") ?? 1200), h: Number(q.get("h") ?? 900) };
  });

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const kind = q.get("kind") === "gacha" ? "gacha" : "claw";
    let alive = true;
    (async () => {
      const lab = await import("./lab.js");
      if (!alive || !ref.current) return;
      (window as unknown as { __lab: unknown }).__lab = lab;
      try {
        await lab.mount(kind, ref.current, { environment: q.get("env") ?? undefined, assetBase: q.get("assetBase") ?? undefined });
        setStatus(`ready:${kind}`);
        (window as unknown as { __labReady: boolean }).__labReady = true;
      } catch (e) {
        setStatus(`error: ${String(e)}`);
        (window as unknown as { __labError: string }).__labError = String(e);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div style={{ background: "#000", minHeight: "100vh", padding: 0 }}>
      <div ref={ref} style={{ width: dims.w, height: dims.h, position: "relative" }} />
      <div id="lab-status" style={{ color: "#888", font: "12px monospace", padding: 4 }}>{status}</div>
    </div>
  );
}
