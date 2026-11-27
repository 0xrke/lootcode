"use client";

import { useEffect, useState } from "react";

/*
 * Path-tracing lab (dev only). Loads ./ptLab.js and exposes it as window.__ptLab for scratch
 * playwright drivers:
 *   await __ptLab.mount('claw', { w: 900, h: 1200 });   // raster reference + pose
 *   await __ptLab.setupPt({ fStop: 4 });                // flatten scene, build BVH
 *   await __ptLab.render({ spp: 256, checkpoints: [16, 64, 256] });
 */

declare global {
  interface Window {
    __ptLab?: Record<string, unknown>;
  }
}

export default function Page() {
  const [status, setStatus] = useState("loading");
  useEffect(() => {
    let alive = true;
    Promise.all([import("./ptLab.js"), import("./ptGpu.js")])
      .then(([m, g]) => {
        if (!alive) return;
        window.__ptLab = { ...m, ...g } as unknown as Record<string, unknown>;
        setStatus("ready");
      })
      .catch((e) => setStatus(`error: ${String(e)}`));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div style={{ background: "#000", minHeight: "100vh", color: "#ccc", padding: 0 }}>
      <div id="pt-status" data-status={status} style={{ position: "fixed", top: 4, right: 8, fontSize: 12, zIndex: 10 }}>
        PT lab: {status}
      </div>
      <div style={{ display: "flex", gap: 0, alignItems: "flex-start" }}>
        <div id="pt-out" />
        <div id="pt-raster" />
      </div>
    </div>
  );
}
