"use client";

/*
 * Raster-pipeline lab (dev only, no production code depends on it).
 *   /dev/lab/raster?kind=claw|gacha&env=arcade|studio&quality=high|low&dpr=1.5
 * Mounts the vendored factory directly with debug: true and exposes window.__rasterLab:
 *   setCam([x,y,z],[tx,ty,tz],fov) / clearCam()  — overrides the embed's camera every frame
 *   render() — one synchronous frame;  capture() — render + canvas.toDataURL (same task, no preserveDrawingBuffer needed)
 *   THREE, api, plus the embed internals (scene, camera, renderer, composer, passes ...)
 * Experiments are driven from playwright via page.evaluate (see scratchpad/lab/raster/*.mjs).
 */
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import * as THREE from "three";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    __rasterLab?: any;
    __rasterLabReady?: boolean;
    __rasterLabError?: string;
  }
}

const CLAW_STYLE = { body: "#141b3c", accent: "#8a5cff", trim: 0, size: 2, led: "#22e6ff", globe: 0, palette: ["#7b3fe4", "#2f6bff", "#c0c6d0", "#a98bff", "#ffffff"] };
const GACHA_STYLE = { body: "#c8102e", accent: "#f4f4f4", trim: 0, size: 1, led: "#ffffff", globe: 0, palette: ["#ff4d6d", "#ffb703", "#8ecae6", "#90e0a0", "#c77dff", "#ffffff"] };
const PRIZES = [
  { index: 0, label: "Legend", rarity: 3 },
  { index: 1, label: "Epic", rarity: 2 },
  { index: 2, label: "Rare", rarity: 1 },
  { index: 3, label: "Common", rarity: 0 },
];

function Lab() {
  const q = useSearchParams();
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("loading");

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const kind = q.get("kind") ?? "claw";
    const env = q.get("env") ?? "arcade";
    const quality = q.get("quality") ?? "high";
    const ac = new AbortController();
    let api: any = null;
    let disposed = false;
    (async () => {
      const addons = {
        SMAAPass: (await import("three/addons/postprocessing/SMAAPass.js")).SMAAPass,
        ShaderPass: (await import("three/addons/postprocessing/ShaderPass.js")).ShaderPass,
        FXAAShader: (await import("three/addons/shaders/FXAAShader.js")).FXAAShader,
        OutputPass: (await import("three/addons/postprocessing/OutputPass.js")).OutputPass,
        GTAOPass: (await import("three/addons/postprocessing/GTAOPass.js")).GTAOPass,
        RenderPass: (await import("three/addons/postprocessing/RenderPass.js")).RenderPass,
        UnrealBloomPass: (await import("three/addons/postprocessing/UnrealBloomPass.js")).UnrealBloomPass,
      };
      const lab: any = { kind, env, quality, THREE, addons, cam: null };
      if (kind === "claw") {
        const { createClawMachine } = await import("@/vendor/claw/embed.js");
        api = await (createClawMachine as any)(el, {
          style: CLAW_STYLE, title: "MIDNIGHT GRAB", prizes: PRIZES, assetBase: "/machines/claw/",
          environment: env, quality, interactive: true, muted: true, seed: 424242, debug: true, idleMargin: 1.14, signal: ac.signal,
        });
        const d = api.debug;
        Object.assign(lab, { api, scene: d.scene, camera: d.camera, renderer: d.renderer, env: d.env, cabinet: d.cabinet, game: d.game });
        const origRender = d.env.render;
        lab.rawRender = origRender;
        d.env.render = () => {
          lab.applyCam();
          lab.beforeRender?.();
          origRender();
          lab.afterRender?.();
        };
        lab.render = () => d.env.render();
        Object.defineProperty(lab, "composer", { get: () => d.env.composer });
        Object.defineProperty(lab, "bloom", { get: () => d.env.bloom });
      } else {
        const { createGachaMachine } = await import("@/vendor/gacha/embed.js");
        api = await (createGachaMachine as any)(el, {
          style: GACHA_STYLE, title: "CHERRY POP", prizes: PRIZES, assetBase: "/machines/gacha/",
          environment: env, quality, interactive: true, muted: true, seed: 424242, debug: true, signal: ac.signal,
        });
        const d = api._debug;
        const stage = d.stage;
        Object.assign(lab, { api, stage, machine: d.machine, scene: stage.scene, camera: stage.camera, renderer: stage.renderer, controls: stage.controls });
        const origRender = stage.render.bind(stage);
        const origCtl = stage.controls.update.bind(stage.controls);
        lab.rawRender = origRender;
        stage.controls.update = (...a: any[]) => (lab.cam ? false : origCtl(...a));
        stage.render = (dt?: number) => {
          lab.applyCam();
          lab.beforeRender?.();
          origRender(dt);
          lab.afterRender?.();
        };
        lab.render = () => stage.render(0);
        Object.defineProperty(lab, "composer", { get: () => stage.post?.composer });
        Object.defineProperty(lab, "post", { get: () => stage.post });
        Object.defineProperty(lab, "bloom", { get: () => stage.post?.bloom });
      }
      lab.applyCam = () => {
        const c = lab.cam;
        if (!c) return;
        const cam = lab.camera;
        cam.position.set(...c.pos);
        cam.lookAt(new THREE.Vector3(...c.target));
        if (c.fov && cam.fov !== c.fov) {
          cam.fov = c.fov;
          cam.updateProjectionMatrix();
        }
      };
      lab.setCam = (pos: number[], target: number[], fov?: number) => {
        lab.cam = { pos, target, fov };
        if (lab.controls) lab.controls.target.set(...target);
      };
      lab.clearCam = () => {
        lab.cam = null;
      };
      lab.capture = (type = "image/png") => {
        lab.render();
        return lab.renderer.domElement.toDataURL(type);
      };
      lab.find = (name: string) => lab.scene.getObjectByName(name);
      lab.meshes = () => {
        const out: any[] = [];
        lab.scene.traverse((o: any) => {
          if (!o.isMesh) return;
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          out.push({ name: o.name, vis: o.visible, mats: ms.map((m: any) => `${m.type}:${m.name || ""}:t${m.transparent ? 1 : 0}:o${(m.opacity ?? 1).toFixed(2)}:b${m.blending}`) });
        });
        return out;
      };
      if (disposed) return;
      window.__rasterLab = lab;
      window.__rasterLabReady = true;
      setStatus("ready");
    })().catch((e) => {
      if (e?.name === "AbortError") return;
      console.error(e);
      window.__rasterLabError = String(e?.stack || e);
      setStatus("error: " + String(e));
    });
    return () => {
      disposed = true;
      ac.abort();
      try {
        api?.dispose();
      } catch {
        /* ignore */
      }
      window.__rasterLab = undefined;
      window.__rasterLabReady = false;
    };
  }, [q]);

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 9999, background: "#000" }}>
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
      {status !== "ready" && <div style={{ position: "absolute", left: 8, top: 8, color: "#fff", font: "12px monospace" }}>{status}</div>}
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Lab />
    </Suspense>
  );
}
