import { generateArchipelago, restoreArchipelago, snapshotArchipelago, type Archipelago, type TerrainSnapshot } from '@nearshore/sim';

declare const __WORLD_CACHE_VERSION__: string;

const STORE = 'terrain';
const MAX_WORLDS = 2;
const READ_TIMEOUT_MS = 450;

interface CachedWorld {
  key: string;
  storedAt: number;
  terrain: TerrainSnapshot[];
}

function openCache(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    const request = indexedDB.open('nearshore-world-cache', 1);
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      resolve(null);
    }, READ_TIMEOUT_MS);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('storedAt', 'storedAt');
    };
    request.onsuccess = () => {
      window.clearTimeout(timeout);
      const db = request.result;
      if (timedOut) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
    request.onerror = () => {
      window.clearTimeout(timeout);
      resolve(null);
    };
  });
}

async function readWorld(key: string): Promise<CachedWorld | null> {
  const db = await openCache();
  if (!db) return null;
  try {
    const request = db.transaction(STORE).objectStore(STORE).get(key) as IDBRequest<CachedWorld | undefined>;
    return await new Promise((resolve) => {
      const timeout = window.setTimeout(() => resolve(null), READ_TIMEOUT_MS);
      request.onsuccess = () => {
        window.clearTimeout(timeout);
        resolve(request.result ?? null);
      };
      request.onerror = () => {
        window.clearTimeout(timeout);
        resolve(null);
      };
    });
  } finally {
    db.close();
  }
}

async function writeWorld(key: string, world: Archipelago): Promise<void> {
  const db = await openCache();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const entry: CachedWorld = { key, storedAt: Date.now(), terrain: snapshotArchipelago(world) };
    store.put(entry);
    // Keep the newest two prepared worlds, across build versions.
    const oldest = store.index('storedAt').openKeyCursor(null, 'prev');
    let seen = 0;
    oldest.onsuccess = () => {
      const cursor = oldest.result;
      if (!cursor) return;
      if (++seen > MAX_WORLDS) store.delete(cursor.primaryKey);
      cursor.continue();
    };
  } finally {
    db.close(); // Existing transactions can finish before the connection closes.
  }
}

/** Reuse generated solo terrain. The networked world still uses the shared generator directly. */
export async function loadSoloArchipelago(seed: number): Promise<Archipelago> {
  const version = __WORLD_CACHE_VERSION__;
  if (!version) return generateArchipelago(seed); // Vite dev serves changing source.
  const key = `${version}:${seed}`;
  const start = performance.now();
  try {
    const entry = await readWorld(key);
    if (entry) {
      const world = restoreArchipelago(seed, entry.terrain);
      performance.measure('nearshore: terrain cache hit', { start });
      return world;
    }
  } catch {
    // Storage may be unavailable, or the cached entry may be unreadable.
  }
  const generationStart = performance.now();
  const world = generateArchipelago(seed);
  performance.measure('nearshore: terrain generated', { start: generationStart });
  void writeWorld(key, world).catch(() => {});
  return world;
}
