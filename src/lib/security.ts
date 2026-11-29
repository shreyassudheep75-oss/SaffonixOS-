import { PasswordConfig } from '../types/os';
import { readServerKV, writeServerKV } from './osPersistence';

export const PASSWORD_STORAGE_KEY = 'saffonixos_password_v1';
const PASSWORD_COOKIE_NAME = 'saffonixos_pw_v1';
const IDB_NAME = 'saffonixos_os_db';
const IDB_STORE = 'security';
const IDB_KEY = 'password_config';

export const DEFAULT_PASSWORD_CONFIG: PasswordConfig = {
  enabled: false,
  hash: '',
  salt: '',
  hint: '',
  requireOnBoot: true,
};

export function generateSalt(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPassword(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback deterministic hash for restricted non-secure origins
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function verifyPassword(
  candidate: string,
  salt: string,
  expectedHash: string
): Promise<boolean> {
  if (!expectedHash || !salt) return false;
  const candidateHash = await hashPassword(candidate, salt);
  return candidateHash === expectedHash;
}

export function normalizePasswordConfig(raw: unknown): PasswordConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Record<string, unknown>;
  if (typeof parsed.enabled !== 'boolean') return null;
  const hash = typeof parsed.hash === 'string' ? parsed.hash : '';
  const salt = typeof parsed.salt === 'string' ? parsed.salt : '';
  return {
    enabled: Boolean(parsed.enabled && hash && salt),
    hash,
    salt,
    hint: typeof parsed.hint === 'string' ? parsed.hint : '',
    requireOnBoot: typeof parsed.requireOnBoot === 'boolean' ? parsed.requireOnBoot : true,
  };
}

function readPasswordCookie(): PasswordConfig | null {
  if (typeof document === 'undefined') return null;
  try {
    const prefix = `${PASSWORD_COOKIE_NAME}=`;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        const decoded = decodeURIComponent(trimmed.slice(prefix.length));
        const normalized = normalizePasswordConfig(JSON.parse(decoded));
        if (normalized) return normalized;
      }
    }
  } catch {
    // ignore cookie parse failure
  }
  return null;
}

function writePasswordCookie(config: PasswordConfig): void {
  if (typeof document === 'undefined') return;
  try {
    const encoded = encodeURIComponent(JSON.stringify(config));
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    const attrs = isHttps
      ? 'path=/; max-age=31536000; SameSite=None; Secure'
      : 'path=/; max-age=31536000; SameSite=Lax';
    document.cookie = `${PASSWORD_COOKIE_NAME}=${encoded}; ${attrs}`;
  } catch {
    // ignore cookie write errors
  }
}

export function loadPasswordConfigSync(): PasswordConfig {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(PASSWORD_STORAGE_KEY);
      if (raw) {
        const normalized = normalizePasswordConfig(JSON.parse(raw));
        if (normalized) return normalized;
      }
    } catch {
      // ignore localStorage read error
    }
  }
  const fromCookie = readPasswordCookie();
  if (fromCookie) {
    try {
      window.localStorage.setItem(PASSWORD_STORAGE_KEY, JSON.stringify(fromCookie));
    } catch {
      // ignore
    }
    return fromCookie;
  }
  return DEFAULT_PASSWORD_CONFIG;
}

function openSecurityIDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readPasswordConfigFromIDB(): Promise<PasswordConfig | null> {
  const db = await openSecurityIDB();
  let localIdb: PasswordConfig | null = null;
  if (db) {
    localIdb = await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(IDB_KEY);
        req.onsuccess = () => {
          resolve(normalizePasswordConfig(req.result));
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  if (localIdb) return localIdb;
  const serverRaw = await readServerKV<unknown>(PASSWORD_STORAGE_KEY);
  const serverNormalized = normalizePasswordConfig(serverRaw);
  if (serverNormalized) {
    void writePasswordConfigToIDB(serverNormalized);
  }
  return serverNormalized;
}

async function writePasswordConfigToIDB(config: PasswordConfig): Promise<void> {
  const db = await openSecurityIDB();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(config, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function savePasswordConfig(config: PasswordConfig): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PASSWORD_STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore storage errors
    }
  }
  writePasswordCookie(config);
  void writePasswordConfigToIDB(config);
  void writeServerKV(PASSWORD_STORAGE_KEY, config);
}
