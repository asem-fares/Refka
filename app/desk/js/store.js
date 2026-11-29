// IndexedDB for the desk: what it needs to keep working without internet.
//   kv      : 'snap:<gym_id>' (desk_snapshot + fetched_at), 'desk' (who is signed in at this desk, chosen gym)
//   ops     : every desk action (op_id key). status 'queued' -> 'done' | 'failed'. Never deleted before it is sent.
//   results : what the server answered per op (op_id key), kept as a log
// If the browser refuses IndexedDB (private window) everything falls back to memory and the shell warns.
const DB_NAME = 'refka-desk', DB_VER = 1;
let dbp = null, memMode = false;
const mem = { kv: new Map(), ops: new Map(), results: new Map() };

function open() {
  if (dbp) return dbp;
  dbp = new Promise(resolve => {
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VER); } catch (e) { memMode = true; return resolve(null); }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('ops')) db.createObjectStore('ops', { keyPath: 'op_id' }).createIndex('gym', 'gym');
      if (!db.objectStoreNames.contains('results')) db.createObjectStore('results', { keyPath: 'op_id' });
    };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); resolve(db); };
    req.onerror = () => { memMode = true; resolve(null); };
    req.onblocked = () => { /* another tab holds an old version; onsuccess follows when it closes */ };
  });
  return dbp;
}
export const isMemoryOnly = () => memMode;

async function tx(store, mode, fn) {
  const db = await open();
  if (!db) return fn(null);
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode), s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}
const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));

export const kv = {
  async get(k) {
    return tx('kv', 'readonly', s => (s ? req2p(s.get(k)) : clone(mem.kv.get(k))));
  },
  async set(k, v) {
    return tx('kv', 'readwrite', s => { if (s) s.put(v, k); else mem.kv.set(k, clone(v)); });
  },
  async del(k) {
    return tx('kv', 'readwrite', s => { if (s) s.delete(k); else mem.kv.delete(k); });
  },
};

export const ops = {
  async all() {
    const list = await tx('ops', 'readonly', s => (s ? req2p(s.getAll()) : [...mem.ops.values()].map(clone)));
    return (list || []).sort((a, b) => (a.seq || 0) - (b.seq || 0));
  },
  async put(op) {
    return tx('ops', 'readwrite', s => { if (s) s.put(op); else mem.ops.set(op.op_id, clone(op)); });
  },
  async putMany(list) {
    return tx('ops', 'readwrite', s => { for (const op of list) { if (s) s.put(op); else mem.ops.set(op.op_id, clone(op)); } });
  },
  async del(id) {
    return tx('ops', 'readwrite', s => { if (s) s.delete(id); else mem.ops.delete(id); });
  },
};

export const results = {
  async put(r) {
    return tx('results', 'readwrite', s => { if (s) s.put(r); else mem.results.set(r.op_id, clone(r)); });
  },
  async get(id) {
    return tx('results', 'readonly', s => (s ? req2p(s.get(id)) : clone(mem.results.get(id))));
  },
};

/** Ask the browser not to evict the desk data under storage pressure (best effort). */
export async function persist() {
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* not supported */ }
}
