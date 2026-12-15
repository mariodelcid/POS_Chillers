// Offline-safe upload queue for audio chunks.
// Chunks are saved to a store first, then uploaded one at a time; a failed upload stays
// in the store and is retried with backoff. Nothing is removed until the server confirms.
//
// store:  { put(item), getAll(), delete(id) }  (IndexedDB in the browser, memory in tests)
// upload: async (item) => { ok: boolean, retry?: boolean }  (retry:false = drop, e.g. rejected file)

const MAX_BACKOFF_MS = 5 * 60 * 1000;

export function createUploadQueue({ store, upload, now = () => Date.now(), baseBackoffMs = 5000 }) {
  let flushing = null;

  async function add(item) {
    await store.put({ ...item, attempts: 0, nextAttemptAt: 0 });
  }

  async function runFlush() {
    const result = { uploaded: 0, failed: 0, dropped: 0, pending: 0 };
    const items = (await store.getAll()).sort((a, b) => a.startedAt - b.startedAt);
    for (const item of items) {
      if (item.nextAttemptAt > now()) { result.pending++; continue; }
      let res;
      try { res = await upload(item); } catch { res = { ok: false, retry: true }; }
      if (res && res.ok) {
        await store.delete(item.id);
        result.uploaded++;
      } else if (res && res.retry === false) {
        await store.delete(item.id);
        result.dropped++;
      } else {
        const attempts = (item.attempts || 0) + 1;
        const wait = Math.min(baseBackoffMs * 2 ** (attempts - 1), MAX_BACKOFF_MS);
        await store.put({ ...item, attempts, nextAttemptAt: now() + wait });
        result.failed++;
        // Network is probably down: stop here and keep the order for the next flush.
        break;
      }
    }
    return result;
  }

  // Only one flush runs at a time; overlapping calls share it.
  function flush() {
    if (!flushing) flushing = runFlush().finally(() => { flushing = null; });
    return flushing;
  }

  async function size() { return (await store.getAll()).length; }

  return { add, flush, size };
}

export function memoryStore() {
  const map = new Map();
  return {
    async put(item) { map.set(item.id, item); },
    async getAll() { return [...map.values()]; },
    async delete(id) { map.delete(id); },
  };
}

// IndexedDB store for the browser. Blobs are stored as-is.
export function idbStore(dbName = 'pos-audio', storeName = 'chunks') {
  const open = () => new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(storeName, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = async (mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(storeName, mode);
      const req = fn(t.objectStore(storeName));
      t.oncomplete = () => { db.close(); resolve(req?.result); };
      t.onerror = () => { db.close(); reject(t.error); };
    });
  };
  return {
    put: (item) => tx('readwrite', (s) => s.put(item)),
    getAll: () => tx('readonly', (s) => s.getAll()),
    delete: (id) => tx('readwrite', (s) => s.delete(id)),
  };
}
