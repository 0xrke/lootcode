/** Tiny IndexedDB blob cache for rendered stills. Every call is best-effort: failures resolve to null / no-op. */

const DB = "lootcade-thumbs";
const STORE = "stills";
const MAX_ENTRIES = 200;

let dbP: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  dbP ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbP;
}

interface Entry {
  blob: Blob;
  t: number;
}

export async function idbGet(key: string): Promise<Blob | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      req.onsuccess = () => {
        const e = req.result as Entry | undefined;
        resolve(e?.blob instanceof Blob ? e.blob : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbPut(key: string, blob: Blob): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.put({ blob, t: Date.now() } satisfies Entry, key);
    // keep the store bounded: drop the oldest entries beyond MAX_ENTRIES
    const all = store.getAllKeys();
    all.onsuccess = () => {
      const keys = all.result;
      if (keys.length <= MAX_ENTRIES) return;
      const cur = store.openCursor();
      const ages: [IDBValidKey, number][] = [];
      cur.onsuccess = () => {
        const c = cur.result;
        if (c) {
          ages.push([c.key, (c.value as Entry).t ?? 0]);
          c.continue();
          return;
        }
        ages.sort((a, b) => a[1] - b[1]);
        for (const [k] of ages.slice(0, ages.length - MAX_ENTRIES)) store.delete(k);
      };
    };
  } catch {
    /* quota / private mode: memory cache only */
  }
}
