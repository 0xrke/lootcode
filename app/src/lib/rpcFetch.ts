/**
 * `fetch` for the public devnet L1 RPC.
 *
 * The public endpoint limits each JSON-RPC method per IP over a 10 s window (response headers
 * `x-ratelimit-method-limit`: getProgramAccounts 10, getAccountInfo / getMultipleAccounts 50, most others
 * 100–150) plus ~250 requests / 10 s overall. Rejected requests still count against the window and the
 * `Retry-After: 10` header is not CORS-exposed, so quick retries only dig the hole deeper and every 429 shows
 * up as a red "Failed to load resource" line in the browser console.
 *
 * - Spaces request starts by `GAP_MS` so bursts (page loads, polling loops, React dev double effects) are smoothed.
 * - Keeps a client-side sliding 10 s window per method, a little under the server's limits, and waits for a
 *   free slot instead of tripping the limit.
 * - The window is kept in localStorage, so a full page load (or another tab) does not start from an empty
 *   budget while the server still counts the previous page's requests.
 * - Retries 429 / 5xx itself (after a 429 the method waits out a full window), so web3.js never sees a 429 and
 *   never logs its "Server responded with 429… Retrying" console error. Pair it with `disableRetryOnRateLimit: true`.
 */
const GAP_MS = 80;
const MAX_TRIES = 7;
const WINDOW_MS = 10_500;
/** Client-side budget per method per window (the server's devnet limits minus headroom). */
const METHOD_BUDGET: Record<string, number> = {
  getProgramAccounts: 8,
  getAccountInfo: 40,
  getMultipleAccounts: 40,
  getParsedAccountInfo: 40,
  getTokenAccountsByOwner: 40,
  getParsedTokenAccountsByOwner: 40,
  getSignaturesForAddress: 40,
  getTransaction: 40,
  getParsedTransaction: 40,
  getParsedTransactions: 40,
  sendTransaction: 16,
};
const DEFAULT_BUDGET = 80;
const TOTAL_BUDGET = 200;

let nextSlot = 0;
const recent = new Map<string, number[]>(); // method -> request start times inside the window ("*" = all)
const blockedUntil = new Map<string, number>(); // method -> time a 429'd method may resume

// ---- shared window (localStorage; best effort, per browser profile) ----
const STORE_KEY = "lootcade:rpc-window";
let loaded = false;
function loadShared() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const { r, b } = JSON.parse(raw) as { r?: Record<string, number[]>; b?: Record<string, number> };
    const now = Date.now();
    for (const [m, list] of Object.entries(r ?? {})) recent.set(m, list.filter((t) => typeof t === "number" && t > now - WINDOW_MS && t <= now));
    for (const [m, t] of Object.entries(b ?? {})) if (typeof t === "number" && t > now) blockedUntil.set(m, Math.min(t, now + WINDOW_MS));
  } catch {
    /* blocked storage / bad JSON: start empty */
  }
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function writeShared() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  try {
    const now = Date.now();
    const r: Record<string, number[]> = {};
    for (const [m, list] of recent) {
      const live = list.filter((t) => t > now - WINDOW_MS);
      if (live.length) r[m] = live;
    }
    const b: Record<string, number> = {};
    for (const [m, t] of blockedUntil) if (t > now) b[m] = t;
    localStorage.setItem(STORE_KEY, JSON.stringify({ r, b }));
  } catch {
    /* private mode / quota */
  }
}
function saveShared() {
  saveTimer ??= setTimeout(writeShared, 200);
}
if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => {
    if (loaded) writeShared();
  });

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function methodsOf(init?: RequestInit): string[] {
  if (typeof init?.body !== "string") return [];
  try {
    const b = JSON.parse(init.body) as { method?: string } | { method?: string }[];
    return (Array.isArray(b) ? b : [b]).map((x) => x.method ?? "?");
  } catch {
    return [];
  }
}

/** Ms until `method` may start another request (0 = now). */
function waitFor(method: string, now: number): number {
  const budget = method === "*" ? TOTAL_BUDGET : METHOD_BUDGET[method] ?? DEFAULT_BUDGET;
  const list = (recent.get(method) ?? []).filter((t) => t > now - WINDOW_MS);
  recent.set(method, list);
  const blocked = Math.max(0, (blockedUntil.get(method) ?? 0) - now);
  const full = list.length >= budget ? list[list.length - budget] + WINDOW_MS - now : 0;
  return Math.max(blocked, full);
}

async function slot(methods: string[]): Promise<void> {
  loadShared();
  const keys = ["*", ...methods];
  for (;;) {
    const now = Date.now();
    const wait = Math.max(nextSlot - now, ...keys.map((k) => waitFor(k, now)));
    if (wait <= 0) break;
    await sleep(Math.min(wait, 1_000));
  }
  const at = Date.now();
  nextSlot = at + GAP_MS;
  for (const k of keys) {
    const list = recent.get(k);
    if (list) list.push(at);
    else recent.set(k, [at]);
  }
  saveShared();
}

export const rpcFetch: typeof fetch = async (input, init) => {
  const methods = methodsOf(init);
  for (let i = 0; ; i++) {
    await slot(methods);
    let res: Response | null = null;
    try {
      res = await fetch(input, init);
    } catch (e) {
      if (i >= 3) throw e;
    }
    if (res && res.status !== 429 && res.status < 500) return res;
    if (res && i >= MAX_TRIES - 1) return res;
    if (res?.status === 429) {
      // Retry-After is not readable cross-origin; the server's window is 10 s.
      const until = Date.now() + WINDOW_MS;
      for (const m of methods.length ? methods : ["*"]) blockedUntil.set(m, until);
      saveShared();
    } else {
      await sleep(Math.min(500 * 2 ** i, 8_000));
    }
  }
};
