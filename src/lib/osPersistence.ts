import { VirtualFileItem } from '../types/os';

const WORKSPACE_DB_NAME = 'saffonixos_workspace_db';
const WORKSPACE_DB_VERSION = 1;
const STORE_CUSTOMIZATIONS = 'customizations';
const STORE_FILES = 'files';
const STORE_MEDIA = 'media';

const FILES_META_IDB_KEY = 'files_list_v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let serverKvCachePromise: Promise<Record<string, unknown>> | null = null;

interface StoredMediaRecord {
  buffer: ArrayBuffer;
  type: string;
}

function openWorkspaceDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(WORKSPACE_DB_NAME, WORKSPACE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CUSTOMIZATIONS)) {
          db.createObjectStore(STORE_CUSTOMIZATIONS);
        }
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          db.createObjectStore(STORE_FILES);
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          db.createObjectStore(STORE_MEDIA);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export async function fetchAllServerKV(forceRefresh = false): Promise<Record<string, unknown>> {
  if (typeof window === 'undefined') return {};
  if (!forceRefresh && serverKvCachePromise) return serverKvCachePromise;
  serverKvCachePromise = fetch('/api/os/kv', { cache: 'no-store' })
    .then(async (r) => {
      if (!r.ok) return {};
      const data = (await r.json()) as { kv?: Record<string, unknown> };
      return data.kv && typeof data.kv === 'object' ? data.kv : {};
    })
    .catch(() => ({}));
  return serverKvCachePromise;
}

export async function readServerKV<T>(key: string): Promise<T | null> {
  const all = await fetchAllServerKV();
  return key in all ? (all[key] as T) : null;
}

export async function writeServerKV(key: string, value: unknown): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await fetch(`/api/os/kv/${encodeURIComponent(key)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ value }),
    });
  } catch {
    // ignore transient offline error; local IDB & localStorage preserve state
  }
}

export async function deleteServerKV(key: string): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await fetch(`/api/os/kv/${encodeURIComponent(key)}`, { method: 'DELETE' });
  } catch {
    // ignore
  }
}

export async function readCustomizationIDB<T>(key: string): Promise<T | null> {
  const db = await openWorkspaceDB();
  let idbVal: T | null = null;
  if (db) {
    idbVal = await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_CUSTOMIZATIONS, 'readonly');
        const req = tx.objectStore(STORE_CUSTOMIZATIONS).get(key);
        req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  if (idbVal !== null) return idbVal;
  const fromServer = await readServerKV<T>(key);
  if (fromServer !== null && db) {
    // Backfill IDB silently
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_CUSTOMIZATIONS, 'readwrite');
        tx.objectStore(STORE_CUSTOMIZATIONS).put(fromServer, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  return fromServer;
}

export async function writeCustomizationIDB<T>(key: string, value: T): Promise<void> {
  const db = await openWorkspaceDB();
  const idbPromise = db
    ? new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_CUSTOMIZATIONS, 'readwrite');
          tx.objectStore(STORE_CUSTOMIZATIONS).put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      })
    : Promise.resolve();

  await Promise.all([idbPromise, writeServerKV(key, value)]);
}

export function safeLocalStorageGet<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function safeLocalStorageSet(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors; IndexedDB & server vault hold authoritative copy
  }
}

export async function saveMediaBlobIDB(mediaId: string, blob: Blob): Promise<void> {
  const buffer = await blob.arrayBuffer();
  const mimeType = blob.type || 'application/octet-stream';
  const record: StoredMediaRecord = { buffer, type: mimeType };

  const db = await openWorkspaceDB();
  const idbSave = db
    ? new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_MEDIA, 'readwrite');
          tx.objectStore(STORE_MEDIA).put(record, mediaId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      })
    : Promise.resolve();

  const serverSave =
    typeof window !== 'undefined'
      ? fetch(`/api/os/media/${encodeURIComponent(mediaId)}`, {
          method: 'PUT',
          headers: { 'x-media-mime': mimeType },
          body: buffer,
        })
          .then(() => undefined)
          .catch(() => undefined)
      : Promise.resolve();

  await Promise.all([idbSave, serverSave]);
}

export async function getMediaBlobIDB(mediaId: string): Promise<Blob | null> {
  const db = await openWorkspaceDB();
  if (db) {
    const localResult = await new Promise<Blob | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_MEDIA, 'readonly');
        const req = tx.objectStore(STORE_MEDIA).get(mediaId);
        req.onsuccess = () => {
          const res = req.result;
          if (res instanceof Blob) {
            resolve(res);
          } else if (
            res &&
            typeof res === 'object' &&
            'buffer' in res &&
            res.buffer instanceof ArrayBuffer
          ) {
            const rec = res as StoredMediaRecord;
            resolve(new Blob([rec.buffer], { type: rec.type || 'application/octet-stream' }));
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (localResult) return localResult;
  }

  // Fallback to Server Persistent Media Vault if browser IDB was cleared across reboot
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch(`/api/os/media/${encodeURIComponent(mediaId)}`);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0) {
          // Restore back into IDB quietly
          const buf = await blob.arrayBuffer();
          if (db) {
            await new Promise<void>((resolve) => {
              try {
                const tx = db.transaction(STORE_MEDIA, 'readwrite');
                tx.objectStore(STORE_MEDIA).put(
                  { buffer: buf, type: blob.type || 'application/octet-stream' },
                  mediaId
                );
                tx.oncomplete = () => resolve();
                tx.onerror = () => resolve();
              } catch {
                resolve();
              }
            });
          }
          return blob;
        }
      }
    } catch {
      // ignore fetch errors
    }
  }

  return null;
}

export async function deleteMediaBlobIDB(mediaId: string): Promise<void> {
  const db = await openWorkspaceDB();
  const idbDel = db
    ? new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_MEDIA, 'readwrite');
          tx.objectStore(STORE_MEDIA).delete(mediaId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      })
    : Promise.resolve();

  const serverDel =
    typeof window !== 'undefined'
      ? fetch(`/api/os/media/${encodeURIComponent(mediaId)}`, { method: 'DELETE' })
          .then(() => undefined)
          .catch(() => undefined)
      : Promise.resolve();

  await Promise.all([idbDel, serverDel]);
}

export async function pruneOrphanedMediaIDB(activeMediaIds: Set<string>): Promise<void> {
  const db = await openWorkspaceDB();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        const store = tx.objectStore(STORE_MEDIA);
        const keysReq = store.getAllKeys();
        keysReq.onsuccess = () => {
          const keys = keysReq.result ?? [];
          for (const k of keys) {
            if (typeof k === 'string' && !k.startsWith('book-pdf-') && !activeMediaIds.has(k)) {
              store.delete(k);
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  if (typeof window !== 'undefined') {
    void fetch('/api/os/media/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepIds: Array.from(activeMediaIds) }),
    }).catch(() => {});
  }
}

function stripRuntimeObjectUrls(items: VirtualFileItem[]): VirtualFileItem[] {
  return items.map((item) => {
    if (!item.mediaId) return item;
    const copy = { ...item };
    if (copy.imageUrl?.startsWith('blob:')) {
      delete copy.imageUrl;
    }
    if (copy.videoUrl?.startsWith('blob:')) {
      delete copy.videoUrl;
    }
    return copy;
  });
}

export async function persistFilesIDB(items: VirtualFileItem[]): Promise<void> {
  const serializable = stripRuntimeObjectUrls(items);
  const db = await openWorkspaceDB();
  const idbSave = db
    ? new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_FILES, 'readwrite');
          tx.objectStore(STORE_FILES).put(serializable, FILES_META_IDB_KEY);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      })
    : Promise.resolve();

  await Promise.all([idbSave, writeServerKV(FILES_META_IDB_KEY, serializable)]);
}

export async function loadFilesFromIDB(): Promise<VirtualFileItem[] | null> {
  const db = await openWorkspaceDB();

  let stored: VirtualFileItem[] | null = null;
  if (db) {
    stored = await new Promise<VirtualFileItem[] | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_FILES, 'readonly');
        const req = tx.objectStore(STORE_FILES).get(FILES_META_IDB_KEY);
        req.onsuccess = () => {
          resolve(Array.isArray(req.result) ? (req.result as VirtualFileItem[]) : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  // Fallback to Server Persistent KV if IDB was empty or wiped after reboot
  const serverStored = await readServerKV<VirtualFileItem[]>(FILES_META_IDB_KEY);

  // Merge non-destructively so neither local IDB nor server vault loses newer items
  let merged: VirtualFileItem[] | null = null;
  if (Array.isArray(stored) && Array.isArray(serverStored)) {
    const byId = new Map<string, VirtualFileItem>();
    for (const item of serverStored) {
      byId.set(item.id, item);
    }
    for (const item of stored) {
      const existing = byId.get(item.id);
      if (
        !existing ||
        new Date(item.updatedAt).getTime() >= new Date(existing.updatedAt).getTime()
      ) {
        byId.set(item.id, item);
      }
    }
    merged = Array.from(byId.values());
  } else {
    merged = stored ?? (Array.isArray(serverStored) ? serverStored : null);
  }

  if (!merged) return null;

  const hydrated = await Promise.all(
    merged.map(async (item) => {
      if (!item.mediaId) return item;
      const blob = await getMediaBlobIDB(item.mediaId);
      if (!blob) return item;
      const objectUrl = URL.createObjectURL(blob);
      if (item.kind === 'video') {
        return { ...item, videoUrl: objectUrl };
      }
      if (item.kind === 'image') {
        return { ...item, imageUrl: objectUrl };
      }
      return item;
    })
  );

  return hydrated;
}
