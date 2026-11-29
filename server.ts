import { FunctionDeclaration, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { execFile } from 'child_process';
import crypto from 'crypto';
import dns from 'dns/promises';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { WebSocket, WebSocketServer } from 'ws';
import {
  createBookmarkForUser,
  deleteBookmarkForUser,
  getOrCreateUser,
  getPreferencesForUser,
  listBookmarksForUser,
  upsertPreferencesForUser,
} from './src/db/workspaceStore.ts';
import { AuthRequest, requireAuth } from './src/middleware/auth.ts';

dotenv.config();

let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 32000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

const AGENT_TOOLS: FunctionDeclaration[] = [
  {
    name: 'openApp',
    description:
      'Open an application window in Saffonixos OS. Optionally pass a URL for browser or a searchQuery for YouTube.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appId: {
          type: Type.STRING,
          description:
            'App to open: browser, carbonate, claude, chatgpt, books, files, studio, python, camera, youtube, calculator, workspace, calendar, games, compass, themes, or settings.',
        },
        url: {
          type: Type.STRING,
          description: 'Optional URL or search query when opening the browser app.',
        },
        searchQuery: {
          type: Type.STRING,
          description: 'Optional video search query or YouTube URL when opening YouTube.',
        },
      },
      required: ['appId'],
    },
  },
  {
    name: 'closeApp',
    description: 'Close an open application window by appId or windowId.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appId: {
          type: Type.STRING,
          description: 'App ID whose top window should be closed.',
        },
        windowId: {
          type: Type.STRING,
          description: 'Specific window ID to close.',
        },
      },
    },
  },
  {
    name: 'arrangeWindows',
    description: 'Arrange open windows on the Saffonixos desktop.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        layout: {
          type: Type.STRING,
          description: 'Layout preset: split, grid, cascade, or minimize_all.',
        },
      },
      required: ['layout'],
    },
  },
  {
    name: 'createFile',
    description: 'Create a new text file, code file, or folder in the Saffonixos Files app.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: 'File or folder name, e.g. notes.txt, todo.md, or Projects.',
        },
        content: {
          type: Type.STRING,
          description: 'Text content for text or code files.',
        },
        kind: {
          type: Type.STRING,
          description: 'Item type: text, code, or folder. Defaults to text.',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'buildApp',
    description: 'Build a brand new custom app or utility on Saffonixos OS by generating its source code or markup and saving it into Files.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: {
          type: Type.STRING,
          description: 'Name of the application to build, e.g. "OS Themes", "Crypto Tracker", "Markdown Blog".',
        },
        appDescription: {
          type: Type.STRING,
          description: 'Brief description of what the built app does.',
        },
        codeContent: {
          type: Type.STRING,
          description: 'HTML/Markdown/TSX code or functional text content for the built application.',
        },
      },
      required: ['appName', 'codeContent'],
    },
  },
  {
    name: 'updateFile',
    description: 'Update the content of an existing file in the Saffonixos Files app.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fileName: {
          type: Type.STRING,
          description: 'Exact or partial name of the existing file to update.',
        },
        content: {
          type: Type.STRING,
          description: 'New text content to write into the file.',
        },
      },
      required: ['fileName', 'content'],
    },
  },
  {
    name: 'deleteFile',
    description: 'Move an existing file or folder in the Saffonixos Files app to Trash.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fileName: {
          type: Type.STRING,
          description: 'Name of the file or folder to move to Trash.',
        },
      },
      required: ['fileName'],
    },
  },
  {
    name: 'updateSystemSettings',
    description: 'Update Saffonixos display theme, brightness, wallpaper, or homescreen icon grid snap.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        isDark: {
          type: Type.BOOLEAN,
          description: 'Set true for Dark Mode or false for Light Mode.',
        },
        brightness: {
          type: Type.NUMBER,
          description: 'Display brightness percentage between 55 and 100.',
        },
        wallpaper: {
          type: Type.STRING,
          description: 'Wallpaper preset: f1-racing, architectural, graphite, amber-grid, or slate.',
        },
        snapIconsToGrid: {
          type: Type.BOOLEAN,
          description: 'Snap homescreen app icons to a 24px alignment grid or allow freeform placement.',
        },
      },
    },
  },
  {
    name: 'systemPower',
    description: 'Lock the Saffonixos screen (if password is enabled) or trigger an OS reboot.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'Power action: lock or restart.',
        },
      },
      required: ['action'],
    },
  },
];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_SERVICES = new Set([
  'drive',
  'docs',
  'sheets',
  'gmail',
  'calendar',
  'tasks',
  'chat',
  'forms',
  'keep',
  'meet',
  'classroom',
]);

function isSafeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function extractNestedErrorCode(error: unknown): string | undefined {
  let curr: unknown = error;
  for (let depth = 0; depth < 6 && curr; depth += 1) {
    if (typeof curr === 'object') {
      const rec = curr as { code?: unknown; cause?: unknown };
      if (typeof rec.code === 'string') return rec.code;
      curr = rec.cause;
    } else {
      break;
    }
  }
  return undefined;
}

function sendDbOrServerError(res: express.Response, error: unknown, fallbackMessage: string) {
  const causeCode = extractNestedErrorCode(error);
  if (
    causeCode === 'ENOENT' ||
    causeCode === 'ECONNREFUSED' ||
    causeCode === 'ECONNRESET' ||
    causeCode === '57P03' ||
    causeCode === '42P01'
  ) {
    return res.status(503).json({
      error: 'Workspace sync database is currently unavailable.',
      code: 'DB_UNAVAILABLE',
    });
  }
  const message = error instanceof Error ? error.message : fallbackMessage;
  return res.status(500).json({ error: message });
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '4mb' }));

  // Persistent Server-Side OS Vault (.saffonixos_data) so files, camera media, and app state survive reboots
  const OS_VAULT_DIR = path.resolve(__dirname, '.saffonixos_data');
  const OS_MEDIA_DIR = path.resolve(OS_VAULT_DIR, 'media');
  const OS_KV_FILE = path.resolve(OS_VAULT_DIR, 'os_kv.json');
  let kvWriteChain: Promise<void> = Promise.resolve();

  const readOsKvStore = async (): Promise<Record<string, unknown>> => {
    try {
      const raw = await fs.promises.readFile(OS_KV_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  };

  const writeOsKvKey = (key: string, value: unknown): Promise<void> => {
    const task = kvWriteChain.then(async () => {
      await fs.promises.mkdir(OS_VAULT_DIR, { recursive: true });
      const current = await readOsKvStore();
      if (value === undefined) {
        delete current[key];
      } else {
        current[key] = value;
      }
      const tmp = `${OS_KV_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(current), 'utf8');
      await fs.promises.rename(tmp, OS_KV_FILE);
    });
    kvWriteChain = task.catch(() => undefined);
    return task;
  };

  const resolveSafeOsMediaPath = (fileName: string): string => {
    const resolved = path.resolve(OS_MEDIA_DIR, fileName);
    if (!resolved.startsWith(OS_MEDIA_DIR + path.sep)) {
      throw new Error('Invalid OS media path.');
    }
    return resolved;
  };

  app.get('/api/os/kv', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const kv = await readOsKvStore();
    return res.json({ kv });
  });

  app.put('/api/os/kv/:key', async (req, res) => {
    const key = req.params.key;
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(key)) {
      return res.status(400).json({ error: 'Invalid OS state key.' });
    }
    const value = req.body?.value;
    if (value === undefined) {
      return res.status(400).json({ error: 'Missing value payload.' });
    }
    try {
      await writeOsKvKey(key, value);
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Failed to persist OS state.' });
    }
  });

  app.delete('/api/os/kv/:key', async (req, res) => {
    const key = req.params.key;
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(key)) {
      return res.status(400).json({ error: 'Invalid OS state key.' });
    }
    try {
      await writeOsKvKey(key, undefined);
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Failed to remove OS state key.' });
    }
  });

  app.put('/api/os/media/:mediaId', async (req, res) => {
    const mediaId = req.params.mediaId;
    if (!/^[a-zA-Z0-9_-]{4,96}$/.test(mediaId)) {
      return res.status(400).json({ error: 'Invalid media ID.' });
    }
    const rawMime =
      typeof req.headers['x-media-mime'] === 'string'
        ? req.headers['x-media-mime'].split(';')[0].trim().slice(0, 80)
        : 'application/octet-stream';
    const safeMime = /^[a-z]+\/[a-z0-9.+-]+$/i.test(rawMime)
      ? rawMime
      : 'application/octet-stream';
    const MAX_MEDIA_BYTES = 120 * 1024 * 1024;
    let received = 0;

    try {
      await fs.promises.mkdir(OS_MEDIA_DIR, { recursive: true });
      const binPath = resolveSafeOsMediaPath(`${mediaId}.bin`);
      const tmpPath = resolveSafeOsMediaPath(`${mediaId}.${crypto.randomBytes(4).toString('hex')}.tmp`);
      const metaPath = resolveSafeOsMediaPath(`${mediaId}.meta.json`);

      try {
        await new Promise<void>((resolve, reject) => {
          const ws = fs.createWriteStream(tmpPath);
          req.on('data', (chunk: Buffer) => {
            received += chunk.length;
            if (received > MAX_MEDIA_BYTES) {
              req.destroy();
              ws.destroy();
              reject(Object.assign(new Error('Media exceeds 120 MB limit.'), { statusCode: 413 }));
            }
          });
          req.on('error', reject);
          ws.on('error', reject);
          ws.on('finish', resolve);
          req.pipe(ws);
        });
        await fs.promises.rename(tmpPath, binPath);
        await fs.promises.writeFile(
          metaPath,
          JSON.stringify({ mimeType: safeMime, size: received, updatedAt: new Date().toISOString() }),
          'utf8'
        );
        return res.json({ ok: true, mediaId, size: received });
      } catch (err) {
        await fs.promises.unlink(tmpPath).catch(() => {});
        throw err;
      }
    } catch (error: unknown) {
      const statusCode =
        typeof (error as { statusCode?: unknown })?.statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 500;
      return res.status(statusCode).json({
        error: error instanceof Error ? error.message : 'Failed to store media.',
      });
    }
  });

  app.get('/api/os/media/:mediaId', async (req, res) => {
    const mediaId = req.params.mediaId;
    if (!/^[a-zA-Z0-9_-]{4,96}$/.test(mediaId)) {
      return res.status(400).json({ error: 'Invalid media ID.' });
    }
    try {
      const binPath = resolveSafeOsMediaPath(`${mediaId}.bin`);
      const metaPath = resolveSafeOsMediaPath(`${mediaId}.meta.json`);
      const stat = await fs.promises.stat(binPath);
      let mimeType = 'application/octet-stream';
      try {
        const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as { mimeType?: string };
        if (meta.mimeType) mimeType = meta.mimeType;
      } catch {
        // default mime
      }

      const fileSize = stat.size;
      const rangeHeader = req.headers.range;
      res.setHeader('Content-Type', mimeType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=3600');

      if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          return res.status(416).end();
        }
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || end >= fileSize) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          return res.status(416).end();
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        const rs = fs.createReadStream(binPath, { start, end });
        res.on('close', () => {
          if (!res.writableEnded) rs.destroy();
        });
        rs.pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(fileSize));
      const rs = fs.createReadStream(binPath);
      res.on('close', () => {
        if (!res.writableEnded) rs.destroy();
      });
      rs.pipe(res);
    } catch {
      return res.status(404).json({ error: 'Media item not found.' });
    }
  });

  app.delete('/api/os/media/:mediaId', async (req, res) => {
    const mediaId = req.params.mediaId;
    if (!/^[a-zA-Z0-9_-]{4,96}$/.test(mediaId)) {
      return res.status(400).json({ error: 'Invalid media ID.' });
    }
    try {
      await fs.promises.unlink(resolveSafeOsMediaPath(`${mediaId}.bin`)).catch(() => {});
      await fs.promises.unlink(resolveSafeOsMediaPath(`${mediaId}.meta.json`)).catch(() => {});
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: 'Failed to delete media.' });
    }
  });

  app.post('/api/os/media/prune', async (req, res) => {
    const keepIds = new Set(
      Array.isArray(req.body?.keepIds)
        ? req.body.keepIds.filter((id: unknown): id is string => typeof id === 'string')
        : []
    );
    try {
      const entries = await fs.promises.readdir(OS_MEDIA_DIR).catch(() => []);
      for (const file of entries) {
        const stem = file.replace(/\.(bin|meta\.json)$/, '');
        if (stem !== file && !stem.startsWith('book-pdf-') && !keepIds.has(stem)) {
          await fs.promises.unlink(resolveSafeOsMediaPath(file)).catch(() => {});
        }
      }
      return res.json({ ok: true });
    } catch {
      return res.json({ ok: false });
    }
  });

  // Ephemeral server-memory Drive stream sessions (avoids putting OAuth tokens in URLs or storage)
  const driveStreamSessions = new Map<string, { accessToken: string; expiresAt: number }>();
  const DRIVE_SESSION_TTL_MS = 55 * 60 * 1000;

  const pruneDriveSessions = () => {
    const now = Date.now();
    for (const [key, entry] of driveStreamSessions.entries()) {
      if (entry.expiresAt <= now) {
        driveStreamSessions.delete(key);
      }
    }
    if (driveStreamSessions.size > 200) {
      const oldest = driveStreamSessions.keys().next().value;
      if (oldest) driveStreamSessions.delete(oldest);
    }
  };

  app.post('/api/drive/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const accessToken = req.body?.accessToken;
    const requestedSid = req.body?.sid;
    if (
      typeof accessToken !== 'string' ||
      accessToken.trim().length < 20 ||
      accessToken.length > 4096
    ) {
      return res.status(400).json({ error: 'Valid Google Workspace access token required.' });
    }
    pruneDriveSessions();
    const sid =
      typeof requestedSid === 'string' && /^[a-f0-9]{48}$/.test(requestedSid)
        ? requestedSid
        : crypto.randomBytes(24).toString('hex');
    driveStreamSessions.set(sid, {
      accessToken: accessToken.trim(),
      expiresAt: Date.now() + DRIVE_SESSION_TTL_MS,
    });
    return res.json({ sid, expiresInMs: DRIVE_SESSION_TTL_MS });
  });

  const execFileAsync = promisify(execFile);
  const DRIVE_CACHE_DIR = path.resolve(os.tmpdir(), 'saffonixos-drive-cache');
  const inFlightDrivePrep = new Map<string, Promise<string>>();
  let ffmpegQueue: Promise<void> = Promise.resolve();

  const runSerializedFfmpeg = <T>(task: () => Promise<T>): Promise<T> => {
    const next = ffmpegQueue.then(task, task);
    ffmpegQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  const resolveSafeCacheFile = (name: string): string => {
    const resolved = path.resolve(DRIVE_CACHE_DIR, name);
    if (!resolved.startsWith(DRIVE_CACHE_DIR + path.sep)) {
      throw new Error('Invalid cache path.');
    }
    return resolved;
  };

  const pruneDriveDiskCache = async () => {
    try {
      const entries = await fs.promises.readdir(DRIVE_CACHE_DIR);
      const mp4s = await Promise.all(
        entries
          .filter((e) => e.endsWith('.mp4') && !e.includes('.tmp.'))
          .map(async (e) => {
            const full = resolveSafeCacheFile(e);
            const stat = await fs.promises.stat(full);
            return { full, mtimeMs: stat.mtimeMs };
          })
      );
      if (mp4s.length > 12) {
        mp4s.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const old of mp4s.slice(0, mp4s.length - 12)) {
          await fs.promises.unlink(old.full).catch(() => {});
        }
      }
    } catch {
      // ignore cache cleanup error
    }
  };

  const ensurePlayableDriveMp4 = async (
    fileId: string,
    accessToken: string
  ): Promise<string> => {
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(fileId)) {
      throw new Error('Invalid Google Drive file ID.');
    }
    const finalPath = resolveSafeCacheFile(`${fileId}.mp4`);
    try {
      const existing = await fs.promises.stat(finalPath);
      if (existing.size >= 4096) {
        return finalPath;
      }
    } catch {
      // Not cached yet
    }

    const pending = inFlightDrivePrep.get(fileId);
    if (pending) return pending;

    const job = (async () => {
      await fs.promises.mkdir(DRIVE_CACHE_DIR, { recursive: true });
      const unique = crypto.randomBytes(6).toString('hex');
      const rawPath = resolveSafeCacheFile(`${fileId}.${unique}.raw`);
      const tmpOutPath = resolveSafeCacheFile(`${fileId}.${unique}.tmp.mp4`);

      try {
        const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?alt=media&acknowledgeAbuse=true&supportsAllDrives=true`;

        const upstream = await fetch(driveUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!upstream.ok || !upstream.body) {
          const err = new Error(`Google Drive media error (HTTP ${upstream.status}).`) as Error & {
            statusCode?: number;
          };
          err.statusCode = upstream.status === 401 ? 401 : 502;
          throw err;
        }
        const rawType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (rawType.includes('text/html')) {
          const err = new Error(
            'Google Drive returned an HTML page instead of a video stream.'
          ) as Error & { statusCode?: number };
          err.statusCode = 502;
          throw err;
        }

        await pipeline(
          Readable.fromWeb(upstream.body as unknown as Parameters<typeof Readable.fromWeb>[0]),
          fs.createWriteStream(rawPath)
        );

        const rawStat = await fs.promises.stat(rawPath);
        if (rawStat.size < 4096) {
          throw new Error('Downloaded Drive video file was empty or invalid.');
        }

        let isFastH264 = false;
        try {
          const { stdout } = await execFileAsync('ffprobe', [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            'stream=codec_name,pix_fmt,width,height',
            '-of',
            'json',
            rawPath,
          ]);
          const parsed = JSON.parse(stdout) as {
            streams?: Array<{
              codec_name?: string;
              pix_fmt?: string;
              width?: number;
              height?: number;
            }>;
          };
          const v = parsed.streams?.[0];
          if (
            v &&
            v.codec_name === 'h264' &&
            (v.pix_fmt === 'yuv420p' || v.pix_fmt === 'yuvj420p') &&
            (v.width ?? 0) <= 4096 &&
            (v.height ?? 0) <= 4096
          ) {
            isFastH264 = true;
          }
        } catch {
          isFastH264 = false;
        }

        let remuxSucceeded = false;
        if (isFastH264) {
          try {
            await execFileAsync(
              'ffmpeg',
              ['-y', '-i', rawPath, '-c:v', 'copy', '-an', '-movflags', '+faststart', tmpOutPath],
              { timeout: 45000 }
            );
            remuxSucceeded = true;
          } catch {
            remuxSucceeded = false;
          }
        }

        if (!remuxSucceeded) {
          await runSerializedFfmpeg(async () => {
            await execFileAsync(
              'ffmpeg',
              [
                '-y',
                '-i',
                rawPath,
                '-vf',
                "scale='trunc(min(1280,iw)/2)*2':-2",
                '-r',
                '30',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-crf',
                '22',
                '-pix_fmt',
                'yuv420p',
                '-profile:v',
                'high',
                '-level',
                '4.1',
                '-movflags',
                '+faststart',
                '-threads',
                '2',
                '-an',
                tmpOutPath,
              ],
              { timeout: 120000 }
            );
          });
        }

        await fs.promises.rename(tmpOutPath, finalPath);
        void pruneDriveDiskCache();
        return finalPath;
      } finally {
        await fs.promises.unlink(rawPath).catch(() => {});
        await fs.promises.unlink(tmpOutPath).catch(() => {});
      }
    })();

    inFlightDrivePrep.set(fileId, job);
    try {
      return await job;
    } finally {
      inFlightDrivePrep.delete(fileId);
    }
  };

  app.get('/api/drive/prepare/:fileId', async (req, res) => {
    const fileId = req.params.fileId;
    const sid = typeof req.query.sid === 'string' ? req.query.sid : '';
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(fileId)) {
      return res.status(400).json({ error: 'Invalid Google Drive file ID.' });
    }
    if (!/^[a-f0-9]{48}$/.test(sid)) {
      return res.status(401).json({ error: 'Invalid or missing Drive stream session.' });
    }
    const session = driveStreamSessions.get(sid);
    if (!session || session.expiresAt <= Date.now()) {
      driveStreamSessions.delete(sid);
      return res.status(401).json({ error: 'Drive stream session expired.' });
    }
    try {
      const prepPromise = ensurePlayableDriveMp4(fileId, session.accessToken);
      const result = await Promise.race([
        prepPromise.then((mp4Path) => ({ done: true as const, mp4Path })),
        new Promise<{ done: false }>((resolve) =>
          setTimeout(() => resolve({ done: false }), 400)
        ),
      ]);
      if (!result.done) {
        // Keep promise unhandled rejections caught cleanly in background
        void prepPromise.catch(() => {});
        return res.status(202).json({ ready: false, preparing: true });
      }
      const stat = await fs.promises.stat(result.mp4Path);
      return res.json({ ready: true, size: stat.size });
    } catch (err: unknown) {
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      const msg = err instanceof Error ? err.message : 'Failed to prepare Drive video.';
      return res.status(statusCode).json({ error: msg });
    }
  });

  app.get('/api/drive/video/:fileId', async (req, res) => {
    const fileId = req.params.fileId;
    const sid = typeof req.query.sid === 'string' ? req.query.sid : '';
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(fileId)) {
      return res.status(400).json({ error: 'Invalid Google Drive file ID.' });
    }
    if (!/^[a-f0-9]{48}$/.test(sid)) {
      return res.status(401).json({ error: 'Invalid or missing Drive stream session.' });
    }
    const session = driveStreamSessions.get(sid);
    if (!session || session.expiresAt <= Date.now()) {
      driveStreamSessions.delete(sid);
      return res.status(401).json({ error: 'Drive stream session expired.' });
    }

    try {
      const prepPromise = ensurePlayableDriveMp4(fileId, session.accessToken);
      const raced = await Promise.race([
        prepPromise.then((mp4Path) => ({ done: true as const, mp4Path })),
        new Promise<{ done: false }>((resolve) =>
          setTimeout(() => resolve({ done: false }), 15000)
        ),
      ]);
      if (!raced.done) {
        void prepPromise.catch(() => {});
        res.setHeader('Retry-After', '2');
        return res.status(503).json({
          error: 'Preparing playable video stream...',
          preparing: true,
        });
      }
      const serveLocalMp4Range = async (mp4Path: string) => {
        const stat = await fs.promises.stat(mp4Path);
        const fileSize = stat.size;
        const rangeHeader = req.headers.range;
        const MAX_RANGE_CHUNK = 4 * 1024 * 1024; // 4 MiB chunks stay safely below Cloud Run 32 MiB response limit

        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'private, max-age=3600');

        if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
          if (!match) {
            res.setHeader('Content-Range', `bytes */${fileSize}`);
            res.status(416).end();
            return;
          }
          const start = match[1] ? Number(match[1]) : 0;
          const requestedEnd = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
          const end = Math.min(requestedEnd, start + MAX_RANGE_CHUNK - 1, fileSize - 1);
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || end >= fileSize) {
            res.setHeader('Content-Range', `bytes */${fileSize}`);
            res.status(416).end();
            return;
          }
          const chunkSize = end - start + 1;
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
          res.setHeader('Content-Length', String(chunkSize));

          const readStream = fs.createReadStream(mp4Path, { start, end });
          res.on('close', () => {
            if (!res.writableEnded) {
              readStream.destroy();
            }
          });
          readStream.on('error', () => {
            if (!res.headersSent) res.status(500).end();
            else res.end();
          });
          readStream.pipe(res);
          return;
        }

        res.status(200);
        res.setHeader('Content-Length', String(fileSize));
        const readStream = fs.createReadStream(mp4Path);
        res.on('close', () => {
          if (!res.writableEnded) {
            readStream.destroy();
          }
        });
        readStream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        readStream.pipe(res);
      };

      await serveLocalMp4Range(raced.mp4Path);
    } catch (error: unknown) {
      const statusCode =
        typeof (error as { statusCode?: unknown })?.statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 500;
      const msg = error instanceof Error ? error.message : 'Failed to stream Drive video.';
      if (!res.headersSent) {
        return res.status(statusCode).json({ error: msg });
      }
      res.end();
    }
  });

  // Convert uploaded device gallery videos (e.g., iPhone HEVC .mov / 4K) into browser-playable H.264 MP4
  const TEMP_UPLOAD_PREFIX = 'upload-';
  const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;
  const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

  const transcodeRawVideoToMp4 = async (rawPath: string, outPath: string) => {
    await runSerializedFfmpeg(async () => {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          rawPath,
          '-vf',
          "scale='trunc(min(1280,iw)/2)*2':-2",
          '-r',
          '30',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-tune',
          'zerolatency',
          '-crf',
          '23',
          '-pix_fmt',
          'yuv420p',
          '-profile:v',
          'high',
          '-level',
          '4.1',
          '-movflags',
          '+faststart',
          '-threads',
          '0',
          '-an',
          outPath,
        ],
        { timeout: 120000 }
      );
    });
  };

  interface ChunkedUploadState {
    rawPath: string;
    totalSize: number;
    totalChunks: number;
    nextIndex: number;
    receivedBytes: number;
    expiresAt: number;
  }
  const chunkedUploads = new Map<string, ChunkedUploadState>();
  const pruneChunkedUploads = () => {
    const now = Date.now();
    for (const [id, entry] of chunkedUploads.entries()) {
      if (entry.expiresAt <= now) {
        chunkedUploads.delete(id);
        void fs.promises.unlink(entry.rawPath).catch(() => {});
      }
    }
  };

  app.post('/api/video/upload/init', async (req, res) => {
    pruneChunkedUploads();
    const totalSize = Number(req.body?.totalSize);
    const totalChunks = Number(req.body?.totalChunks);
    if (
      !Number.isInteger(totalSize) ||
      totalSize < 1024 ||
      totalSize > MAX_UPLOAD_BYTES ||
      !Number.isInteger(totalChunks) ||
      totalChunks < 1 ||
      totalChunks > 128
    ) {
      return res.status(400).json({ error: 'Invalid upload size or chunk count (max 250 MB).' });
    }
    if (chunkedUploads.size >= 16) {
      return res.status(429).json({ error: 'Too many active uploads. Please wait a moment.' });
    }
    const uploadId = crypto.randomBytes(12).toString('hex');
    const rawPath = resolveSafeCacheFile(`${TEMP_UPLOAD_PREFIX}part-${uploadId}.raw`);
    try {
      await fs.promises.mkdir(DRIVE_CACHE_DIR, { recursive: true });
      await fs.promises.writeFile(rawPath, Buffer.alloc(0));
      chunkedUploads.set(uploadId, {
        rawPath,
        totalSize,
        totalChunks,
        nextIndex: 0,
        receivedBytes: 0,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
      return res.json({ uploadId });
    } catch {
      await fs.promises.unlink(rawPath).catch(() => {});
      return res.status(500).json({ error: 'Failed to initialize video upload.' });
    }
  });

  app.post('/api/video/upload/chunk', async (req, res) => {
    const uploadId = typeof req.headers['x-upload-id'] === 'string' ? req.headers['x-upload-id'] : '';
    const chunkIndex = Number(req.headers['x-chunk-index']);
    if (!/^[a-f0-9]{24}$/.test(uploadId)) {
      return res.status(400).json({ error: 'Invalid upload ID.' });
    }
    const state = chunkedUploads.get(uploadId);
    if (!state || state.expiresAt <= Date.now()) {
      if (state) {
        chunkedUploads.delete(uploadId);
        void fs.promises.unlink(state.rawPath).catch(() => {});
      }
      return res.status(404).json({ error: 'Upload session expired or not found.' });
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex !== state.nextIndex || chunkIndex >= state.totalChunks) {
      return res.status(409).json({ error: 'Unexpected video chunk index.' });
    }

    let chunkBytes = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(state.rawPath, { flags: 'a' });
        req.on('data', (chunk: Buffer) => {
          chunkBytes += chunk.length;
          if (chunkBytes > MAX_CHUNK_BYTES || state.receivedBytes + chunkBytes > MAX_UPLOAD_BYTES) {
            req.destroy();
            ws.destroy();
            reject(Object.assign(new Error('Chunk exceeds size limit.'), { statusCode: 413 }));
          }
        });
        req.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        req.pipe(ws);
      });
      state.receivedBytes += chunkBytes;
      state.nextIndex += 1;
      state.expiresAt = Date.now() + 15 * 60 * 1000;
      return res.json({ ok: true, receivedBytes: state.receivedBytes, nextIndex: state.nextIndex });
    } catch (error: unknown) {
      chunkedUploads.delete(uploadId);
      await fs.promises.unlink(state.rawPath).catch(() => {});
      const statusCode =
        typeof (error as { statusCode?: unknown })?.statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 500;
      return res.status(statusCode).json({ error: error instanceof Error ? error.message : 'Chunk upload failed.' });
    }
  });

  app.post('/api/video/upload/complete', async (req, res) => {
    const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';
    if (!/^[a-f0-9]{24}$/.test(uploadId)) {
      return res.status(400).json({ error: 'Invalid upload ID.' });
    }
    const state = chunkedUploads.get(uploadId);
    if (!state) {
      return res.status(404).json({ error: 'Upload session not found.' });
    }
    chunkedUploads.delete(uploadId);
    if (state.nextIndex !== state.totalChunks || state.receivedBytes < 1024) {
      await fs.promises.unlink(state.rawPath).catch(() => {});
      return res.status(400).json({ error: 'Incomplete video upload.' });
    }

    const tempId = crypto.randomBytes(12).toString('hex');
    const outPath = resolveSafeCacheFile(`${TEMP_UPLOAD_PREFIX}${tempId}.mp4`);
    try {
      await transcodeRawVideoToMp4(state.rawPath, outPath);
      const stat = await fs.promises.stat(outPath);
      setTimeout(() => {
        void fs.promises.unlink(outPath).catch(() => {});
      }, 10 * 60 * 1000);
      return res.json({
        tempId,
        size: stat.size,
        url: `/api/video/temp/${tempId}`,
      });
    } catch (error: unknown) {
      await fs.promises.unlink(outPath).catch(() => {});
      return res.status(500).json({
        error: error instanceof Error ? error.message : 'Failed to convert uploaded video.',
      });
    } finally {
      await fs.promises.unlink(state.rawPath).catch(() => {});
    }
  });

  app.post('/api/video/transcode', async (req, res) => {
    const tempId = crypto.randomBytes(12).toString('hex');
    const rawPath = resolveSafeCacheFile(`${TEMP_UPLOAD_PREFIX}${tempId}.raw`);
    const outPath = resolveSafeCacheFile(`${TEMP_UPLOAD_PREFIX}${tempId}.mp4`);
    let received = 0;

    try {
      await fs.promises.mkdir(DRIVE_CACHE_DIR, { recursive: true });
      await new Promise<void>((resolve, reject) => {
        const ws = fs.createWriteStream(rawPath);
        req.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_UPLOAD_BYTES) {
            req.destroy();
            ws.destroy();
            reject(Object.assign(new Error('Video file exceeds 250 MB limit.'), { statusCode: 413 }));
          }
        });
        req.on('error', reject);
        ws.on('error', reject);
        ws.on('finish', resolve);
        req.pipe(ws);
      });

      if (received < 1024) {
        return res.status(400).json({ error: 'Uploaded video file is empty.' });
      }

      await transcodeRawVideoToMp4(rawPath, outPath);

      const stat = await fs.promises.stat(outPath);
      setTimeout(() => {
        void fs.promises.unlink(outPath).catch(() => {});
      }, 10 * 60 * 1000);

      return res.json({
        tempId,
        size: stat.size,
        url: `/api/video/temp/${tempId}`,
      });
    } catch (error: unknown) {
      await fs.promises.unlink(outPath).catch(() => {});
      const statusCode =
        typeof (error as { statusCode?: unknown })?.statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 500;
      const msg = error instanceof Error ? error.message : 'Failed to convert video.';
      return res.status(statusCode).json({ error: msg });
    } finally {
      await fs.promises.unlink(rawPath).catch(() => {});
    }
  });

  app.get('/api/video/temp/:tempId', async (req, res) => {
    const tempId = req.params.tempId;
    if (!/^[a-f0-9]{24}$/.test(tempId)) {
      return res.status(400).json({ error: 'Invalid temporary video ID.' });
    }
    try {
      const mp4Path = resolveSafeCacheFile(`${TEMP_UPLOAD_PREFIX}${tempId}.mp4`);
      const stat = await fs.promises.stat(mp4Path);
      const fileSize = stat.size;
      const rangeHeader = req.headers.range;
      const MAX_RANGE_CHUNK = 4 * 1024 * 1024;

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, no-store');

      if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          return res.status(416).end();
        }
        const start = match[1] ? Number(match[1]) : 0;
        const requestedEnd = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
        const end = Math.min(requestedEnd, start + MAX_RANGE_CHUNK - 1, fileSize - 1);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || end >= fileSize) {
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          return res.status(416).end();
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        const readStream = fs.createReadStream(mp4Path, { start, end });
        res.on('close', () => {
          if (!res.writableEnded) readStream.destroy();
        });
        readStream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        readStream.pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(fileSize));
      const readStream = fs.createReadStream(mp4Path);
      res.on('close', () => {
        if (!res.writableEnded) readStream.destroy();
      });
      readStream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      readStream.pipe(res);
    } catch {
      return res.status(404).json({ error: 'Temporary video expired or not found.' });
    }
  });

  app.get('/api/drive/thumb/:fileId', async (req, res) => {
    const fileId = req.params.fileId;
    const sid = typeof req.query.sid === 'string' ? req.query.sid : '';
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(fileId)) {
      return res.status(400).json({ error: 'Invalid Google Drive file ID.' });
    }
    if (!/^[a-f0-9]{48}$/.test(sid)) {
      return res.status(401).json({ error: 'Invalid or missing Drive stream session.' });
    }
    const session = driveStreamSessions.get(sid);
    if (!session || session.expiresAt <= Date.now()) {
      driveStreamSessions.delete(sid);
      return res.status(401).json({ error: 'Drive stream session expired.' });
    }

    try {
      const metaRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
          fileId
        )}?supportsAllDrives=true&fields=thumbnailLink`,
        { headers: { Authorization: `Bearer ${session.accessToken}` } }
      );
      if (!metaRes.ok) {
        return res.status(404).end();
      }
      const meta = (await metaRes.json()) as { thumbnailLink?: string };
      if (!meta.thumbnailLink) {
        return res.status(404).end();
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(meta.thumbnailLink);
      } catch {
        return res.status(404).end();
      }
      const host = parsedUrl.hostname.toLowerCase();
      const allowedHost =
        host === 'googleusercontent.com' ||
        host.endsWith('.googleusercontent.com') ||
        host === 'drive.google.com' ||
        host.endsWith('.google.com');
      if (parsedUrl.protocol !== 'https:' || !allowedHost) {
        return res.status(403).end();
      }

      const hiResUrl = parsedUrl.toString().replace(/=s\d+(-[a-zA-Z0-9]+)?$/, '=s1600');
      let imgRes = await fetch(hiResUrl, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (!imgRes.ok) {
        imgRes = await fetch(hiResUrl);
      }
      if (!imgRes.ok || !imgRes.body) {
        return res.status(404).end();
      }
      const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        return res.status(404).end();
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, max-age=1800');
      const nodeStream = Readable.fromWeb(
        imgRes.body as unknown as Parameters<typeof Readable.fromWeb>[0]
      );
      nodeStream.on('error', () => res.end());
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(404).end();
    }
  });

  // Authenticated Workspace Pins (Cloud SQL)
  app.get('/api/workspace/pins', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const dbUser = await getOrCreateUser(
        uid,
        req.user?.email ?? `${uid}@users.local`,
        typeof req.user?.name === 'string' ? req.user.name : undefined
      );
      const pins = await listBookmarksForUser(dbUser.id);
      return res.json({ pins });
    } catch (error: unknown) {
      return sendDbOrServerError(res, error, 'Failed to load workspace pins.');
    }
  });

  app.post('/api/workspace/pins', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const { service, resourceId, title, url, note } = req.body ?? {};
      if (typeof service !== 'string' || !ALLOWED_SERVICES.has(service)) {
        return res.status(400).json({ error: 'Invalid Workspace service identifier.' });
      }
      if (typeof resourceId !== 'string' || !resourceId.trim() || resourceId.length > 256) {
        return res.status(400).json({ error: 'Invalid resource identifier.' });
      }
      if (typeof title !== 'string' || !title.trim() || title.length > 300) {
        return res.status(400).json({ error: 'Invalid pin title.' });
      }

      const safeUrl = isSafeHttpUrl(url);
      const safeNote = typeof note === 'string' ? note.slice(0, 500) : undefined;

      const dbUser = await getOrCreateUser(
        uid,
        req.user?.email ?? `${uid}@users.local`,
        typeof req.user?.name === 'string' ? req.user.name : undefined
      );

      const pin = await createBookmarkForUser({
        userId: dbUser.id,
        service,
        resourceId: resourceId.trim(),
        title: title.trim(),
        url: safeUrl,
        note: safeNote,
      });

      return res.status(201).json({ pin });
    } catch (error: unknown) {
      return sendDbOrServerError(res, error, 'Failed to create workspace pin.');
    }
  });

  app.delete('/api/workspace/pins/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const pinId = Number(req.params.id);
      if (!Number.isInteger(pinId) || pinId <= 0) {
        return res.status(400).json({ error: 'Invalid pin ID.' });
      }

      const dbUser = await getOrCreateUser(
        uid,
        req.user?.email ?? `${uid}@users.local`,
        typeof req.user?.name === 'string' ? req.user.name : undefined
      );
      const deleted = await deleteBookmarkForUser(dbUser.id, pinId);
      if (!deleted) {
        return res.status(404).json({ error: 'Pin not found.' });
      }
      return res.json({ deleted });
    } catch (error: unknown) {
      return sendDbOrServerError(res, error, 'Failed to delete workspace pin.');
    }
  });

  // Authenticated Workspace Preferences (Cloud SQL)
  app.get('/api/workspace/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const dbUser = await getOrCreateUser(
        uid,
        req.user?.email ?? `${uid}@users.local`,
        typeof req.user?.name === 'string' ? req.user.name : undefined
      );
      const preferences = await getPreferencesForUser(dbUser.id);
      return res.json({ preferences });
    } catch (error: unknown) {
      return sendDbOrServerError(res, error, 'Failed to load workspace preferences.');
    }
  });

  app.put('/api/workspace/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user?.uid;
      if (!uid) return res.status(401).json({ error: 'Unauthorized' });

      const { defaultService, dockOrder } = req.body ?? {};
      const safeService =
        typeof defaultService === 'string' && ALLOWED_SERVICES.has(defaultService)
          ? defaultService
          : 'drive';
      const safeDockOrder =
        typeof dockOrder === 'string' && dockOrder.length <= 200 ? dockOrder : undefined;

      const dbUser = await getOrCreateUser(
        uid,
        req.user?.email ?? `${uid}@users.local`,
        typeof req.user?.name === 'string' ? req.user.name : undefined
      );

      const preferences = await upsertPreferencesForUser(dbUser.id, {
        defaultService: safeService,
        dockOrder: safeDockOrder,
      });
      return res.json({ preferences });
    } catch (error: unknown) {
      return sendDbOrServerError(res, error, 'Failed to save workspace preferences.');
    }
  });

  // Live YouTube Search & Metadata Proxy (No API key required)
  app.get('/api/youtube/search', async (req, res) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const query = rawQ || '4k scenic nature music';
    try {
      const ytUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%3D%3D`;
      const response = await fetch(ytUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(7500),
      });
      if (!response.ok) {
        return res.status(502).json({ error: 'YouTube search upstream returned an error.' });
      }
      const html = await response.text();
      const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
      if (!match?.[1]) {
        return res.status(502).json({ error: 'Could not parse YouTube search response.' });
      }

      const data = JSON.parse(match[1]) as {
        contents?: {
          twoColumnSearchResultsRenderer?: {
            primaryContents?: {
              sectionListRenderer?: {
                contents?: Array<{
                  itemSectionRenderer?: {
                    contents?: Array<{
                      videoRenderer?: Record<string, unknown>;
                    }>;
                  };
                }>;
              };
            };
          };
        };
      };

      const sections =
        data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
          ?.contents ?? [];

      const videos: Array<{
        id: string;
        youtubeId: string;
        title: string;
        channel: string;
        duration: string;
        views: string;
        published: string;
        thumbnail: string;
        description: string;
      }> = [];
      const seen = new Set<string>();

      for (const section of sections) {
        const contents = section?.itemSectionRenderer?.contents ?? [];
        for (const entry of contents) {
          const vr = entry?.videoRenderer as
            | {
                videoId?: string;
                title?: { runs?: Array<{ text?: string }>; simpleText?: string };
                ownerText?: { runs?: Array<{ text?: string }> };
                longBylineText?: { runs?: Array<{ text?: string }> };
                lengthText?: { simpleText?: string };
                shortViewCountText?: { simpleText?: string };
                viewCountText?: { simpleText?: string };
                publishedTimeText?: { simpleText?: string };
                badges?: Array<{ metadataBadgeRenderer?: { style?: string } }>;
                detailedMetadataSnippets?: Array<{
                  snippetText?: { runs?: Array<{ text?: string }> };
                }>;
              }
            | undefined;

          const videoId = typeof vr?.videoId === 'string' ? vr.videoId : '';
          if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || seen.has(videoId)) continue;
          seen.add(videoId);

          const title =
            vr?.title?.runs?.map((r) => r.text ?? '').join('') ||
            vr?.title?.simpleText ||
            `YouTube Video (${videoId})`;
          const channel =
            vr?.ownerText?.runs?.map((r) => r.text ?? '').join('') ||
            vr?.longBylineText?.runs?.map((r) => r.text ?? '').join('') ||
            'YouTube Creator';
          const isLive = Boolean(
            vr?.badges?.some((b) => b.metadataBadgeRenderer?.style?.includes('LIVE'))
          );
          const duration = vr?.lengthText?.simpleText || (isLive ? 'LIVE' : 'Video');
          const views =
            vr?.shortViewCountText?.simpleText || vr?.viewCountText?.simpleText || 'YouTube';
          const published = vr?.publishedTimeText?.simpleText || (isLive ? 'Live' : 'Recent');
          const description =
            vr?.detailedMetadataSnippets?.[0]?.snippetText?.runs
              ?.map((r) => r.text ?? '')
              .join('') || '';

          videos.push({
            id: videoId,
            youtubeId: videoId,
            title,
            channel,
            duration,
            views,
            published,
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            description,
          });

          if (videos.length >= 20) break;
        }
        if (videos.length >= 20) break;
      }

      return res.json({ query, videos });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to search YouTube.';
      return res.status(500).json({ error: msg });
    }
  });

  app.get('/api/youtube/suggest', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    if (!q) return res.json({ suggestions: [] });
    try {
      const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`;
      const upstream = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!upstream.ok) return res.json({ suggestions: [] });
      const data = (await upstream.json()) as unknown[];
      const list = Array.isArray(data?.[1])
        ? (data[1] as unknown[]).filter((s): s is string => typeof s === 'string').slice(0, 8)
        : [];
      return res.json({ suggestions: list });
    } catch {
      return res.json({ suggestions: [] });
    }
  });

  app.get('/api/youtube/video', async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return res.status(400).json({ error: 'Invalid YouTube video ID.' });
    }

    const extractRunsText = (node: unknown): string => {
      if (!node || typeof node !== 'object') return '';
      const rec = node as { simpleText?: unknown; runs?: Array<{ text?: unknown }> };
      if (typeof rec.simpleText === 'string') return rec.simpleText;
      if (Array.isArray(rec.runs)) {
        return rec.runs
          .map((r) => (typeof r?.text === 'string' ? r.text : ''))
          .join('');
      }
      return '';
    };

    try {
      const watchRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(9000),
      });

      if (watchRes.ok) {
        const html = await watchRes.text();
        const initMatch = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
        if (initMatch?.[1]) {
          const initData = JSON.parse(initMatch[1]) as {
            contents?: {
              twoColumnWatchNextResults?: {
                results?: {
                  results?: {
                    contents?: Array<{
                      videoPrimaryInfoRenderer?: Record<string, unknown>;
                      videoSecondaryInfoRenderer?: Record<string, unknown>;
                    }>;
                  };
                };
                secondaryResults?: {
                  secondaryResults?: {
                    results?: Array<{
                      compactVideoRenderer?: Record<string, unknown>;
                    }>;
                  };
                };
              };
            };
          };

          const primaryContents =
            initData.contents?.twoColumnWatchNextResults?.results?.results?.contents ?? [];
          const primaryInfo = primaryContents.find((c) => c.videoPrimaryInfoRenderer)
            ?.videoPrimaryInfoRenderer as
            | {
                title?: unknown;
                viewCount?: {
                  videoViewCountRenderer?: {
                    viewCount?: unknown;
                    shortViewCount?: unknown;
                  };
                };
                dateText?: unknown;
                relativeDateText?: unknown;
              }
            | undefined;
          const secondaryInfo = primaryContents.find((c) => c.videoSecondaryInfoRenderer)
            ?.videoSecondaryInfoRenderer as
            | {
                owner?: {
                  videoOwnerRenderer?: {
                    title?: unknown;
                    subscriberCountText?: unknown;
                  };
                };
                attributedDescription?: { content?: string };
                description?: unknown;
              }
            | undefined;

          const title = extractRunsText(primaryInfo?.title).trim();
          const channel = extractRunsText(
            secondaryInfo?.owner?.videoOwnerRenderer?.title
          ).trim();
          const subscriberCount = extractRunsText(
            secondaryInfo?.owner?.videoOwnerRenderer?.subscriberCountText
          ).trim();
          const views =
            extractRunsText(primaryInfo?.viewCount?.videoViewCountRenderer?.shortViewCount).trim() ||
            extractRunsText(primaryInfo?.viewCount?.videoViewCountRenderer?.viewCount).trim();
          const published =
            extractRunsText(primaryInfo?.relativeDateText).trim() ||
            extractRunsText(primaryInfo?.dateText).trim();
          const description =
            (typeof secondaryInfo?.attributedDescription?.content === 'string'
              ? secondaryInfo.attributedDescription.content
              : extractRunsText(secondaryInfo?.description)
            ).trim();

          const rawRelated =
            initData.contents?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults
              ?.results ?? [];
          const relatedSeen = new Set<string>([id]);
          const relatedVideos: Array<{
            id: string;
            youtubeId: string;
            title: string;
            channel: string;
            duration: string;
            views: string;
            published: string;
            thumbnail: string;
            description: string;
          }> = [];

          for (const item of rawRelated) {
            const cvr = item.compactVideoRenderer as
              | {
                  videoId?: string;
                  title?: unknown;
                  longBylineText?: unknown;
                  shortBylineText?: unknown;
                  lengthText?: unknown;
                  shortViewCountText?: unknown;
                  viewCountText?: unknown;
                  publishedTimeText?: unknown;
                  badges?: Array<{ metadataBadgeRenderer?: { style?: string } }>;
                }
              | undefined;
            const rid = typeof cvr?.videoId === 'string' ? cvr.videoId : '';
            if (!/^[a-zA-Z0-9_-]{11}$/.test(rid) || relatedSeen.has(rid)) continue;
            relatedSeen.add(rid);
            const rTitle = extractRunsText(cvr?.title).trim();
            if (!rTitle) continue;
            const rIsLive = Boolean(
              cvr?.badges?.some((b) => b.metadataBadgeRenderer?.style?.includes('LIVE'))
            );
            relatedVideos.push({
              id: rid,
              youtubeId: rid,
              title: rTitle,
              channel:
                extractRunsText(cvr?.shortBylineText).trim() ||
                extractRunsText(cvr?.longBylineText).trim() ||
                'YouTube Creator',
              duration: extractRunsText(cvr?.lengthText).trim() || (rIsLive ? 'LIVE' : 'Video'),
              views:
                extractRunsText(cvr?.shortViewCountText).trim() ||
                extractRunsText(cvr?.viewCountText).trim() ||
                'YouTube',
              published:
                extractRunsText(cvr?.publishedTimeText).trim() || (rIsLive ? 'Live' : 'Recent'),
              thumbnail: `https://i.ytimg.com/vi/${rid}/hqdefault.jpg`,
              description: '',
            });
            if (relatedVideos.length >= 16) break;
          }

          if (title) {
            return res.json({
              video: {
                id,
                youtubeId: id,
                title,
                channel: channel || 'YouTube Creator',
                subscriberCount: subscriberCount || undefined,
                duration: 'Video',
                views: views || 'YouTube',
                published: published || 'YouTube',
                thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                description:
                  description ||
                  `Playing "${title}" by ${channel || 'YouTube'} directly inside Saffonixos YouTube.`,
              },
              relatedVideos,
            });
          }
        }
      }
    } catch {
      // fall through to oEmbed
    }

    try {
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${id}`
      )}&format=json`;
      const response = await fetch(oembedUrl, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) {
        return res.json({
          video: {
            id,
            youtubeId: id,
            title: `YouTube Video (${id})`,
            channel: 'YouTube',
            duration: 'Video',
            views: 'YouTube',
            published: 'Live',
            thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            description: `Loaded directly via YouTube ID ${id}.`,
          },
          relatedVideos: [],
        });
      }
      const data = (await response.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return res.json({
        video: {
          id,
          youtubeId: id,
          title: data.title || `YouTube Video (${id})`,
          channel: data.author_name || 'YouTube Creator',
          duration: 'Video',
          views: 'YouTube',
          published: 'Verified',
          thumbnail: data.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          description: `Playing "${data.title || id}" by ${data.author_name || 'YouTube'} directly inside Saffonixos YouTube.`,
        },
        relatedVideos: [],
      });
    } catch {
      return res.json({
        video: {
          id,
          youtubeId: id,
          title: `YouTube Video (${id})`,
          channel: 'YouTube',
          duration: 'Video',
          views: 'YouTube',
          published: 'Live',
          thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          description: `Loaded directly via YouTube ID ${id}.`,
        },
        relatedVideos: [],
      });
    }
  });

  const decodeXmlEntities = (str: string): string =>
    str
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#0*39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const isPrivateIpAddress = (ip: string): boolean => {
    const clean = ip.toLowerCase().trim();
    if (clean.startsWith('::ffff:')) {
      return isPrivateIpAddress(clean.slice(7));
    }
    if (net.isIPv4(clean)) {
      const parts = clean.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
        return true;
      }
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(clean)) {
      if (clean === '::' || clean === '::1') return true;
      if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
      if (/^fe[89ab]/i.test(clean)) return true;
      if (clean.startsWith('ff')) return true;
      return false;
    }
    return true;
  };

  const validatePublicHttpUrl = async (rawUrl: string): Promise<URL> => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error('Invalid web URL.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http and https URLs are supported.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('URLs with embedded credentials are not allowed.');
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      throw new Error('Local or internal hostnames are blocked.');
    }
    if (net.isIP(host)) {
      if (isPrivateIpAddress(host)) {
        throw new Error('Private IP addresses are blocked.');
      }
      return parsed;
    }
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      throw new Error('Unable to resolve hostname.');
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        throw new Error('Hostname resolves to a private IP address.');
      }
    }
    return parsed;
  };

  // Bounded in-memory LRU caches for Chrome-fast browser autocomplete, search, and page proxy
  const setBoundedCache = <T,>(cache: Map<string, { ts: number; data: T }>, key: string, data: T, maxSize: number) => {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { ts: Date.now(), data });
    if (cache.size > maxSize) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  };
  const getBoundedCache = <T,>(cache: Map<string, { ts: number; data: T }>, key: string, ttlMs: number): T | null => {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.ts > ttlMs) {
      cache.delete(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, entry);
    return entry.data;
  };

  const browserSuggestCache = new Map<string, { ts: number; data: string[] }>();
  const browserSearchCache = new Map<
    string,
    {
      ts: number;
      data: {
        overview: string;
        results: Array<{ title: string; url: string; snippet: string }>;
        images: Array<{ title: string; imageUrl: string; thumbUrl: string; pageUrl: string }>;
        videos: Array<{
          id: string;
          title: string;
          url: string;
          embedUrl: string;
          channel: string;
          duration: string;
          thumbUrl: string;
        }>;
        news: Array<{
          title: string;
          url: string;
          snippet: string;
          publisher?: string;
          publishedAt?: string;
        }>;
      };
    }
  >();
  const browserPageCache = new Map<
    string,
    { ts: number; data: { finalUrl: string; contentType: string; html: string; status: number } }
  >();

  const browserAssetCache = new Map<
    string,
    { ts: number; data: { contentType: string; body: Buffer } }
  >();

  const browserHeaders = (referer?: string): Record<string, string> => ({
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    ...(referer ? { Referer: referer } : {}),
  });

  const fetchSafePublicPage = async (
    rawUrl: string
  ): Promise<{ finalUrl: string; contentType: string; html: string; status: number }> => {
    const cached = getBoundedCache(browserPageCache, rawUrl, 90_000);
    if (cached) return cached;

    let current = await validatePublicHttpUrl(rawUrl);
    for (let hop = 0; hop < 6; hop++) {
      const upstream = await fetch(current.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(12000),
        headers: browserHeaders(),
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        const loc = upstream.headers.get('location');
        if (!loc) throw new Error('Redirect missing target.');
        const nextUrl = new URL(loc, current);
        current = await validatePublicHttpUrl(nextUrl.toString());
        continue;
      }
      const contentType = (upstream.headers.get('content-type') || 'text/html').toLowerCase();
      const rawText = await upstream.text();
      const result = {
        finalUrl: current.toString(),
        contentType,
        html: rawText.slice(0, 1_800_000),
        status: upstream.status,
      };
      if (upstream.ok) {
        setBoundedCache(browserPageCache, rawUrl, result, 60);
        if (result.finalUrl !== rawUrl) {
          setBoundedCache(browserPageCache, result.finalUrl, result, 60);
        }
      }
      return result;
    }
    throw new Error('Too many redirects.');
  };

  // Fast Google Autocomplete
  app.get('/api/browser/suggest', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    if (!q) return res.json({ suggestions: [] });

    const cacheKey = q.toLowerCase();
    const cached = getBoundedCache(browserSuggestCache, cacheKey, 300_000);
    if (cached) return res.json({ suggestions: cached });

    try {
      const url = `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`;
      const upstream = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(2200),
      });
      if (!upstream.ok) return res.json({ suggestions: [] });
      const data = (await upstream.json()) as unknown[];
      const list = Array.isArray(data?.[1])
        ? (data[1] as unknown[]).filter((s): s is string => typeof s === 'string').slice(0, 7)
        : [];
      setBoundedCache(browserSuggestCache, cacheKey, list, 300);
      return res.json({ suggestions: list });
    } catch {
      return res.json({ suggestions: [] });
    }
  });

  // Fast Google Search Framework Endpoint
  app.get('/api/browser/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    if (!q) {
      return res.status(400).json({ error: 'Search query is required.' });
    }

    const cacheKey = q.toLowerCase();
    const cached = getBoundedCache(browserSearchCache, cacheKey, 300_000);
    if (cached) {
      return res.json({
        query: q,
        engine: 'google',
        overview: cached.overview,
        results: cached.results,
        images: cached.images,
        videos: cached.videos,
        news: (cached as { news?: unknown[] }).news ?? [],
      });
    }

    const browserUa =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

    const isCleanWebResult = (url: string, title: string): boolean => {
      if (!/^https?:\/\//i.test(url) || !title) return false;
      const lower = url.toLowerCase();
      if (
        lower.includes('zhihu.com') ||
        lower.includes('baidu.com') ||
        lower.includes('eporner.com') ||
        lower.includes('bing.com') ||
        lower.includes('duckduckgo.com') ||
        lower.includes('social.msdn.microsoft.com')
      ) {
        return false;
      }
      return true;
    };

    // 1. DuckDuckGo HTML Parser (Pristine Google-grade web results, no rate limits, clean URLs)
    const fetchDuckDuckGoWeb = async (): Promise<
      Array<{ title: string; url: string; snippet: string }>
    > => {
      try {
        const r = await fetch(
          `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
          {
            headers: {
              'User-Agent': browserUa,
              Accept:
                'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
              'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(2800),
          }
        );
        if (!r.ok) return [];
        const text = await r.text();
        const blocks = text.split(/class="result\s+results_links/i).slice(1, 16);
        const items: Array<{ title: string; url: string; snippet: string }> = [];
        for (const b of blocks) {
          const titleM = b.match(/<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
          const snipM = b.match(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i);
          if (!titleM) continue;
          let href = titleM[1];
          const uM = href.match(/[?&]uddg=([^&]+)/);
          if (uM) {
            try {
              href = decodeURIComponent(uM[1]);
            } catch {
              // keep href
            }
          }
          const title = decodeXmlEntities(titleM[2].replace(/<[^>]+>/g, '').trim());
          const snippet = decodeXmlEntities(snipM ? snipM[1].replace(/<[^>]+>/g, '').trim() : '') || href;
          if (href && title && isCleanWebResult(href, title)) {
            items.push({ title, url: href, snippet });
          }
        }
        return items;
      } catch {
        return [];
      }
    };

    // 2. Official Knowledge / Quick Answer
    const fetchKnowledgeOverview = async (): Promise<{
      overview: string;
      official: Array<{ title: string; url: string; snippet: string }>;
    }> => {
      try {
        const r = await fetch(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(
            q
          )}&format=json&no_html=1&skip_disambig=1`,
          {
            headers: { 'User-Agent': 'SaffonixosGoogle/1.0' },
            signal: AbortSignal.timeout(1800),
          }
        );
        if (!r.ok) return { overview: '', official: [] };
        const data = (await r.json()) as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
          Results?: Array<{ FirstURL?: string; Text?: string }>;
        };
        const official: Array<{ title: string; url: string; snippet: string }> = [];
        for (const item of data.Results ?? []) {
          if (item.FirstURL && isCleanWebResult(item.FirstURL, item.Text || data.Heading || q)) {
            official.push({
              title: item.Text || data.Heading || q,
              url: item.FirstURL,
              snippet: data.AbstractText || `Official website for ${data.Heading || q}`,
            });
          }
        }
        if (
          data.AbstractURL &&
          data.AbstractText &&
          isCleanWebResult(data.AbstractURL, data.Heading || q)
        ) {
          official.push({
            title: data.Heading || q,
            url: data.AbstractURL,
            snippet: data.AbstractText,
          });
        }
        return {
          overview: data.AbstractText || '',
          official,
        };
      } catch {
        return { overview: '', official: [] };
      }
    };

    // 3. Official Google News RSS Feed
    const fetchGoogleNews = async (): Promise<
      Array<{ title: string; url: string; snippet: string; publisher: string; publishedAt: string }>
    > => {
      try {
        const r = await fetch(
          `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`,
          {
            headers: { 'User-Agent': browserUa },
            signal: AbortSignal.timeout(2400),
          }
        );
        if (!r.ok) return [];
        const xml = await r.text();
        const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        const news: Array<{
          title: string;
          url: string;
          snippet: string;
          publisher: string;
          publishedAt: string;
        }> = [];
        for (const item of items.slice(0, 10)) {
          let title = (item.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '';
          title = decodeXmlEntities(title.replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim());
          const link = (item.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
          const pubDate = (item.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
          let source = (item.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1] || '';
          source = decodeXmlEntities(source.replace(/<!\[CDATA\[(.*?)\]\]>/g, '$1').trim());
          if (!source && title.includes(' - ')) {
            const parts = title.split(' - ');
            source = parts[parts.length - 1];
            title = parts.slice(0, -1).join(' - ');
          }
          if (title && link) {
            news.push({
              title,
              url: link,
              snippet: title,
              publisher: source || 'Google News',
              publishedAt: pubDate ? new Date(pubDate).toLocaleDateString() : 'Recent',
            });
          }
        }
        return news;
      } catch {
        return [];
      }
    };

    // 4. Bing Web Fallback
    const fetchBingWeb = async (): Promise<
      Array<{ title: string; url: string; snippet: string }>
    > => {
      try {
        const r = await fetch(
          `https://www.bing.com/search?q=${encodeURIComponent(
            q
          )}&mkt=en-US&setlang=en-US&cc=US&adlt=strict`,
          {
            headers: {
              'User-Agent': browserUa,
              'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(2200),
          }
        );
        if (!r.ok) return [];
        const html = await r.text();
        const blocks = html.split(/<li class="b_algo"/i).slice(1, 12);
        const items: Array<{ title: string; url: string; snippet: string }> = [];
        for (const block of blocks) {
          const hrefMatch = block.match(/<h2><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
          if (!hrefMatch) continue;
          const rawHref = hrefMatch[1].replace(/&amp;/g, '&');
          let resolvedUrl = rawHref;
          const uParam = rawHref.match(/[?&]u=a1([^&]+)/);
          if (uParam) {
            try {
              const b64 = uParam[1].replace(/-/g, '+').replace(/_/g, '/');
              resolvedUrl = Buffer.from(b64, 'base64').toString('utf8');
            } catch {
              resolvedUrl = rawHref;
            }
          }
          const title = decodeXmlEntities(hrefMatch[2]);
          const snipMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
          const snippet = decodeXmlEntities(snipMatch?.[1] ?? '') || resolvedUrl;
          if (isCleanWebResult(resolvedUrl, title)) {
            items.push({ title, url: resolvedUrl, snippet });
          }
        }
        return items;
      } catch {
        return [];
      }
    };

    // 5. High-Res Image Search
    const fetchImages = async (): Promise<
      Array<{ title: string; imageUrl: string; thumbUrl: string; pageUrl: string }>
    > => {
      try {
        const [bingRes, openverseRes] = await Promise.allSettled([
          fetch(
            `https://www.bing.com/images/async?q=${encodeURIComponent(
              q
            )}&first=1&count=14&mkt=en-US&adlt=strict`,
            {
              headers: { 'User-Agent': browserUa, 'Accept-Language': 'en-US,en;q=0.9' },
              signal: AbortSignal.timeout(2200),
            }
          ),
          fetch(
            `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=8`,
            {
              headers: { 'User-Agent': 'SaffonixosGoogle/1.0' },
              signal: AbortSignal.timeout(2000),
            }
          ),
        ]);

        const images: Array<{
          title: string;
          imageUrl: string;
          thumbUrl: string;
          pageUrl: string;
        }> = [];

        if (bingRes.status === 'fulfilled' && bingRes.value.ok) {
          const html = await bingRes.value.text();
          for (const match of html.matchAll(/\bm="(\{[^"]*?murl[^"]*?\})"/gi)) {
            if (images.length >= 14) break;
            try {
              const j = JSON.parse(match[1].replace(/&quot;/g, '"')) as {
                murl?: string;
                turl?: string;
                purl?: string;
                t?: string;
              };
              const murl = (j.murl || '').replace(/&amp;/g, '&');
              const turl = (j.turl || '').replace(/&amp;/g, '&');
              const purl = (j.purl || '').replace(/&amp;/g, '&');
              if (murl && /^https?:\/\//i.test(murl)) {
                const title = decodeXmlEntities(j.t || q);
                const pageUrl = purl && /^https?:\/\//i.test(purl) ? purl : murl;
                images.push({
                  title,
                  imageUrl: murl,
                  thumbUrl: turl && /^https?:\/\//i.test(turl) ? turl : murl,
                  pageUrl,
                });
              }
            } catch {
              // skip malformed item
            }
          }
        }

        if (images.length < 8 && openverseRes.status === 'fulfilled' && openverseRes.value.ok) {
          const ov = (await openverseRes.value.json()) as {
            results?: Array<{
              title?: string;
              url?: string;
              thumbnail?: string;
              foreign_landing_url?: string;
            }>;
          };
          for (const item of ov.results ?? []) {
            if (images.length >= 14) break;
            if (!item.url) continue;
            if (images.some((img) => img.imageUrl === item.url)) continue;
            images.push({
              title: item.title || q,
              imageUrl: item.url,
              thumbUrl: item.thumbnail || item.url,
              pageUrl: item.foreign_landing_url || item.url,
            });
          }
        }

        return images;
      } catch {
        return [];
      }
    };

    // 6. YouTube Video Results
    const fetchYouTubeVideos = async (): Promise<
      Array<{
        id: string;
        title: string;
        url: string;
        embedUrl: string;
        channel: string;
        duration: string;
        thumbUrl: string;
      }>
    > => {
      try {
        const r = await fetch(
          `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
          {
            headers: {
              'User-Agent': browserUa,
              'Accept-Language': 'en-US,en;q=0.9',
            },
            signal: AbortSignal.timeout(2400),
          }
        );
        if (!r.ok) return [];
        const html = await r.text();
        const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
        if (!match) return [];
        const data = JSON.parse(match[1]) as {
          contents?: {
            twoColumnSearchResultsRenderer?: {
              primaryContents?: {
                sectionListRenderer?: {
                  contents?: Array<{
                    itemSectionRenderer?: {
                      contents?: Array<{
                        videoRenderer?: {
                          videoId?: string;
                          title?: { runs?: Array<{ text?: string }> };
                          ownerText?: { runs?: Array<{ text?: string }> };
                          lengthText?: { simpleText?: string };
                          thumbnail?: { thumbnails?: Array<{ url?: string }> };
                        };
                      }>;
                    };
                  }>;
                };
              };
            };
          };
        };
        const contents =
          data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
            ?.contents?.[0]?.itemSectionRenderer?.contents ?? [];
        const videos: Array<{
          id: string;
          title: string;
          url: string;
          embedUrl: string;
          channel: string;
          duration: string;
          thumbUrl: string;
        }> = [];
        for (const item of contents) {
          const v = item.videoRenderer;
          if (!v?.videoId) continue;
          const title = v.title?.runs?.[0]?.text || 'YouTube Video';
          const channel = v.ownerText?.runs?.[0]?.text || 'YouTube';
          const duration = v.lengthText?.simpleText || '';
          const thumbUrl =
            v.thumbnail?.thumbnails?.[v.thumbnail.thumbnails.length - 1]?.url ||
            `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
          videos.push({
            id: v.videoId,
            title,
            url: `https://www.youtube.com/watch?v=${v.videoId}`,
            embedUrl: `https://www.youtube.com/embed/${v.videoId}?autoplay=1`,
            channel,
            duration,
            thumbUrl,
          });
          if (videos.length >= 8) break;
        }
        return videos;
      } catch {
        return [];
      }
    };

    const [ddgSettled, knowledgeSettled, newsSettled, bingSettled, imagesSettled, videosSettled] =
      await Promise.allSettled([
        fetchDuckDuckGoWeb(),
        fetchKnowledgeOverview(),
        fetchGoogleNews(),
        fetchBingWeb(),
        fetchImages(),
        fetchYouTubeVideos(),
      ]);

    const ddgResults = ddgSettled.status === 'fulfilled' ? ddgSettled.value : [];
    const knowledgeData =
      knowledgeSettled.status === 'fulfilled'
        ? knowledgeSettled.value
        : { overview: '', official: [] };
    const news = newsSettled.status === 'fulfilled' ? newsSettled.value : [];
    const bingResults = bingSettled.status === 'fulfilled' ? bingSettled.value : [];
    const images = imagesSettled.status === 'fulfilled' ? imagesSettled.value : [];
    const videos = videosSettled.status === 'fulfilled' ? videosSettled.value : [];

    const seenUrls = new Set<string>();
    const merged: Array<{ title: string; url: string; snippet: string }> = [];
    const pushUnique = (item: { title: string; url: string; snippet: string }) => {
      const normalized = item.url.replace(/\/+$/, '').toLowerCase();
      if (seenUrls.has(normalized)) return;
      seenUrls.add(normalized);
      merged.push(item);
    };

    // Official sites first
    for (const item of knowledgeData.official) pushUnique(item);
    // Real DuckDuckGo web results next
    for (const item of ddgResults) pushUnique(item);
    // Bing web results next
    for (const item of bingResults) pushUnique(item);

    const overview = knowledgeData.overview || '';
    const finalResults = merged.slice(0, 16);

    if (finalResults.length > 0 || images.length > 0 || videos.length > 0) {
      setBoundedCache(
        browserSearchCache,
        cacheKey,
        {
          overview,
          results: finalResults,
          images,
          videos,
          news,
        },
        200
      );
    }

    return res.json({
      query: q,
      engine: 'google',
      overview,
      results: finalResults,
      images,
      videos,
      news,
    });
  });

  // CORS-enabled Subresource Proxy for ES modules, fetch(), and XHR inside sandboxed browser frames
  app.options('/api/browser/asset', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    return res.status(204).end();
  });

  app.get('/api/browser/asset', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).send('URL is required.');
    }
    try {
      const cached = getBoundedCache(browserAssetCache, rawUrl, 120_000);
      if (cached) {
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('Cache-Control', 'private, max-age=180');
        return res.send(cached.body);
      }

      let current = await validatePublicHttpUrl(rawUrl);
      for (let hop = 0; hop < 5; hop++) {
        const upstream = await fetch(current.toString(), {
          redirect: 'manual',
          signal: AbortSignal.timeout(9000),
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
            Accept: '*/*',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: `${current.origin}/`,
          },
        });
        if (upstream.status >= 300 && upstream.status < 400) {
          const loc = upstream.headers.get('location');
          if (!loc) return res.status(502).end();
          current = await validatePublicHttpUrl(new URL(loc, current).toString());
          continue;
        }
        let contentType = upstream.headers.get('content-type') || '';
        const lowerPath = current.pathname.toLowerCase();
        if (!contentType || contentType.includes('application/octet-stream')) {
          if (lowerPath.endsWith('.js') || lowerPath.endsWith('.mjs')) {
            contentType = 'application/javascript; charset=utf-8';
          } else if (lowerPath.endsWith('.css')) {
            contentType = 'text/css; charset=utf-8';
          } else if (lowerPath.endsWith('.json')) {
            contentType = 'application/json; charset=utf-8';
          } else {
            contentType = 'application/octet-stream';
          }
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length > 6 * 1024 * 1024) {
          return res.status(413).end();
        }
        if (upstream.ok) {
          setBoundedCache(browserAssetCache, rawUrl, { contentType, body: buf }, 120);
        }
        res.status(upstream.status);
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'private, max-age=180');
        return res.send(buf);
      }
      return res.status(502).end();
    } catch {
      return res.status(502).end();
    }
  });

  // Live Proxied Page Viewer (strips frame-blocking CSP & wires navigation into parent tab)
  app.get('/api/browser/page', async (req, res) => {
    let rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).send('URL is required.');
    }
    // Unwrap Google redirect URLs if user or search result passed a Google link
    try {
      if (rawUrl.includes('/url?') || rawUrl.includes('google.com/url')) {
        const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://www.google.com${rawUrl}`);
        const targetQ = parsed.searchParams.get('q') || parsed.searchParams.get('url');
        if (targetQ && /^https?:\/\//i.test(targetQ)) {
          rawUrl = targetQ;
        }
      }
    } catch {
      // Keep rawUrl
    }
    try {
      let { finalUrl, contentType, html, status } = await fetchSafePublicPage(rawUrl);
      let baseTargetUrl = finalUrl;

      if (contentType.startsWith('image/')) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=120');
        return res.send(
          `<!doctype html><html><body style="margin:0;background:#09090b;display:flex;align-items:center;justify-content:center;min-height:100vh;">` +
            `<img src="${finalUrl.replace(/"/g, '&quot;')}" style="max-width:100%;max-height:100vh;object-fit:contain;" />` +
            `</body></html>`
        );
      }
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=60');
        return res.send(html.slice(0, 200_000));
      }

      // Detect Cloudflare, AWS WAF, DataDome, PerimeterX, Akamai challenges
      const looksBlocked =
        status === 401 ||
        status === 403 ||
        status === 429 ||
        status === 503 ||
        status === 999 ||
        /<title[^>]*>\s*(Just a moment|Attention Required|Access Denied|Security Check)/i.test(html) ||
        /cf-browser-verification|challenge-platform|__cf_chl_opt|awsWafCookieDomainList|awswaf\.com\/challenge\.js|geo\.captcha-delivery\.com|_pxCaptcha|px-captcha|_Incapsula_Resource/i.test(
          html
        );

      if (looksBlocked) {
        let fallbackLoaded = false;
        try {
          const wbMeta = await fetch(
            `https://archive.org/wayback/available?url=${encodeURIComponent(finalUrl)}`,
            { signal: AbortSignal.timeout(3800) }
          );
          if (wbMeta.ok) {
            const wbJson = (await wbMeta.json()) as {
              archived_snapshots?: { closest?: { available?: boolean; url?: string } };
            };
            const snapUrl = wbJson.archived_snapshots?.closest?.url;
            if (wbJson.archived_snapshots?.closest?.available && snapUrl) {
              // Use Wayback `id_` modifier to serve raw archived page HTML without Wayback wrapper toolbar
              const rawSnapUrl = snapUrl
                .replace(/^http:\/\//i, 'https://')
                .replace(/(\/web\/\d+)(\/)/, '$1id_$2');
              const snap = await fetchSafePublicPage(rawSnapUrl);
              if (snap.status < 400 && snap.html.length > 2000) {
                html = snap.html;
                baseTargetUrl = finalUrl;
                contentType = snap.contentType;
                status = snap.status;
                fallbackLoaded = true;
              }
            }
          }
        } catch {
          // fall through to clean external launch screen
        }
        if (!fallbackLoaded) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(
            `<!doctype html><html><body style="font-family:system-ui,-apple-system,sans-serif;padding:36px 24px;background:#09090b;color:#e4e4e7;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;box-sizing:border-box;">` +
              `<div style="max-width:440px;border:1px solid #27272a;background:#18181b;padding:24px;border-radius:2px;">` +
              `<h2 style="margin:0 0 8px;font-size:15px;font-weight:700;color:#fafafa;">Site requires direct browser verification</h2>` +
              `<p style="margin:0 0 18px;font-size:12px;line-height:1.5;color:#a1a1aa;">${decodeXmlEntities(
                new URL(finalUrl).hostname
              )} uses bot-protection that blocks embedded previews. Open it directly in a new browser tab or try Reader View.</p>` +
              `<div style="display:flex;gap:8px;flex-wrap:wrap;">` +
              `<a href="${finalUrl.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" ` +
              `style="display:inline-block;padding:8px 14px;background:#f59e0b;color:#09090b;font-weight:700;font-size:12px;text-decoration:none;border-radius:2px;">Open ${decodeXmlEntities(
                new URL(finalUrl).hostname
              )}</a>` +
              `<button type="button" onclick="window.parent.postMessage({type:'saffonixos-browser-reader',url:${JSON.stringify(
                finalUrl
              )}},'*')" style="padding:8px 14px;background:#27272a;color:#fafafa;border:1px solid #3f3f46;font-weight:600;font-size:12px;border-radius:2px;cursor:pointer;">Try Reader View</button>` +
              `</div></div></body></html>`
          );
        }
      }

      const forwardedHost = req.get('x-forwarded-host') || req.get('host') || 'localhost:3000';
      const rawProto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
      const proxyOrigin = `${rawProto}://${forwardedHost}`;

      // Strip frame-blocking meta CSP, existing <base> tags, and CORS/SRI attributes
      let cleanedHtml = html
        .replace(/<meta[^>]+http-equiv\s*=\s*["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
        .replace(/<base\b[^>]*>/gi, '')
        .replace(/\s+(?:crossorigin|integrity)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

      // Convert <meta http-equiv="refresh" content="...;url=..."> into safe parent postMessage redirect
      cleanedHtml = cleanedHtml.replace(
        /<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+content\s*=\s*["']([^"']*)["'][^>]*>/gi,
        (_m, content: string) => {
          const urlMatch = content.match(/url\s*=\s*['"]?([^'";\s]+)/i);
          if (!urlMatch) return '';
          try {
            const target = new URL(urlMatch[1], baseTargetUrl).toString();
            return `<script>setTimeout(function(){window.parent.postMessage({type:'saffonixos-browser-nav',url:${JSON.stringify(
              target
            )}},'*');},50);</script>`;
          } catch {
            return '';
          }
        }
      );

      // Rewrite <script type="module" src="..."> so ES modules load through CORS-enabled /api/browser/asset
      cleanedHtml = cleanedHtml.replace(
        /<script\b([^>]*\btype\s*=\s*["']?module["']?[^>]*)>/gi,
        (fullTag, attrs: string) => {
          const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
          if (!srcMatch) return fullTag;
          const rawSrc = srcMatch[1] || srcMatch[2] || srcMatch[3] || '';
          if (!rawSrc || rawSrc.startsWith('data:') || rawSrc.startsWith('blob:')) return fullTag;
          try {
            const abs = new URL(rawSrc, baseTargetUrl).toString();
            const proxied = `${proxyOrigin}/api/browser/asset?url=${encodeURIComponent(abs)}`;
            const updatedAttrs = attrs.replace(srcMatch[0], `src="${proxied.replace(/"/g, '&quot;')}"`);
            return `<script${updatedAttrs}>`;
          } catch {
            return fullTag;
          }
        }
      );

      const navBridgeScript = `
<base href="${baseTargetUrl.replace(/"/g, '&quot;')}" />
<script>
(function(){
  var TARGET_URL = ${JSON.stringify(baseTargetUrl)};
  var PROXY_ORIGIN = ${JSON.stringify(proxyOrigin)};
  try {
    var memStore = {};
    var safeStorage = {
      getItem: function(k){ return Object.prototype.hasOwnProperty.call(memStore, k) ? memStore[k] : null; },
      setItem: function(k, v){ memStore[String(k)] = String(v); },
      removeItem: function(k){ delete memStore[String(k)]; },
      clear: function(){ memStore = {}; },
      key: function(i){ return Object.keys(memStore)[i] || null; },
      get length(){ return Object.keys(memStore).length; }
    };
    try { void window.localStorage; } catch (e) {
      try { Object.defineProperty(window, 'localStorage', { value: safeStorage, configurable: true }); } catch (e2) {}
    }
    try { void window.sessionStorage; } catch (e) {
      try { Object.defineProperty(window, 'sessionStorage', { value: safeStorage, configurable: true }); } catch (e2) {}
    }
    try {
      void document.cookie;
    } catch (e) {
      var memCookie = '';
      var cookieDesc = {
        get: function(){ return memCookie; },
        set: function(v){
          var pair = String(v).split(';')[0];
          if (pair) memCookie = memCookie ? (memCookie + '; ' + pair) : pair;
        },
        configurable: true
      };
      try { Object.defineProperty(Document.prototype, 'cookie', cookieDesc); } catch (e2) {}
      try { Object.defineProperty(document, 'cookie', cookieDesc); } catch (e3) {}
    }
    try {
      var origPush = history.pushState.bind(history);
      var origReplace = history.replaceState.bind(history);
      history.pushState = function(s, t, u){ try { return origPush(s, t, u); } catch (e) {} };
      history.replaceState = function(s, t, u){ try { return origReplace(s, t, u); } catch (e) {} };
    } catch (e) {}
    var resolveTarget = function(raw) {
      try { return new URL(String(raw), TARGET_URL).toString(); } catch (e) { return ''; }
    };
    try {
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        try {
          var rawUrl = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          if (rawUrl && !rawUrl.startsWith('data:') && !rawUrl.startsWith('blob:') && !rawUrl.startsWith(PROXY_ORIGIN + '/api/browser/')) {
            var method = (init && init.method ? String(init.method) : (input && input.method ? String(input.method) : 'GET')).toUpperCase();
            var abs = resolveTarget(rawUrl);
            if (abs && /^https?:\\/\\//i.test(abs) && (method === 'GET' || method === 'HEAD')) {
              var proxiedUrl = PROXY_ORIGIN + '/api/browser/asset?url=' + encodeURIComponent(abs);
              return origFetch(proxiedUrl, init);
            }
          }
        } catch (e) {}
        return origFetch(input, init);
      };
    } catch (e) {}
    try {
      var origXhrOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(method, url) {
        try {
          var m = String(method || 'GET').toUpperCase();
          var rawUrl = String(url || '');
          if (rawUrl && !rawUrl.startsWith('data:') && !rawUrl.startsWith('blob:') && !rawUrl.startsWith(PROXY_ORIGIN + '/api/browser/')) {
            var abs = resolveTarget(rawUrl);
            if (abs && /^https?:\\/\\//i.test(abs) && (m === 'GET' || m === 'HEAD')) {
              arguments[1] = PROXY_ORIGIN + '/api/browser/asset?url=' + encodeURIComponent(abs);
            }
          }
        } catch (e) {}
        return origXhrOpen.apply(this, arguments);
      };
    } catch (e) {}
    try {
      window.open = function(url) {
        var resolved = resolveTarget(url);
        if (resolved && /^https?:\\/\\//i.test(resolved)) {
          window.parent.postMessage({ type: 'saffonixos-browser-nav', url: resolved }, '*');
        }
        return null;
      };
    } catch (e) {}
    document.addEventListener('click', function(e) {
      var target = e.target;
      while (target && target.tagName !== 'A') target = target.parentElement;
      if (!target || !target.getAttribute) return;
      var raw = target.getAttribute('href') || '';
      if (!raw || raw.startsWith('#') || raw.startsWith('javascript:')) return;
      e.preventDefault();
      var resolved = resolveTarget(raw) || target.href;
      try {
        if (resolved && (resolved.indexOf('/url?') !== -1 || resolved.indexOf('google.com/url') !== -1)) {
          var u = new URL(resolved);
          var realTarget = u.searchParams.get('q') || u.searchParams.get('url');
          if (realTarget && /^https?:\/\//i.test(realTarget)) {
            resolved = realTarget;
          }
        }
      } catch (err) {}
      if (resolved && /^https?:\\/\\//i.test(resolved)) {
        window.parent.postMessage({ type: 'saffonixos-browser-nav', url: resolved }, '*');
      }
    }, true);
    document.addEventListener('submit', function(e) {
      var form = e.target;
      if (!form || form.tagName !== 'FORM') return;
      var method = (form.getAttribute('method') || 'get').toLowerCase();
      if (method !== 'get') return;
      e.preventDefault();
      var action = form.getAttribute('action') || TARGET_URL;
      var resolved = resolveTarget(action) || TARGET_URL;
      try {
        var dest = new URL(resolved);
        var fd = new FormData(form);
        fd.forEach(function(val, key) {
          dest.searchParams.set(key, String(val));
        });
        window.parent.postMessage({ type: 'saffonixos-browser-nav', url: dest.toString() }, '*');
      } catch (err) {}
    }, true);
    var sendMeta = function() {
      window.parent.postMessage({ type: 'saffonixos-browser-meta', url: ${JSON.stringify(
        finalUrl
      )}, title: document.title || '' }, '*');
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', sendMeta, { once: true });
    } else {
      sendMeta();
    }
    window.addEventListener('load', sendMeta, { once: true });
  } catch (err) {}
})();
</script>`;

      let injected: string;
      if (/<head(\s[^>]*)?>/i.test(cleanedHtml)) {
        injected = cleanedHtml.replace(/<head(\s[^>]*)?>/i, `<head$1>${navBridgeScript}`);
      } else {
        injected = `<!doctype html><html><head>${navBridgeScript}</head><body>${cleanedHtml}</body></html>`;
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.send(injected);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to load web page.';
      res.status(502).setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(
        `<!doctype html><html><body style="font-family:system-ui,sans-serif;padding:32px;background:#09090b;color:#e4e4e7;">` +
          `<h2 style="margin:0 0 8px;font-size:16px;">Could not load page</h2>` +
          `<p style="margin:0 0 16px;font-size:13px;color:#a1a1aa;">${decodeXmlEntities(message)}</p>` +
          `<div style="display:flex;gap:8px;flex-wrap:wrap;">` +
          `<a href="${rawUrl.replace(/"/g, '&quot;')}" target="_blank" rel="noopener noreferrer" ` +
          `style="display:inline-block;padding:8px 14px;background:#f59e0b;color:#09090b;font-weight:600;font-size:12px;text-decoration:none;border-radius:2px;">Open Original Site</a>` +
          `</div></body></html>`
      );
    }
  });

  // Google Search and Redirect Routes for relative links
  app.get('/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (q) {
      return res.redirect(`/api/browser/page?url=${encodeURIComponent('https://www.google.com/search?q=' + encodeURIComponent(q))}`);
    }
    return res.redirect('/');
  });

  app.get('/url', (req, res) => {
    const target =
      typeof req.query.q === 'string'
        ? req.query.q
        : typeof req.query.url === 'string'
        ? req.query.url
        : '';
    if (target && /^https?:\/\//i.test(target)) {
      return res.redirect(`/api/browser/page?url=${encodeURIComponent(target)}`);
    }
    return res.redirect('/');
  });

  // Clean Reader Mode Parser
  app.get('/api/browser/reader', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ error: 'URL is required.' });
    }
    try {
      const { finalUrl, html } = await fetchSafePublicPage(rawUrl);
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : new URL(finalUrl).hostname;
      const descMatch =
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([\s\S]*?)["']/i) ||
        html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+name=["']description["']/i);
      const description = descMatch ? decodeXmlEntities(descMatch[1]) : '';

      const stripped = html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
        .replace(/<svg[\s\S]*?<\/svg>/gi, '')
        .replace(/<(nav|footer|header|aside)[\s\S]*?<\/\1>/gi, '');

      const blocks: Array<{ kind: 'h' | 'p'; text: string }> = [];
      const blockRegex = /<(h[1-4]|p|li|blockquote)[^>]*>([\s\S]*?)<\/\1>/gi;
      let match: RegExpExecArray | null;
      while ((match = blockRegex.exec(stripped)) !== null && blocks.length < 80) {
        const tag = match[1].toLowerCase();
        const text = decodeXmlEntities(match[2]);
        if (text.length < 24 && !tag.startsWith('h')) continue;
        if (text.length < 3) continue;
        blocks.push({
          kind: tag.startsWith('h') ? 'h' : 'p',
          text,
        });
      }

      return res.json({
        finalUrl,
        title,
        description,
        blocks,
      });
    } catch (error: unknown) {
      return res.status(502).json({
        error: error instanceof Error ? error.message : 'Unable to parse reader view.',
      });
    }
  });

  // Server-Side Agentic AI Endpoint (Gemini Function Calling)
  app.post('/api/agent', async (req, res) => {
    try {
      const ai = getGeminiClient();
      const { message, history, workspaceContext, continuation } = req.body ?? {};

      const contextSummary = workspaceContext
        ? JSON.stringify(workspaceContext).slice(0, 6000)
        : '{}';

      const systemInstruction =
        'You are the Saffonixos Homescreen Agent, an approachable, conversational AI assistant and autonomous OS controller living inside the Saffonixos desktop/mobile workspace. ' +
        'You can chat naturally with the user about any topic (answering questions, brainstorming, writing, coding, explaining concepts, or discussing and summarizing their Saffonixos files) AND directly control the OS. ' +
        'Your OS tools let you open/close apps (browser, carbonate [standalone AI workspace], claude [Claude AI], chatgpt [ChatGPT], books [e-reader & library], files, studio [Paint+Word+PowerPoint+Excel], python, camera, youtube, calculator, workspace, calendar, games, compass, themes, settings), search YouTube or open URLs in Private Browser, ' +
        'build brand new custom apps using the buildApp tool, ' +
        'arrange windows (split, grid, cascade, minimize_all), create/edit/delete files in the Files app, change display settings (dark/light mode, brightness, wallpaper, homescreen grid snap), ' +
        'and lock or restart Saffonixos. ' +
        'For general conversation or questions, respond naturally and conversationally without forcing tool calls. ' +
        'Whenever the user asks to perform an OS action or modify files/apps/settings, call the appropriate tools right away. ' +
        'Keep replies clear and well-paced for a compact homescreen chat widget (usually 1-4 concise sentences unless the user asks for more detail). ' +
        `Current live OS state: ${contextSummary}`;

      let contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

      if (continuation && Array.isArray(continuation.contents) && continuation.contents.length > 0) {
        contents = continuation.contents
          .slice(-32)
          .filter(
            (c: unknown): c is { role: string; parts: Array<Record<string, unknown>> } =>
              Boolean(c) &&
              typeof c === 'object' &&
              typeof (c as { role?: unknown }).role === 'string' &&
              Array.isArray((c as { parts?: unknown }).parts)
          );
      }
      if (contents.length === 0) {
        const prompt = typeof message === 'string' ? message.trim() : '';
        if (!prompt) {
          return res.status(400).json({ error: 'Prompt message is required.' });
        }
        const safeHistory = Array.isArray(history) ? history.slice(-16) : [];
        for (const item of safeHistory) {
          if (
            item &&
            (item.role === 'user' || item.role === 'model') &&
            typeof item.text === 'string' &&
            item.text.trim()
          ) {
            contents.push({
              role: item.role,
              parts: [{ text: item.text.trim().slice(0, 2000) }],
            });
          }
        }
        contents.push({
          role: 'user',
          parts: [{ text: prompt.slice(0, 4000) }],
        });
      }

      const extractPayload = (resp: {
        text?: string;
        functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
      }) => {
        const parts = resp.candidates?.[0]?.content?.parts ?? [];
        const rawCalls =
          resp.functionCalls && resp.functionCalls.length > 0
            ? resp.functionCalls
            : parts.filter((p) => p.functionCall).map((p) => p.functionCall!);
        const functionCalls = rawCalls.map((fc) => ({
          id: fc.id,
          name: fc.name,
          args: fc.args ?? {},
        }));
        const fallbackText = parts
          .filter((p) => typeof p.text === 'string' && !p.thought)
          .map((p) => p.text ?? '')
          .join('');
        const text = (resp.text ?? fallbackText ?? '').trim();
        return {
          text,
          functionCalls,
          modelContent: resp.candidates?.[0]?.content ?? null,
        };
      };

      let extracted: ReturnType<typeof extractPayload> | null = null;
      try {
        let raceTimer: NodeJS.Timeout | null = null;
        const primaryResp = await Promise.race([
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents,
            config: {
              systemInstruction,
              tools: [{ functionDeclarations: AGENT_TOOLS }],
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
          new Promise<never>((_resolve, reject) => {
            raceTimer = setTimeout(() => reject(new Error('PRIMARY_TIMEOUT')), 10000);
          }),
        ]).finally(() => {
          if (raceTimer) clearTimeout(raceTimer);
        });
        const primaryParsed = extractPayload(primaryResp as Parameters<typeof extractPayload>[0]);
        if (!primaryParsed.text && primaryParsed.functionCalls.length === 0) {
          throw new Error('EMPTY_MODEL_RESPONSE');
        }
        extracted = primaryParsed;
      } catch (primaryErr: unknown) {
        const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isRecoverable =
          primaryMsg.includes('PRIMARY_TIMEOUT') ||
          primaryMsg.includes('EMPTY_MODEL_RESPONSE') ||
          primaryMsg.includes('504') ||
          primaryMsg.includes('DEADLINE_EXCEEDED') ||
          primaryMsg.includes('Deadline expired') ||
          primaryMsg.includes('503') ||
          primaryMsg.includes('UNAVAILABLE') ||
          primaryMsg.includes('500') ||
          primaryMsg.includes('INTERNAL') ||
          primaryMsg.includes('429') ||
          primaryMsg.includes('408') ||
          primaryMsg.includes('RESOURCE_EXHAUSTED') ||
          primaryMsg.includes('fetch failed') ||
          primaryMsg.includes('ECONNRESET') ||
          primaryMsg.includes('timeout') ||
          primaryMsg.includes('AbortError') ||
          primaryMsg.includes('aborted');
        if (!isRecoverable) {
          throw primaryErr;
        }
        const fallbackResp = await ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: AGENT_TOOLS }],
          },
        });
        extracted = extractPayload(fallbackResp as Parameters<typeof extractPayload>[0]);
      }

      if (!extracted || (!extracted.text && extracted.functionCalls.length === 0)) {
        return res
          .status(502)
          .json({ error: 'Model returned an empty response. Please try again.' });
      }

      return res.json(extracted);
    } catch (error: unknown) {
      let msg = error instanceof Error ? error.message : 'Agent request failed.';
      let status = msg.includes('GEMINI_API_KEY') ? 503 : 500;
      try {
        const parsed = JSON.parse(msg) as { error?: { code?: number; message?: string } };
        if (parsed?.error?.message) {
          msg = parsed.error.message;
        }
        if (typeof parsed?.error?.code === 'number' && parsed.error.code >= 400) {
          status = parsed.error.code;
        }
      } catch {
        // message is already plain text
      }
      return res.status(status).json({ error: msg });
    }
  });

  // Shared Server-Side Gemini Text Chat Helper (used when dedicated 3P keys are not configured)
  const extractCleanModelError = (err: unknown, fallbackMessage: string): string => {
    let msg = err instanceof Error ? err.message : fallbackMessage;
    try {
      const parsed = JSON.parse(msg) as { error?: { message?: string } };
      if (parsed?.error?.message) {
        msg = parsed.error.message;
      }
    } catch {
      // plain string message
    }
    return msg || fallbackMessage;
  };

  const runServerChatModel = async (
    messages: Array<{ role: 'user' | 'assistant'; content: string }>,
    systemPrompt: string
  ): Promise<string> => {
    const ai = getGeminiClient();
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

    const callWithTimeout = async (
      modelName: string,
      timeoutMs: number,
      withThinking: boolean
    ): Promise<string> => {
      let timer: NodeJS.Timeout | null = null;
      try {
        const resp = await Promise.race([
          ai.models.generateContent({
            model: modelName,
            contents,
            config: {
              systemInstruction: systemPrompt,
              ...(withThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            },
          }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error('CHAT_TIMEOUT')), timeoutMs);
          }),
        ]);
        const txt = (resp.text ?? '').trim();
        if (!txt) throw new Error('EMPTY_MODEL_RESPONSE');
        return txt;
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    try {
      return await callWithTimeout('gemini-4-hydrogen', 7500, true);
    } catch {
      // fall through to lite model
    }

    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await callWithTimeout('gemini-3.1-flash-lite', 12000, false);
      } catch (err) {
        lastErr = err;
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 350));
        }
      }
    }

    throw new Error(
      extractCleanModelError(lastErr, 'AI model did not respond in time. Please try again.')
    );
  };

  // Server-Side Claude AI Endpoint (Anthropic API when key present, or Gemini Server Fallback)
  app.post('/api/claude', async (req, res) => {
    const ALLOWED_CLAUDE_MODELS = new Set([
      'claude-sonnet-4-20250514',
      'claude-3-7-sonnet-latest',
      'claude-3-5-haiku-latest',
      'claude-3-5-sonnet-latest',
    ]);

    const body = req.body ?? {};
    const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
    const model = ALLOWED_CLAUDE_MODELS.has(requestedModel)
      ? requestedModel
      : 'claude-sonnet-4-20250514';
    const systemPrompt =
      typeof body.system === 'string' && body.system.trim()
        ? body.system.trim().slice(0, 4000)
        : undefined;

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return res.status(400).json({ error: 'At least one message is required.' });
    }

    const sanitizedMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const item of body.messages.slice(-40)) {
      if (
        !item ||
        typeof item !== 'object' ||
        (item.role !== 'user' && item.role !== 'assistant') ||
        typeof item.content !== 'string'
      ) {
        continue;
      }
      const text = item.content.trim().slice(0, 16000);
      if (!text) continue;
      const prev = sanitizedMessages[sanitizedMessages.length - 1];
      if (prev && prev.role === item.role) {
        prev.content = `${prev.content}\n\n${text}`;
      } else {
        sanitizedMessages.push({ role: item.role, content: text });
      }
    }

    while (sanitizedMessages.length > 0 && sanitizedMessages[0].role !== 'user') {
      sanitizedMessages.shift();
    }

    if (sanitizedMessages.length === 0) {
      return res.status(400).json({ error: 'Valid user message content is required.' });
    }

    const runClaudeFallback = async () => {
      const persona =
        'You are a thoughtful, clear, and accurate AI assistant inside the Claude AI workspace on Saffonixos. Provide clean explanations, structured reasoning, and production-quality code blocks when helpful.';
      const fullSystem = systemPrompt ? `${persona}\n\nUser instructions: ${systemPrompt}` : persona;
      const text = await runServerChatModel(sanitizedMessages, fullSystem);
      return res.json({ text, model, provider: 'workspace-ai' });
    };

    const apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
    const hasPlausibleKey =
      apiKey.startsWith('sk-ant-') &&
      apiKey.length >= 24 &&
      !/your[_-]|placeholder|example/i.test(apiKey);

    if (!hasPlausibleKey) {
      try {
        return await runClaudeFallback();
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Claude request failed.';
        return res.status(502).json({ error: msg });
      }
    }

    try {
      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          ...(systemPrompt ? { system: systemPrompt } : {}),
          messages: sanitizedMessages,
        }),
        signal: AbortSignal.timeout(45000),
      });

      const rawText = await upstream.text();
      let payload: {
        content?: Array<{ type?: string; text?: string }>;
        model?: string;
        usage?: unknown;
        error?: { message?: string; type?: string };
      } = {};
      try {
        payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
      } catch {
        if ((upstream.status === 401 || upstream.status === 403) && process.env.GEMINI_API_KEY) {
          return await runClaudeFallback();
        }
        return res
          .status(502)
          .json({ error: `Invalid response from Anthropic API (HTTP ${upstream.status}).` });
      }

      if (!upstream.ok) {
        if ((upstream.status === 401 || upstream.status === 403) && process.env.GEMINI_API_KEY) {
          return await runClaudeFallback();
        }
        const errMsg =
          payload?.error?.message ||
          `Anthropic API error (HTTP ${upstream.status}).`;
        return res.status(upstream.status >= 400 ? upstream.status : 502).json({ error: errMsg });
      }

      const text = (payload.content ?? [])
        .filter((blk) => blk.type === 'text' && typeof blk.text === 'string')
        .map((blk) => blk.text ?? '')
        .join('\n')
        .trim();

      if (!text) {
        return res.status(502).json({ error: 'Claude returned an empty response.' });
      }

      return res.json({
        text,
        model: payload.model ?? model,
        usage: payload.usage,
        provider: 'anthropic',
      });
    } catch (error: unknown) {
      const msg =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Anthropic API request timed out.'
          : error instanceof Error
            ? error.message
            : 'Claude request failed.';
      return res.status(502).json({ error: msg });
    }
  });

  // Server-Side ChatGPT Endpoint (OpenAI API when key present, or Gemini Server Fallback)
  app.post('/api/chatgpt', async (req, res) => {
    const ALLOWED_OPENAI_MODELS = new Set(['gpt-4o', 'gpt-4o-mini', 'o3-mini']);
    const body = req.body ?? {};
    const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
    const model = ALLOWED_OPENAI_MODELS.has(requestedModel) ? requestedModel : 'gpt-4o';
    const systemPrompt =
      typeof body.system === 'string' && body.system.trim()
        ? body.system.trim().slice(0, 4000)
        : undefined;

    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return res.status(400).json({ error: 'At least one message is required.' });
    }

    const sanitizedMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    for (const item of body.messages.slice(-40)) {
      if (
        !item ||
        typeof item !== 'object' ||
        (item.role !== 'user' && item.role !== 'assistant') ||
        typeof item.content !== 'string'
      ) {
        continue;
      }
      const text = item.content.trim().slice(0, 16000);
      if (!text) continue;
      const prev = sanitizedMessages[sanitizedMessages.length - 1];
      if (prev && prev.role === item.role) {
        prev.content = `${prev.content}\n\n${text}`;
      } else {
        sanitizedMessages.push({ role: item.role, content: text });
      }
    }

    while (sanitizedMessages.length > 0 && sanitizedMessages[0].role !== 'user') {
      sanitizedMessages.shift();
    }

    if (sanitizedMessages.length === 0) {
      return res.status(400).json({ error: 'Valid user message content is required.' });
    }

    const runChatGptFallback = async () => {
      const persona =
        'You are ChatGPT inside the Saffonixos ChatGPT workspace. Be clear, direct, structured, and helpful across coding, writing, analysis, math, and everyday tasks.';
      const fullSystem = systemPrompt ? `${persona}\n\nUser instructions: ${systemPrompt}` : persona;
      const text = await runServerChatModel(sanitizedMessages, fullSystem);
      return res.json({ text, model, provider: 'workspace-ai' });
    };

    const apiKey = process.env.OPENAI_API_KEY?.trim() ?? '';
    const hasPlausibleKey =
      apiKey.startsWith('sk-') &&
      apiKey.length >= 24 &&
      !/your[_-]|placeholder|example/i.test(apiKey);

    if (!hasPlausibleKey) {
      try {
        return await runChatGptFallback();
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'ChatGPT request failed.';
        return res.status(502).json({ error: msg });
      }
    }

    try {
      const openAiMessages = [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        ...sanitizedMessages,
      ];
      const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: openAiMessages,
        }),
        signal: AbortSignal.timeout(45000),
      });

      const rawText = await upstream.text();
      let payload: {
        choices?: Array<{ message?: { content?: string } }>;
        model?: string;
        error?: { message?: string };
      } = {};
      try {
        payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
      } catch {
        if ((upstream.status === 401 || upstream.status === 403) && process.env.GEMINI_API_KEY) {
          return await runChatGptFallback();
        }
        return res
          .status(502)
          .json({ error: `Invalid response from OpenAI API (HTTP ${upstream.status}).` });
      }

      if (!upstream.ok) {
        if ((upstream.status === 401 || upstream.status === 403) && process.env.GEMINI_API_KEY) {
          return await runChatGptFallback();
        }
        const errMsg =
          payload?.error?.message || `OpenAI API error (HTTP ${upstream.status}).`;
        return res.status(upstream.status >= 400 ? upstream.status : 502).json({ error: errMsg });
      }

      const text = (payload.choices?.[0]?.message?.content ?? '').trim();
      if (!text) {
        return res.status(502).json({ error: 'ChatGPT returned an empty response.' });
      }

      return res.json({
        text,
        model: payload.model ?? model,
        provider: 'openai',
      });
    } catch (error: unknown) {
      const msg =
        error instanceof Error && error.name === 'TimeoutError'
          ? 'OpenAI API request timed out.'
          : error instanceof Error
            ? error.message
            : 'ChatGPT request failed.';
      return res.status(502).json({ error: msg });
    }
  });

  // Public-Domain Books Catalog Search (Project Gutenberg via Gutendex)
  app.get('/api/books/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    if (!q) {
      return res.status(400).json({ error: 'Search query is required.' });
    }
    try {
      const upstream = await fetch(
        `https://gutendex.com/books/?search=${encodeURIComponent(q)}`,
        { signal: AbortSignal.timeout(15000) }
      );
      if (!upstream.ok) {
        return res
          .status(502)
          .json({ error: `Book catalog returned HTTP ${upstream.status}.` });
      }
      const data = (await upstream.json()) as {
        results?: Array<{
          id: number;
          title?: string;
          authors?: Array<{ name?: string }>;
          languages?: string[];
          download_count?: number;
          formats?: Record<string, string>;
        }>;
      };
      const results = (data.results ?? []).slice(0, 20).map((b) => {
        const formats = b.formats ?? {};
        const rawTextUrl =
          formats['text/plain; charset=utf-8'] ||
          formats['text/plain; charset=us-ascii'] ||
          formats['text/plain'] ||
          null;
        const safeTextUrl = isSafeHttpUrl(rawTextUrl);
        const textUrl =
          safeTextUrl &&
          (new URL(safeTextUrl).hostname === 'www.gutenberg.org' ||
            new URL(safeTextUrl).hostname === 'gutenberg.org')
            ? safeTextUrl
            : null;
        const coverUrl = isSafeHttpUrl(formats['image/jpeg']) ?? null;
        return {
          id: b.id,
          title: b.title || `Book #${b.id}`,
          author:
            b.authors?.map((a) => a.name).filter(Boolean).join(', ') || 'Unknown Author',
          languages: b.languages ?? [],
          downloadCount: b.download_count ?? 0,
          textUrl,
          coverUrl,
        };
      });
      return res.json({ results });
    } catch (error: unknown) {
      return res.status(502).json({
        error: error instanceof Error ? error.message : 'Unable to search books catalog.',
      });
    }
  });

  // SSRF-Protected Plain-Text Book Fetch (strictly gutenberg.org HTTPS)
  app.get('/api/books/text', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid book URL.' });
    }
    if (
      parsed.protocol !== 'https:' ||
      (parsed.hostname !== 'www.gutenberg.org' && parsed.hostname !== 'gutenberg.org')
    ) {
      return res.status(403).json({ error: 'Book URL host is not allowlisted.' });
    }
    try {
      const upstream = await fetch(parsed.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      const finalRes =
        upstream.status >= 300 && upstream.status < 400
          ? (() => {
              const loc = upstream.headers.get('location') || '';
              try {
                const redir = new URL(loc, parsed);
                if (
                  redir.protocol === 'https:' &&
                  (redir.hostname === 'www.gutenberg.org' || redir.hostname === 'gutenberg.org')
                ) {
                  return fetch(redir.toString(), {
                    redirect: 'manual',
                    signal: AbortSignal.timeout(20000),
                  });
                }
              } catch {
                // invalid redirect
              }
              return null;
            })()
          : Promise.resolve(upstream);

      const resObj = await finalRes;
      if (!resObj || !resObj.ok) {
        return res.status(502).json({ error: 'Failed to download book text.' });
      }
      const fullText = await resObj.text();
      return res.json({ text: fullText.slice(0, 1_500_000) });
    } catch (error: unknown) {
      return res.status(502).json({
        error: error instanceof Error ? error.message : 'Book download failed.',
      });
    }
  });

  // Server-authoritative WhatsApp Live Rooms store + WebSocket sync (/ws/whatsapp)
  interface ServerWhatsAppMessage {
    id: string;
    senderId: string;
    senderName: string;
    text: string;
    attachmentUrl?: string;
    createdAt: string;
    status?: 'sending' | 'sent' | 'delivered';
  }

  const WHATSAPP_ROOMS_FILE = path.resolve(OS_VAULT_DIR, 'whatsapp_rooms.json');
  const whatsappRooms = new Map<string, ServerWhatsAppMessage[]>();
  const whatsappSubscribers = new Map<string, Set<WebSocket>>();
  const wsClientMeta = new WeakMap<WebSocket, { roomId?: string; senderId?: string; senderName?: string }>();
  let waWriteChain: Promise<void> = Promise.resolve();

  try {
    if (fs.existsSync(WHATSAPP_ROOMS_FILE)) {
      const raw = fs.readFileSync(WHATSAPP_ROOMS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (Array.isArray(v)) {
            whatsappRooms.set(k, v.slice(-200) as ServerWhatsAppMessage[]);
          }
        }
      }
    }
  } catch {
    // ignore corrupt/missing initial room file
  }

  const persistWhatsAppRooms = (): Promise<void> => {
    const task = waWriteChain.then(async () => {
      await fs.promises.mkdir(OS_VAULT_DIR, { recursive: true });
      const snapshot: Record<string, ServerWhatsAppMessage[]> = {};
      const entries = Array.from(whatsappRooms.entries()).slice(-200);
      for (const [roomId, msgs] of entries) {
        snapshot[roomId] = msgs.slice(-200);
      }
      const tmp = `${WHATSAPP_ROOMS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(snapshot), 'utf8');
      await fs.promises.rename(tmp, WHATSAPP_ROOMS_FILE);
    });
    waWriteChain = task.catch(() => undefined);
    return task;
  };

  const normalizeWaRoomId = (raw: unknown): string | null => {
    if (typeof raw !== 'string') return null;
    const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
    return cleaned || null;
  };

  const sanitizeWaMessage = (raw: unknown): ServerWhatsAppMessage | null => {
    if (!raw || typeof raw !== 'object') return null;
    const candidate = raw as Record<string, unknown>;
    const id = typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id.trim().slice(0, 96)
      : `msg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const senderId = typeof candidate.senderId === 'string' && candidate.senderId.trim()
      ? candidate.senderId.trim().slice(0, 96)
      : 'anon';
    const senderName = typeof candidate.senderName === 'string' && candidate.senderName.trim()
      ? candidate.senderName.trim().slice(0, 64)
      : 'User';
    const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, 8000) : '';
    let attachmentUrl: string | undefined;
    if (typeof candidate.attachmentUrl === 'string' && candidate.attachmentUrl.startsWith('data:image/') && candidate.attachmentUrl.length <= 2_500_000) {
      attachmentUrl = candidate.attachmentUrl;
    }
    if (!text && !attachmentUrl) return null;
    const rawDate = typeof candidate.createdAt === 'string' ? Date.parse(candidate.createdAt) : NaN;
    const createdAt = Number.isFinite(rawDate) ? new Date(rawDate).toISOString() : new Date().toISOString();
    return {
      id,
      senderId,
      senderName,
      text,
      ...(attachmentUrl ? { attachmentUrl } : {}),
      createdAt,
      status: 'delivered',
    };
  };

  const broadcastToWaRoom = (roomId: string, payload: unknown, excludeSocket?: WebSocket) => {
    const subs = whatsappSubscribers.get(roomId);
    if (!subs || subs.size === 0) return;
    const frame = JSON.stringify(payload);
    for (const client of subs) {
      if (excludeSocket && client === excludeSocket) continue;
      if (client.readyState === WebSocket.OPEN) {
        client.send(frame);
      }
    }
  };

  const appendWaRoomMessage = (roomId: string, msg: ServerWhatsAppMessage): { message: ServerWhatsAppMessage; inserted: boolean } => {
    const list = whatsappRooms.get(roomId) ?? [];
    const existing = list.find((m) => m.id === msg.id);
    if (existing) {
      return { message: existing, inserted: false };
    }
    const next = [...list, msg].slice(-200);
    whatsappRooms.set(roomId, next);
    void persistWhatsAppRooms();
    return { message: msg, inserted: true };
  };

  app.get('/api/whatsapp/room/:roomId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const roomId = normalizeWaRoomId(req.params.roomId);
    if (!roomId) {
      return res.status(400).json({ error: 'Invalid room ID.' });
    }
    const messages = whatsappRooms.get(roomId) ?? [];
    const onlineCount = Math.max(1, whatsappSubscribers.get(roomId)?.size ?? 0);
    return res.json({ roomId, messages, onlineCount });
  });

  app.post('/api/whatsapp/room/:roomId/message', (req, res) => {
    const roomId = normalizeWaRoomId(req.params.roomId);
    if (!roomId) {
      return res.status(400).json({ error: 'Invalid room ID.' });
    }
    const sanitized = sanitizeWaMessage(req.body?.message);
    if (!sanitized) {
      return res.status(400).json({ error: 'Message text or image attachment is required.' });
    }
    const { message, inserted } = appendWaRoomMessage(roomId, sanitized);
    if (inserted) {
      broadcastToWaRoom(roomId, { type: 'message:created', roomId, message });
    }
    return res.json({ ok: true, roomId, message });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Saffonixos server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
