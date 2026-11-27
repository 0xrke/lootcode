"use client";

/*
 * Look-dev lead lab: combined photoreal recipe (dev only, not linked anywhere). Same __lab contract as /dev/lab/materials
 * plus addons (Reflector, RectAreaLightUniformsLib, SMAAPass) so injected scripts can add area lights / floor reflections.
 *   /dev/lab/materials?kind=claw|gacha[&body=27245a&accent=ff4fd8&led=5cf2ff&trim=0&globe=0&size=1&env=arcade&phase=ready]
 * Mounts the vendored factory directly with opts.debug and exposes window.__lab:
 *   { THREE, api, kind, scene, camera, renderer, root, setCam(pos, target, fov), clearCam(), loadTex(url, srgb), ready }
 * setCam() overrides the embed's own camera rig at render time (both machines), so a playwright script can frame
 * close-ups; experiment code is injected by the script and works on the live scene through __lab.
 */
import { Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import * as THREE from "three";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";

type V3 = [number, number, number];
interface Lab {
  THREE: typeof THREE;
  addons: { GTAOPass: typeof GTAOPass; SMAAPass: typeof SMAAPass; Reflector: typeof Reflector; RectAreaLightUniformsLib: typeof RectAreaLightUniformsLib };
  kind: string;
  api: unknown;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  setCam(pos: V3, target: V3, fov?: number): void;
  clearCam(): void;
  loadTex(url: string, srgb?: boolean): Promise<THREE.Texture>;
  frames(n?: number): Promise<void>;
  ready: boolean;
  error?: string;
}

type LabWin = { __lab?: Partial<Lab> };
const W = () => window as unknown as LabWin;

const col = (v: string | null, fb: string) => (v ? (v.startsWith("#") ? v : `#${v}`) : fb);

function LabInner() {
  const q = useSearchParams();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const kind = q.get("kind") === "gacha" ? "gacha" : "claw";
    const style = {
      body: col(q.get("body"), kind === "claw" ? "#27245a" : "#d81e2c"),
      accent: col(q.get("accent"), kind === "claw" ? "#ff4fd8" : "#c9ccd2"),
      led: col(q.get("led"), kind === "claw" ? "#5cf2ff" : "#ff3d9a"),
      trim: Number(q.get("trim") ?? 0),
      size: Number(q.get("size") ?? 1),
      globe: Number(q.get("globe") ?? 0),
      palette: (q.get("palette") ?? "").split(",").filter(Boolean).map((c) => col(c, "#ffffff")),
    };
    let disposed = false;
    let api: { dispose(): void; setPhase(p: string): void; debug?: Record<string, unknown>; _debug?: Record<string, unknown> } | null = null;
    const lab: Partial<Lab> = { THREE, addons: { GTAOPass, SMAAPass, Reflector, RectAreaLightUniformsLib }, kind, ready: false };
    W().__lab = lab;
    (async () => {
      try {
        const mod =
          kind === "claw"
            ? ((await import("@/vendor/claw/embed.js")) as unknown as { createClawMachine: (e: HTMLElement, o: object) => Promise<typeof api> })
            : null;
        const gmod =
          kind === "gacha"
            ? ((await import("@/vendor/gacha/embed.js")) as unknown as { createGachaMachine: (e: HTMLElement, o: object) => Promise<typeof api> })
            : null;
        const opts = {
          style,
          title: q.get("title") ?? (kind === "claw" ? "MIDNIGHT GRAB" : "CHERRY POP"),
          prizes: [],
          assetBase: kind === "claw" ? "/machines/claw/" : "/machines/gacha/",
          environment: q.get("env") ?? "arcade",
          quality: q.get("q") ?? "high",
          interactive: true,
          muted: true,
          debug: true,
          seed: 7,
        };
        api = mod ? await mod.createClawMachine(el, opts) : await gmod!.createGachaMachine(el, opts);
        if (disposed) {
          api?.dispose();
          return;
        }
        const a = api!;
        lab.api = a;
        let override: { pos: THREE.Vector3; tgt: THREE.Vector3; fov: number } | null = null;
        let scene: THREE.Scene, camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer;
        const apply = () => {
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
            apply();
            orig();
          };
        } else {
          const st = (a._debug as { stage: { scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; controls: { update(dt?: number): void }; render(dt?: number): void } }).stage;
          ({ scene, camera, renderer } = st);
          const origUpdate = st.controls.update.bind(st.controls);
          st.controls.update = (dt?: number) => {
            if (override) apply();
            else origUpdate(dt);
          };
        }
        lab.scene = scene;
        lab.camera = camera;
        lab.renderer = renderer;
        lab.setCam = (pos, tgt, fov) => {
          override = { pos: new THREE.Vector3(...pos), tgt: new THREE.Vector3(...tgt), fov: fov ?? camera.fov };
        };
        lab.clearCam = () => {
          override = null;
        };
        const loader = new THREE.TextureLoader();
        lab.loadTex = async (url, srgb = false) => {
          const t = await loader.loadAsync(url);
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.anisotropy = renderer.capabilities.getMaxAnisotropy();
          t.needsUpdate = true;
          return t;
        };
        lab.frames = (n = 3) =>
          new Promise<void>((res) => {
            let k = 0;
            const f = () => (++k >= n ? res() : requestAnimationFrame(f));
            requestAnimationFrame(f);
          });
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
      if (W().__lab === lab) delete W().__lab;
    };
  }, [q]);
  return <div ref={host} style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#000" }} />;
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <LabInner />
    </Suspense>
  );
}
