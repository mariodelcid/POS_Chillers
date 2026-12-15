import { describe, it, expect } from 'vitest';
import { createUploadQueue, memoryStore } from '../src/recorder/uploadQueue.js';

const chunk = (id, startedAt) => ({ id, startedAt, endedAt: startedAt + 300000, blob: 'x' });

describe('offline upload queue', () => {
  it('uploads and removes chunks when online', async () => {
    const store = memoryStore();
    const sent = [];
    const q = createUploadQueue({ store, upload: async (i) => { sent.push(i.id); return { ok: true }; } });
    await q.add(chunk('b', 2)); await q.add(chunk('a', 1));
    const r = await q.flush();
    expect(r.uploaded).toBe(2);
    expect(sent).toEqual(['a', 'b']); // oldest first
    expect(await q.size()).toBe(0);
  });

  it('keeps chunks while offline and uploads them when the connection returns', async () => {
    const store = memoryStore();
    let online = false;
    let t = 0;
    const q = createUploadQueue({
      store, now: () => t, baseBackoffMs: 1000,
      upload: async () => { if (!online) throw new Error('network down'); return { ok: true }; },
    });
    await q.add(chunk('a', 1)); await q.add(chunk('b', 2));

    const r1 = await q.flush();
    expect(r1.failed).toBe(1);
    expect(await q.size()).toBe(2); // nothing lost

    // Still in backoff: no attempt
    t = 500;
    expect((await q.flush()).pending).toBe(1);

    online = true; t = 2000;
    const r2 = await q.flush();
    expect(r2.uploaded).toBe(2);
    expect(await q.size()).toBe(0);
  });

  it('backs off exponentially up to 5 minutes', async () => {
    const store = memoryStore();
    let t = 0;
    const q = createUploadQueue({ store, now: () => t, baseBackoffMs: 1000, upload: async () => ({ ok: false }) });
    await q.add(chunk('a', 1));
    const waits = [];
    for (let i = 0; i < 12; i++) {
      await q.flush();
      const [item] = await store.getAll();
      waits.push(item.nextAttemptAt - t);
      t = item.nextAttemptAt;
    }
    expect(waits.slice(0, 4)).toEqual([1000, 2000, 4000, 8000]);
    expect(Math.max(...waits)).toBe(300000);
  });

  it('drops a chunk the server permanently rejects, keeps the rest', async () => {
    const store = memoryStore();
    const q = createUploadQueue({ store, upload: async (i) => (i.id === 'bad' ? { ok: false, retry: false } : { ok: true }) });
    await q.add(chunk('bad', 1)); await q.add(chunk('good', 2));
    const r = await q.flush();
    expect(r).toMatchObject({ dropped: 1, uploaded: 1 });
  });

  it('never runs two uploads of the same chunk at once', async () => {
    const store = memoryStore();
    let calls = 0;
    const q = createUploadQueue({ store, upload: async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return { ok: true }; } });
    await q.add(chunk('a', 1));
    await Promise.all([q.flush(), q.flush(), q.flush()]);
    expect(calls).toBe(1);
  });
});
