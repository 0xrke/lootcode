"use client";

/*
 * Photo pipeline acceptance lab (dev only, not linked anywhere). Mounts the UNMODIFIED claw or gacha factory with
 * debug: true and applies the shared photo pipeline (src/vendor/photo) at runtime via ./applyPhoto.js.
 *   /dev/lab/photo?kind=claw|gacha[&q=high|medium|low][&pipe=0][&neon=rect10|rect4|lines|off|auto][&mat=0][&phase=ready]
 *   pipe=0 → production embed as shipped (no pipeline), for side-by-sides.
 *   look v2: [&bg=hall|hall-dim|glow|off|void][&pedestal=plinth|none][&frame=current|close|hero][&bgColor=%230c0914]
 *   are passed to the embed as `look` (with bg off / void the page behind the canvas is the site colour #0c0914).
 * window.__photo: { kind, api, scene, camera, renderer, report, setCam(pos, target, fov), clearCam(), perf(n),
 *                   frames(n), ready, error }
 * Driver: node shots/photoreal/impl/wp1/_src/run.mjs <claw|gacha> <cfg,...> <poses>
 */
import { Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import * as THREE from "three";
import { applyPhoto } from "./applyPhoto.js";
import { lookParams } from "@/components/machines/embed";

type V3 = [number, number, number];
type Api = { dispose(): void; setPhase(p: string): void; debug?: Record<string, unknown>; _debug?: Record<string, unknown> } | null;
interface PhotoLab {
  THREE: typeof THREE;
  kind: string;
  api: Api;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  report: unknown;
  setCam(pos: V3, target: V3, fov?: number): void;
  clearCam(): void;
  perf(n?: number): Promise<{ ms: number; pr: number; w: number; h: number }>;
  frames(n?: number): Promise<void>;
  ready: boolean;
  error?: string;
}
type LabWin = { __photo?: Partial<PhotoLab> };
const W = () => window as unknown as LabWin;

function LabInner() {
  const q = useSearchParams();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const kind = q.get("kind") === "gacha" ? "gacha" : "claw";
    const quality = (q.get("q") ?? "high") as "high" | "medium" | "low";
    const style =
      kind === "claw"
        ? { body: "#27245a", accent: "#ff4fd8", led: "#5cf2ff", trim: 0, size: 1, globe: 0, palette: [] }
        : { body: "#d81e2c", accent: "#c9ccd2", led: "#ff3d9a", trim: 0, size: 1, globe: 0, palette: [] };
    let disposed = false;
    let api: Api = null;
    const lab: Partial<PhotoLab> = { THREE, kind, ready: false };
    W().__photo = lab;
    (async () => {
      try {
        const opts = {
          style,
          title: kind === "claw" ? "MIDNIGHT GRAB" : "CHERRY POP",
          prizes: [],
          assetBase: kind === "claw" ? "/machines/claw/" : "/machines/gacha/",
          environment: "arcade",
          quality,
          interactive: true,
          muted: true,
          debug: true,
          seed: 7,
          look: lookParams(q.toString()), // look v2
        };
        if (kind === "claw") {
          const mod = (await import("@/vendor/claw/embed.js")) as unknown as { createClawMachine: (e: HTMLElement, o: object) => Promise<Api> };
          api = await mod.createClawMachine(el, opts);
        } else {
          const mod = (await import("@/vendor/gacha/embed.js")) as unknown as { createGachaMachine: (e: HTMLElement, o: object) => Promise<Api> };
          api = await mod.createGachaMachine(el, opts);
        }
        if (disposed) {
          api?.dispose();
          return;
        }
        const a = api!;
        lab.api = a;
        let override: { pos: THREE.Vector3; tgt: THREE.Vector3; fov: number } | null = null;
        let scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer;
        let renderOnce: () => void;
        const applyCam = () => {
          if (!override) return;
          camera.position.copy(override.pos);
          camera.lookAt(override.tgt);
          if (Math.abs(camera.fov - override.fov) > 1e-4) {
            camera.fov = override.fov;
            camera.updateProjectionMatrix();
          }
        };
        if (kind === "claw") {
          const d = a.debug as { scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; env: { render(): void } };
          ({ scene, camera, renderer } = d);
          const orig = d.env.render.bind(d.env);
          d.env.render = () => {
            applyCam();
            orig();
          };
          renderOnce = () => d.env.render();
        } else {
          const st = (a._debug as { stage: { scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; controls: { update(dt?: number): void }; render(dt?: number): void } }).stage;
          ({ scene, camera, renderer } = st);
          const origUpdate = st.controls.update.bind(st.controls);
          st.controls.update = (dt?: number) => {
            if (override) applyCam();
            else origUpdate(dt);
          };
          renderOnce = () => st.render(1 / 60);
        }
        Object.assign(lab, { scene, camera, renderer });
        if (q.get("pipe") !== "0") {
          const neon = (q.get("neon") ?? "auto") as "auto" | "rect10" | "rect4" | "lines" | "off";
          const res = await applyPhoto(
            { kind, api: a, scene, camera, renderer },
            { quality, neon, materials: q.get("mat") !== "0", neonK: q.get("neonK") ? Number(q.get("neonK")) : undefined },
          );
          lab.report = res.report;
          console.info("[photo-lab]", res.report);
        }
        lab.setCam = (pos, tgt, fov) => {
          override = { pos: new THREE.Vector3(...pos), tgt: new THREE.Vector3(...tgt), fov: fov ?? camera.fov };
        };
        lab.clearCam = () => {
          override = null;
        };
        lab.frames = (n = 3) =>
          new Promise<void>((res) => {
            let k = 0;
            const f = () => (++k >= n ? res() : requestAnimationFrame(f));
            requestAnimationFrame(f);
          });
        // ms/frame of the full frame (hall tick + reflection + composer), GPU-synchronised with readPixels
        lab.perf = async (n = 40) => {
          const gl = renderer.getContext();
          const px = new Uint8Array(4);
          for (let i = 0; i < 10; i++) renderOnce();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const t = performance.now();
          for (let i = 0; i < n; i++) renderOnce();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const size = renderer.getDrawingBufferSize(new THREE.Vector2());
          return { ms: +((performance.now() - t) / n).toFixed(2), pr: renderer.getPixelRatio(), w: size.x, h: size.y };
        };
        if (q.get("phase")) a.setPhase(q.get("phase")!);
        lab.ready = true;
      } catch (e) {
        lab.error = String((e as Error)?.stack || e);
        console.error(e);
      }
    })();
    return () => {
      disposed = true;
      api?.dispose();
      if (W().__photo === lab) delete W().__photo;
    };
  }, [q]);
  // look v2: the site's page colour behind a transparent canvas (bg off / void)
  return <div ref={host} style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#0c0914" }} />;
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <LabInner />
    </Suspense>
  );
}
