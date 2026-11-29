import { getAccessToken } from './firebase';
import {
  getMediaBlobIDB,
  readCustomizationIDB,
  saveMediaBlobIDB,
  writeCustomizationIDB,
} from './osPersistence';

export interface WorkspaceVideoWallpaper {
  driveFileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime?: string;
  mediaId: string;
  videoUrl?: string;
  streamUrl?: string;
  posterUrl?: string;
  downloading?: boolean;
  error?: string;
}

const DRIVE_WALLPAPERS_IDB_KEY = 'saffonixos_drive_wallpapers_v2';
const MAX_OFFLINE_CACHE_BYTES = 250 * 1024 * 1024; // 250 MB offline IDB cap via 4 MiB chunked fetches
const RANGE_SLICE_BYTES = 4 * 1024 * 1024;

let currentStreamSid: string | null = null;

interface StoredDriveWallpaperMeta {
  driveFileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime?: string;
  mediaId: string;
}

async function isValidCachedVideoBlob(blob: Blob | null | undefined): Promise<boolean> {
  if (!blob || blob.size < 4096) return false;
  if (blob.type && blob.type.toLowerCase().includes('html')) return false;
  try {
    const head = (await blob.slice(0, 64).text()).trimStart().toLowerCase();
    if (head.startsWith('<!doctype') || head.startsWith('<html') || head.startsWith('{')) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

export async function ensureDriveStreamSession(accessToken: string): Promise<string> {
  const res = await fetch('/api/drive/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      accessToken,
      ...(currentStreamSid ? { sid: currentStreamSid } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error('Failed to initialize Google Drive media streaming session.');
  }
  const data = (await res.json()) as { sid?: string };
  if (!data.sid) {
    throw new Error('Invalid Drive media session response.');
  }
  currentStreamSid = data.sid;
  return data.sid;
}

export function buildDriveStreamUrls(fileId: string, sid: string) {
  return {
    streamUrl: `/api/drive/video/${encodeURIComponent(fileId)}?sid=${encodeURIComponent(sid)}`,
    posterUrl: `/api/drive/thumb/${encodeURIComponent(fileId)}?sid=${encodeURIComponent(sid)}`,
  };
}

export async function refreshDriveStreamUrl(streamUrl: string): Promise<string | null> {
  const match = /^\/api\/drive\/video\/([^?]+)/.exec(streamUrl);
  if (!match) return null;
  const token = getAccessToken();
  if (!token) return null;
  try {
    const fileId = decodeURIComponent(match[1]);
    const sid = await ensureDriveStreamSession(token);
    return buildDriveStreamUrls(fileId, sid).streamUrl;
  } catch {
    return null;
  }
}

export async function loadSavedDriveWallpapers(): Promise<WorkspaceVideoWallpaper[]> {
  const stored = await readCustomizationIDB<StoredDriveWallpaperMeta[]>(DRIVE_WALLPAPERS_IDB_KEY);
  if (!Array.isArray(stored) || stored.length === 0) {
    return [];
  }

  const hydrated: WorkspaceVideoWallpaper[] = [];
  for (const item of stored) {
    if (!item || typeof item.driveFileId !== 'string' || typeof item.mediaId !== 'string') {
      continue;
    }
    const blob = await getMediaBlobIDB(item.mediaId);
    const valid = await isValidCachedVideoBlob(blob);
    const urls: { streamUrl?: string; posterUrl?: string } = currentStreamSid
      ? buildDriveStreamUrls(item.driveFileId, currentStreamSid)
      : {};
    if (!valid && !urls.streamUrl) continue;
    hydrated.push({
      ...item,
      ...(valid && blob ? { videoUrl: URL.createObjectURL(blob) } : {}),
      ...urls,
    });
  }
  return hydrated;
}

export async function persistDriveWallpaperMeta(items: WorkspaceVideoWallpaper[]): Promise<void> {
  const serializable: StoredDriveWallpaperMeta[] = items
    .filter((i) => Boolean(i.videoUrl || i.streamUrl))
    .map(({ driveFileId, name, mimeType, sizeBytes, modifiedTime, mediaId }) => ({
      driveFileId,
      name,
      mimeType,
      sizeBytes,
      modifiedTime,
      mediaId,
    }));
  await writeCustomizationIDB(DRIVE_WALLPAPERS_IDB_KEY, serializable);
}

export async function fetchBlobInRangeChunks(url: string): Promise<Blob> {
  const chunks: ArrayBuffer[] = [];
  let offset = 0;
  let totalSize: number | null = null;

  for (let page = 0; page < 100; page += 1) {
    const end = offset + RANGE_SLICE_BYTES - 1;
    const res = await fetch(url, {
      headers: { Range: `bytes=${offset}-${end}` },
    });
    if (res.status === 401) {
      throw new Error('Google Workspace session expired. Please sign in again.');
    }
    if (!res.ok) {
      throw new Error(`Failed to fetch video chunk (HTTP ${res.status}).`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      throw new Error('Upstream returned non-video response.');
    }

    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0) break;
    chunks.push(buf);

    const contentRange = res.headers.get('content-range');
    if (contentRange) {
      const m = /bytes\s+\d+-(\d+)\/(\d+)/i.exec(contentRange);
      if (m) {
        totalSize = Number(m[2]);
        offset = Number(m[1]) + 1;
        if (offset >= totalSize) break;
        continue;
      }
    }

    if (res.status === 200) {
      break;
    }
    offset += buf.byteLength;
    if (buf.byteLength < RANGE_SLICE_BYTES) break;
  }

  const blob = new Blob(chunks, { type: 'video/mp4' });
  if (!(await isValidCachedVideoBlob(blob))) {
    throw new Error('Downloaded file is not a valid playable video.');
  }
  return blob;
}

export async function activateDriveWallpaperEntry(
  accessToken: string,
  file: { id: string; name: string; mimeType?: string; size?: string | number; modifiedTime?: string }
): Promise<WorkspaceVideoWallpaper> {
  const sid = await ensureDriveStreamSession(accessToken);
  const { streamUrl, posterUrl } = buildDriveStreamUrls(file.id, sid);
  const mediaId = `drive-wp-v2-${file.id}`;
  const cached = await getMediaBlobIDB(mediaId);
  const validCached = await isValidCachedVideoBlob(cached);

  return {
    driveFileId: file.id,
    name: file.name,
    mimeType: file.mimeType || 'video/mp4',
    sizeBytes: Number(file.size) || (validCached && cached ? cached.size : 0),
    modifiedTime: file.modifiedTime,
    mediaId,
    ...(validCached && cached ? { videoUrl: URL.createObjectURL(cached) } : {}),
    streamUrl,
    posterUrl,
    downloading: false,
  };
}

async function waitForDriveVideoPrepared(streamUrl: string): Promise<boolean> {
  const prepareUrl = streamUrl.replace('/api/drive/video/', '/api/drive/prepare/');
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(prepareUrl);
    if (res.ok) {
      const data = (await res.json()) as { ready?: boolean };
      if (data.ready) return true;
    } else if (res.status !== 202 && res.status !== 503) {
      return false;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return false;
}

export async function cacheDriveWallpaperInBackground(
  entry: WorkspaceVideoWallpaper
): Promise<WorkspaceVideoWallpaper | null> {
  if (!entry.streamUrl || entry.videoUrl) return null;
  if (entry.sizeBytes > MAX_OFFLINE_CACHE_BYTES) return null;
  await new Promise((r) => setTimeout(r, 2500));
  const prepared = await waitForDriveVideoPrepared(entry.streamUrl);
  if (!prepared) return null;
  const blob = await fetchBlobInRangeChunks(entry.streamUrl);
  await saveMediaBlobIDB(entry.mediaId, blob);
  return {
    ...entry,
    sizeBytes: entry.sizeBytes || blob.size,
    videoUrl: URL.createObjectURL(blob),
    downloading: false,
  };
}

export async function syncDriveMp4Wallpapers(
  accessToken: string,
  onProgress?: (items: WorkspaceVideoWallpaper[]) => void
): Promise<WorkspaceVideoWallpaper[]> {
  const sid = await ensureDriveStreamSession(accessToken);

  const query =
    "(mimeType contains 'video/' or name contains '.mp4' or name contains '.webm' or name contains '.mov') and trashed = false";
  const listRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?pageSize=60&includeItemsFromAllDrives=true&supportsAllDrives=true&orderBy=modifiedTime%20desc&q=${encodeURIComponent(
      query
    )}&fields=files(id,name,mimeType,size,modifiedTime,thumbnailLink)`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (listRes.status === 401) {
    throw new Error('Google Workspace session expired. Please sign in again.');
  }
  if (!listRes.ok) {
    let msg = 'Failed to list video wallpapers from Google Drive.';
    try {
      const errData = await listRes.json();
      if (errData?.error?.message) msg = errData.error.message;
    } catch {
      // ignore json error
    }
    throw new Error(msg);
  }

  const listJson = (await listRes.json()) as {
    files?: Array<{
      id: string;
      name: string;
      mimeType?: string;
      size?: string;
      modifiedTime?: string;
    }>;
  };

  const videoFiles = (listJson.files ?? []).filter(
    (f) =>
      f.mimeType?.startsWith('video/') ||
      /\.(mp4|webm|mov|m4v)$/i.test(f.name)
  );

  const existingMeta =
    (await readCustomizationIDB<StoredDriveWallpaperMeta[]>(DRIVE_WALLPAPERS_IDB_KEY)) ?? [];
  const existingById = new Map(existingMeta.map((m) => [m.driveFileId, m]));

  const currentList: WorkspaceVideoWallpaper[] = await Promise.all(
    videoFiles.map(async (file) => {
      const mediaId = `drive-wp-v2-${file.id}`;
      const prev = existingById.get(file.id);
      const { streamUrl, posterUrl } = buildDriveStreamUrls(file.id, sid);

      let validCachedBlob: Blob | null = null;
      if (prev && (!file.modifiedTime || !prev.modifiedTime || prev.modifiedTime === file.modifiedTime)) {
        const candidate = await getMediaBlobIDB(mediaId);
        if (await isValidCachedVideoBlob(candidate)) {
          validCachedBlob = candidate;
        }
      }

      const sizeBytes = Number(file.size) || validCachedBlob?.size || 0;
      return {
        driveFileId: file.id,
        name: file.name,
        mimeType: file.mimeType || 'video/mp4',
        sizeBytes,
        modifiedTime: file.modifiedTime,
        mediaId,
        ...(validCachedBlob ? { videoUrl: URL.createObjectURL(validCachedBlob) } : {}),
        streamUrl,
        posterUrl,
        downloading: false,
      };
    })
  );

  onProgress?.([...currentList]);
  await persistDriveWallpaperMeta(currentList);

  return currentList;
}
