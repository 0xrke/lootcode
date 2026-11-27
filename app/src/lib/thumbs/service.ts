"use client";

/**
 * Offscreen still renderer for machine cards (singleton, client only).
 *
 * - One hidden, off-viewport container per machine kind; the vendored embed is created lazily with
 *   `interactive: false` (its render loop stays paused while the container is off-screen, so an idle host
 *   costs no GPU time) and reused for every still of that kind: setStyle + setTitle → snapshot.
 * - Requests run strictly one at a time (grouped by kind), so at most one WebGL context per kind exists
 *   (two in total). Both are disposed (WebGL context released) after IDLE_MS without requests.
 * - Results are cached in memory (object URLs) and in IndexedDB, keyed by `thumbKey` (kind + style +
 *   title + THUMB_VERSION).
 */

import { productLook } from "@/vendor/photo/look.js";
import { productionLook } from "@/components/machines/embed";
import { machineLook } from "@/lib/style/derive";
import { ASSET_BASE, loadEmbedFactory, type MachineEmbed } from "./embeds";
import { idbGet, idbPut } from "./idb";
import { THUMB_H, THUMB_W, thumbKey, type ThumbKind, type ThumbSpec } from "./key";

const IDLE_MS = 8_000;

/**
 * Per-kind snapshot framing. look v2: both stills use the 'hero' frame (the whole machine ≈ 90 % of the card height,
 * 3/4 view), so no extra air any more (the claw's old 'current' fit needed zoomOut 1.38).
 */
export const thumbTuning: Record<ThumbKind, { zoomOut: number }> = { 0: { zoomOut: 1 }, 1: { zoomOut: 1 } };
/** look v2: the production still look of each kind; look v4: the live stage's production look (tinted glow sweep,
 *  'hero', gacha gv 2) plus the tone of the still's colours (switched per still with setLook, no remount). */
const stillLook = (kind: ThumbKind, spec: ThumbSpec) => ({ ...productLook(kind === 1 ? "claw" : "gacha", false), ...productionLook(kind), tone: toneOf(spec) });
const toneOf = (spec: ThumbSpec) => machineLook(spec.kind, spec.style).tone;
const MIME = "image/webp";

interface Host {
  el: HTMLDivElement;
  api: MachineEmbed | null;
  ready: Promise<MachineEmbed> | null;
  ctrl: AbortController;
}

interface Job {
  key: string;
  spec: ThumbSpec;
  refs: number;
  started: boolean;
  promise: Promise<Blob>;
  resolve: (b: Blob) => void;
  reject: (e: unknown) => void;
}

const hosts: Partial<Record<ThumbKind, Host>> = {};
const failed = new Set<ThumbKind>();
const queue: Job[] = [];
const jobs = new Map<string, Job>();
const urls = new Map<string, string>();
const idbLookups = new Map<string, Promise<Blob | null>>();
let pumping = false;
let lastKind: ThumbKind | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

/** Debug counters (dev page / perf checks): live embed hosts and stills rendered in this tab. */
export const thumbStats = { rendered: 0, hostsCreated: 0, hostsDisposed: 0, live: () => Object.values(hosts).filter(Boolean).length };

const abortError = () => new DOMException("Aborted", "AbortError");
const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const yieldToMain = () =>
  new Promise<void>((r) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => r(), { timeout: 300 });
    else setTimeout(r, 16);
  });

/** Whether the client renderer may run at all on this device. */
export function clientThumbsEnabled(kind: ThumbKind): boolean {
  if (typeof window === "undefined" || failed.has(kind)) return false;
  const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
  return !conn?.saveData;
}

function makeHost(kind: ThumbKind, spec: ThumbSpec): Host {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.dataset.thumbHost = kind === 1 ? "claw" : "gacha";
  // off the viewport (the embeds pause their loop via IntersectionObserver), 3:4 so the camera fit matches the still
  el.style.cssText = "position:fixed;left:-12000px;top:0;width:300px;height:400px;pointer-events:none;contain:strict;overflow:hidden;";
  document.body.appendChild(el);
  const ctrl = new AbortController();
  const host: Host = { el, api: null, ready: null, ctrl };
  host.ready = loadEmbedFactory(kind)
    .then((create) =>
      create(el, {
        style: { ...spec.style },
        title: spec.title,
        prizes: [],
        assetBase: ASSET_BASE[kind],
        quality: "high",
        environment: "arcade",
        interactive: false,
        muted: true,
        signal: ctrl.signal,
        seed: 7,
        look: stillLook(kind, spec),
      }),
    )
    .then((api) => {
      if (ctrl.signal.aborted) {
        api.dispose();
        throw abortError();
      }
      host.api = api;
      return api;
    });
  thumbStats.hostsCreated++;
  return host;
}

function disposeHost(kind: ThumbKind) {
  const h = hosts[kind];
  if (!h) return;
  delete hosts[kind];
  h.ctrl.abort();
  try {
    h.api?.dispose();
  } catch {
    /* ignore */
  }
  h.ready?.catch(() => {});
  h.el.remove();
  thumbStats.hostsDisposed++;
}

export function disposeThumbRenderers() {
  disposeHost(0);
  disposeHost(1);
}

function armIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (!pumping && queue.length === 0) disposeThumbRenderers();
  }, IDLE_MS);
}

async function renderNow(spec: ThumbSpec): Promise<Blob> {
  const { kind } = spec;
  let host = hosts[kind];
  if (!host) host = hosts[kind] = makeHost(kind, spec);
  const api = await host.ready!;
  api.setStyle({ ...spec.style });
  api.setLook?.({ tone: toneOf(spec) }); // look v4: the backdrop lights in this still's colours
  api.setTitle(spec.title);
  // the host's render loop is paused (off-screen), so env / probe re-captures that setStyle queued run here
  await api.whenLookReady?.();
  // let the new materials / marquee texture reach the GPU before reading the frame back
  await raf();
  await raf();
  // 'ultra': rendered at 2x on the high tier, then downscaled (SSAA) — the same look as the live stage
  const blob = await api.snapshot({ width: THUMB_W, height: THUMB_H, type: MIME, quality: "ultra", encoderQuality: 0.9, ...thumbTuning[kind] });
  if (!blob || blob.size < 1000) throw new Error("empty snapshot");
  thumbStats.rendered++;
  return blob;
}

function nextJob(): Job | undefined {
  let i = lastKind === null ? 0 : queue.findIndex((j) => j.spec.kind === lastKind);
  if (i < 0) i = 0;
  return queue.splice(i, 1)[0];
}

async function pump() {
  if (pumping) return;
  pumping = true;
  if (idleTimer) clearTimeout(idleTimer);
  try {
    for (let job = nextJob(); job; job = nextJob()) {
      const kind = job.spec.kind;
      // both kinds stay mounted until the idle timeout: recreating an embed (shader compile, physics) is the costly part
      lastKind = kind;
      job.started = true;
      try {
        job.resolve(await renderNow(job.spec));
      } catch (e) {
        if ((e as Error)?.name !== "AbortError") {
          console.warn("[thumbs] render failed", kind, e);
          failed.add(kind);
          disposeHost(kind);
          for (const j of queue.splice(0).filter((q) => q.spec.kind === kind)) {
            jobs.delete(j.key);
            j.reject(e);
          }
        }
        job.reject(e);
      } finally {
        jobs.delete(job.key);
      }
      await yieldToMain();
    }
  } finally {
    pumping = false;
    armIdle();
  }
}

/** Queue one still (deduplicated by key). Aborting the signal drops the request if it has not started yet. */
export function renderThumbBlob(spec: ThumbSpec, signal?: AbortSignal): Promise<Blob> {
  if (signal?.aborted) return Promise.reject(abortError());
  const key = thumbKey(spec);
  let job = jobs.get(key);
  if (!job) {
    let resolve!: (b: Blob) => void, reject!: (e: unknown) => void;
    const promise = new Promise<Blob>((a, b) => ((resolve = a), (reject = b)));
    job = { key, spec, refs: 0, started: false, promise, resolve, reject };
    jobs.set(key, job);
    queue.push(job);
    // every finished still lands in the caches, even when its requester has gone meanwhile
    promise.then(
      (b) => {
        if (!urls.has(key)) {
          urlFor(key, b);
          void idbPut(key, b);
        }
      },
      () => {},
    );
    void pump();
  }
  const j = job;
  j.refs++;
  if (!signal) return j.promise;
  return new Promise<Blob>((resolve, reject) => {
    const onAbort = () => {
      j.refs--;
      if (!j.started && j.refs <= 0) {
        const i = queue.indexOf(j);
        if (i >= 0) queue.splice(i, 1);
        jobs.delete(j.key);
        j.reject(abortError());
      }
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    j.promise.then(
      (b) => {
        signal.removeEventListener("abort", onAbort);
        resolve(b);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

/** Cached object URL for a key, if this tab already has it (memory only, synchronous). */
export const cachedThumbUrl = (key: string) => urls.get(key) ?? null;

/** Object URL of the still: memory → IndexedDB → render. */
export async function getThumbUrl(spec: ThumbSpec, signal?: AbortSignal): Promise<string> {
  const key = thumbKey(spec);
  const hit = urls.get(key);
  if (hit) return hit;
  let stored = idbLookups.get(key);
  if (!stored) {
    stored = idbGet(key);
    idbLookups.set(key, stored);
    void stored.finally(() => idbLookups.delete(key));
  }
  const fromDb = await stored;
  if (signal?.aborted) throw abortError();
  if (fromDb) return urlFor(key, fromDb);
  // each caller holds its own reference on the (deduplicated) render job
  return urlFor(key, await renderThumbBlob(spec, signal));
}

function urlFor(key: string, blob: Blob): string {
  let url = urls.get(key);
  if (!url) {
    url = URL.createObjectURL(blob);
    urls.set(key, url);
  }
  return url;
}
