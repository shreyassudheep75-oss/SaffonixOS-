import fs from 'fs';
import path from 'path';
import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users, workspaceBookmarks, workspacePreferences } from './schema.ts';

interface FallbackUser {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  createdAt: string;
  updatedAt: string;
}

interface FallbackBookmark {
  id: number;
  userId: number;
  service: string;
  resourceId: string;
  title: string;
  url: string | null;
  note: string | null;
  createdAt: string;
}

interface FallbackPreferences {
  id: number;
  userId: number;
  defaultService: string;
  dockOrder: string | null;
  updatedAt: string;
}

interface FallbackStoreData {
  nextUserId: number;
  nextBookmarkId: number;
  nextPrefId: number;
  users: FallbackUser[];
  bookmarks: FallbackBookmark[];
  preferences: FallbackPreferences[];
}

const FALLBACK_STORE_PATH = path.resolve('/tmp', 'saffonixos-workspace-store.json');
let dbUnavailableUntil = 0;

function isDbConnectionError(error: unknown): boolean {
  let curr: unknown = error;
  for (let depth = 0; depth < 6 && curr; depth += 1) {
    if (typeof curr === 'object') {
      const rec = curr as { code?: unknown; message?: unknown; cause?: unknown; errors?: unknown[] };
      const code = typeof rec.code === 'string' ? rec.code : '';
      if (
        code === 'ENOENT' ||
        code === 'ECONNREFUSED' ||
        code === 'ECONNRESET' ||
        code === 'ETIMEDOUT' ||
        code === '57P03' ||
        code === '42P01' ||
        code === '28P01' ||
        code === '3D000'
      ) {
        return true;
      }
      const msg = typeof rec.message === 'string' ? rec.message : '';
      if (
        msg.includes('Connection terminated unexpectedly') ||
        msg.includes('connect ENOENT') ||
        msg.includes('connect ECONNREFUSED') ||
        msg.includes('does not exist') ||
        msg.includes('not authorized')
      ) {
        return true;
      }
      if (Array.isArray(rec.errors) && rec.errors.some((sub) => isDbConnectionError(sub))) {
        return true;
      }
      curr = rec.cause;
    } else {
      break;
    }
  }
  return false;
}

function shouldSkipDb(): boolean {
  return Date.now() < dbUnavailableUntil;
}

function markDbTemporarilyUnavailable(): void {
  dbUnavailableUntil = Date.now() + 60_000;
}

function readFallbackStore(): FallbackStoreData {
  try {
    if (fs.existsSync(FALLBACK_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(FALLBACK_STORE_PATH, 'utf8')) as FallbackStoreData;
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.bookmarks)) {
        return parsed;
      }
    }
  } catch {
    // ignore corrupt fallback file and recreate
  }
  return {
    nextUserId: 1,
    nextBookmarkId: 1,
    nextPrefId: 1,
    users: [],
    bookmarks: [],
    preferences: [],
  };
}

function writeFallbackStore(data: FallbackStoreData): void {
  try {
    fs.writeFileSync(FALLBACK_STORE_PATH, JSON.stringify(data), 'utf8');
  } catch {
    // ignore disk write issues
  }
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  if (!shouldSkipDb()) {
    try {
      const result = await db
        .insert(users)
        .values({
          uid,
          email,
          displayName: displayName ?? null,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email,
            displayName: displayName ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();

      return result[0];
    } catch (error) {
      if (!isDbConnectionError(error)) {
        throw new Error('Failed to sync user profile. Please try again.', { cause: error });
      }
      markDbTemporarilyUnavailable();
    }
  }

  const store = readFallbackStore();
  const now = new Date().toISOString();
  const existing = store.users.find((u) => u.uid === uid);
  if (existing) {
    existing.email = email;
    existing.displayName = displayName ?? null;
    existing.updatedAt = now;
    writeFallbackStore(store);
    return {
      ...existing,
      createdAt: new Date(existing.createdAt),
      updatedAt: new Date(existing.updatedAt),
    };
  }

  const created: FallbackUser = {
    id: store.nextUserId++,
    uid,
    email,
    displayName: displayName ?? null,
    createdAt: now,
    updatedAt: now,
  };
  store.users.push(created);
  writeFallbackStore(store);
  return {
    ...created,
    createdAt: new Date(created.createdAt),
    updatedAt: new Date(created.updatedAt),
  };
}

export async function listBookmarksForUser(userId: number) {
  if (!shouldSkipDb()) {
    try {
      return await db
        .select()
        .from(workspaceBookmarks)
        .where(eq(workspaceBookmarks.userId, userId))
        .orderBy(desc(workspaceBookmarks.createdAt));
    } catch (error) {
      if (!isDbConnectionError(error)) {
        throw new Error('Failed to load workspace pins.', { cause: error });
      }
      markDbTemporarilyUnavailable();
    }
  }

  const store = readFallbackStore();
  return store.bookmarks
    .filter((b) => b.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((b) => ({ ...b, createdAt: new Date(b.createdAt) }));
}

export async function createBookmarkForUser(input: {
  userId: number;
  service: string;
  resourceId: string;
  title: string;
  url?: string;
  note?: string;
}) {
  if (!shouldSkipDb()) {
    try {
      const result = await db
        .insert(workspaceBookmarks)
        .values({
          userId: input.userId,
          service: input.service,
          resourceId: input.resourceId,
          title: input.title,
          url: input.url ?? null,
          note: input.note ?? null,
        })
        .returning();

      return result[0];
    } catch (error) {
      if (!isDbConnectionError(error)) {
        throw new Error('Failed to save workspace pin.', { cause: error });
      }
      markDbTemporarilyUnavailable();
    }
  }

  const store = readFallbackStore();
  const created: FallbackBookmark = {
    id: store.nextBookmarkId++,
    userId: input.userId,
    service: input.service,
    resourceId: input.resourceId,
    title: input.title,
    url: input.url ?? null,
    note: input.note ?? null,
    createdAt: new Date().toISOString(),
  };
  store.bookmarks.push(created);
  writeFallbackStore(store);
  return { ...created, createdAt: new Date(created.createdAt) };
}

export async function deleteBookmarkForUser(userId: number, bookmarkId: number) {
  if (!shouldSkipDb()) {
    try {
      const deleted = await db
        .delete(workspaceBookmarks)
        .where(and(eq(workspaceBookmarks.id, bookmarkId), eq(workspaceBookmarks.userId, userId)))
        .returning();

      return deleted[0] ?? null;
    } catch (error) {
      if (!isDbConnectionError(error)) {
        throw new Error('Failed to remove workspace pin.', { cause: error });
      }
      markDbTemporarilyUnavailable();
    }
  }

  const store = readFallbackStore();
  const idx = store.bookmarks.findIndex((b) => b.id === bookmarkId && b.userId === userId);
  if (idx === -1) return null;
  const [removed] = store.bookmarks.splice(idx, 1);
  writeFallbackStore(store);
  return { ...removed, createdAt: new Date(removed.createdAt) };
}

export async function getPreferencesForUser(userId: number) {
  if (!shouldSkipDb()) {
    try {
      const rows = await db
        .select()
        .from(workspacePreferences)
        .where(eq(workspacePreferences.userId, userId));

      return rows[0] ?? null;
    } catch (error) {
      if (!isDbConnectionError(error)) {
        throw new Error('Failed to load workspace preferences.', { cause: error });
      }
      markDbTemporarilyUnavailable();
    }
  }

  const store = readFallbackStore();
  const found = store.preferences.find((p) => p.userId === userId);
  return found ? { ...found, updatedAt: new Date(found.updatedAt) } : null;
}

export async function upsertPreferencesForUser(
  userId: number,
  data: { defaultService?: string; dockOrder?: string }
) {
  if (!shouldSkipDb()) {
    try {
      const result = await db
        .insert(workspacePreferences)
        .values({
          userId,
          defaultService: data.defaultService ?? 'drive',
          dockOrder: data.dockOrder ?? null,
        })
        .onConflictDoUpdate({
          target: workspacePreferences.userId,
          set: {
            defaultService: data.defaultService ?? 'drive',
            dockOrder: data.dockOrder ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();

      return result[0];
    } catch (error) {
      if (!isDbConnectionError(error)) {
        throw new Error('Failed to save workspace preferences.', { cause: error });
      }
      markDbTemporarilyUnavailable();
    }
  }

  const store = readFallbackStore();
  const now = new Date().toISOString();
  const existing = store.preferences.find((p) => p.userId === userId);
  if (existing) {
    existing.defaultService = data.defaultService ?? 'drive';
    existing.dockOrder = data.dockOrder ?? null;
    existing.updatedAt = now;
    writeFallbackStore(store);
    return { ...existing, updatedAt: new Date(existing.updatedAt) };
  }

  const created: FallbackPreferences = {
    id: store.nextPrefId++,
    userId,
    defaultService: data.defaultService ?? 'drive',
    dockOrder: data.dockOrder ?? null,
    updatedAt: now,
  };
  store.preferences.push(created);
  writeFallbackStore(store);
  return { ...created, updatedAt: new Date(created.updatedAt) };
}
