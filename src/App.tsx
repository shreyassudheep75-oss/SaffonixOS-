import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BooksApp } from './components/apps/BooksApp';
import { CalculatorApp } from './components/apps/CalculatorApp';
import { CalendarApp } from './components/apps/CalendarApp';
import { CameraApp, CameraCapturePayload } from './components/apps/CameraApp';
import { CarbonateApp } from './components/apps/CarbonateApp';
import { ChatGptApp } from './components/apps/ChatGptApp';
import { ClaudeApp } from './components/apps/ClaudeApp';
import { CompassApp } from './components/apps/CompassApp';
import { FileManagerApp } from './components/apps/FileManagerApp';
import { GamesApp } from './components/apps/GamesApp';
import { GoogleWorkspaceApp } from './components/apps/GoogleWorkspaceApp';
import { PrivateBrowserApp } from './components/apps/PrivateBrowserApp';
import { PythonApp } from './components/apps/PythonApp';
import { SettingsApp } from './components/apps/SettingsApp';
import { StudioSavePayload, StudioSuiteApp } from './components/apps/StudioSuiteApp';
import { ThemesApp } from './components/apps/ThemesApp';
import { YouTubeApp } from './components/apps/YouTubeApp';
import { AppLibraryDrawer } from './components/os/AppLibraryDrawer';
import { BootScreen } from './components/os/BootScreen';
import {
  AgentToolExecutionResult,
  HomeAgentWidget,
} from './components/os/HomeAgentWidget';
import { HomescreenGrid } from './components/os/HomescreenGrid';
import { LiveVideoWallpaper } from './components/os/LiveVideoWallpaper';
import { TopSystemBar } from './components/os/TopSystemBar';
import { WindowFrame } from './components/os/WindowFrame';
import { APP_REGISTRY, DEFAULT_DOCK_ORDER, F1_WALLPAPER_URL, WALLPAPER_URL } from './data/apps';
import { INITIAL_FILES } from './data/initialFiles';
import {
  activateDriveWallpaperEntry,
  cacheDriveWallpaperInBackground,
  fetchBlobInRangeChunks,
  loadSavedDriveWallpapers,
  persistDriveWallpaperMeta,
  syncDriveMp4Wallpapers,
  WorkspaceVideoWallpaper,
} from './lib/driveWallpapers';
import {
  getAccessToken,
  googleSignIn,
  subscribeAccessToken,
} from './lib/firebase';
import {
  deleteMediaBlobIDB,
  loadFilesFromIDB,
  persistFilesIDB,
  pruneOrphanedMediaIDB,
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  saveMediaBlobIDB,
  writeCustomizationIDB,
} from './lib/osPersistence';
import {
  loadPasswordConfigSync,
  readPasswordConfigFromIDB,
  savePasswordConfig,
} from './lib/security';
import { startMotionSunlightEngine } from './lib/motionSunlight';
import {
  AppId,
  HomeAppShortcut,
  PasswordConfig,
  SnapZone,
  SystemSettings,
  VirtualFileItem,
  WallpaperPreset,
  WindowInstance,
} from './types/os';

const FILES_STORAGE_KEY = 'saffonixos_files_v2';
const DOCK_STORAGE_KEY = 'saffonixos_dock_v2';
const SETTINGS_STORAGE_KEY = 'saffonixos_settings_v1';
const HOME_ICONS_STORAGE_KEY = 'saffonixos_home_icons_v1';
const DISPLAY_STORAGE_KEY = 'saffonixos_display_v1';
const WINDOWS_STORAGE_KEY = 'saffonixos_windows_v2';

interface PersistedDisplayState {
  isDark: boolean;
  brightness: number;
}

interface PersistedWindowsState {
  windows: WindowInstance[];
  focusedWindowId: string | null;
}

const DEFAULT_SETTINGS: SystemSettings = {
  wallpaper: 'f1-racing',
  showBootOnLaunch: true,
  pauseAfterBoot: false,
  showAgentWidget: true,
  snapIconsToGrid: false,
};

function sanitizeSettings(raw: unknown): SystemSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<SystemSettings>;
  return {
    wallpaper:
      (typeof parsed.wallpaper === 'string' &&
        (parsed.wallpaper === 'f1-racing' ||
          parsed.wallpaper.startsWith('video:') ||
          parsed.wallpaper.startsWith('drive:')))
        ? parsed.wallpaper
        : 'f1-racing',
    showBootOnLaunch:
      typeof parsed.showBootOnLaunch === 'boolean' ? parsed.showBootOnLaunch : true,
    pauseAfterBoot:
      typeof parsed.pauseAfterBoot === 'boolean' ? parsed.pauseAfterBoot : false,
    showAgentWidget:
      typeof parsed.showAgentWidget === 'boolean' ? parsed.showAgentWidget : true,
    snapIconsToGrid:
      typeof parsed.snapIconsToGrid === 'boolean' ? parsed.snapIconsToGrid : false,
  };
}

function loadStoredSettings(): SystemSettings {
  const parsed = sanitizeSettings(safeLocalStorageGet(SETTINGS_STORAGE_KEY));
  return parsed ?? DEFAULT_SETTINGS;
}

function sanitizeDisplay(raw: unknown): PersistedDisplayState | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<PersistedDisplayState>;
  if (typeof d.isDark !== 'boolean' && typeof d.brightness !== 'number') return null;
  return {
    isDark: typeof d.isDark === 'boolean' ? d.isDark : true,
    brightness:
      typeof d.brightness === 'number' && Number.isFinite(d.brightness)
        ? Math.max(55, Math.min(100, Math.round(d.brightness)))
        : 100,
  };
}

function loadStoredDisplay(): PersistedDisplayState {
  return sanitizeDisplay(safeLocalStorageGet(DISPLAY_STORAGE_KEY)) ?? {
    isDark: true,
    brightness: 100,
  };
}

function createDefaultHomeShortcuts(availW = 1280, availH = 680): HomeAppShortcut[] {
  const colStep = 90;
  const rowStep = 94;
  const startX = 18;
  const startY = 18;
  const maxRows = Math.max(2, Math.floor((Math.max(260, availH) - 36) / rowStep));
  return DEFAULT_DOCK_ORDER.map((appId, idx) => {
    const col = Math.floor(idx / maxRows);
    const row = idx % maxRows;
    return {
      id: `home-${appId}-${idx}`,
      appId,
      x: Math.min(Math.max(12, availW - 96), startX + col * colStep),
      y: startY + row * rowStep,
    };
  });
}

function sanitizeHomeShortcuts(raw: unknown): HomeAppShortcut[] | null {
  if (!Array.isArray(raw)) return null;
  return raw.filter(
    (item): item is HomeAppShortcut =>
      Boolean(item) &&
      typeof item.id === 'string' &&
      typeof item.appId === 'string' &&
      item.appId in APP_REGISTRY &&
      typeof item.x === 'number' &&
      typeof item.y === 'number'
  );
}

function loadStoredHomeShortcuts(): HomeAppShortcut[] {
  const stored = sanitizeHomeShortcuts(safeLocalStorageGet(HOME_ICONS_STORAGE_KEY));
  if (stored) return stored;
  const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const h = typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 48) : 740;
  return createDefaultHomeShortcuts(w, h);
}

function sanitizeDockOrder(raw: unknown): AppId[] | null {
  if (!Array.isArray(raw)) return null;
  const valid = raw.filter(
    (id): id is AppId => typeof id === 'string' && id in APP_REGISTRY
  );
  if (valid.length === 0) return null;
  const unique = Array.from(new Set(valid));
  for (const appId of DEFAULT_DOCK_ORDER) {
    if (!unique.includes(appId)) {
      unique.push(appId);
    }
  }
  return unique;
}

function loadStoredDock(): AppId[] {
  return sanitizeDockOrder(safeLocalStorageGet(DOCK_STORAGE_KEY)) ?? DEFAULT_DOCK_ORDER;
}

function migrateCameraFolderToGallery(items: VirtualFileItem[]): {
  items: VirtualFileItem[];
  changed: boolean;
} {
  const cameraFolderIds = new Set(
    items
      .filter(
        (f) =>
          f.kind === 'folder' &&
          f.parentId === null &&
          f.name.toLowerCase() === 'camera'
      )
      .map((f) => f.id)
  );

  let changed = cameraFolderIds.size > 0;
  const migrated: VirtualFileItem[] = [];

  for (const item of items) {
    if (cameraFolderIds.has(item.id)) {
      changed = true;
      continue;
    }
    const isLegacyCamChild =
      (item.parentId !== null && cameraFolderIds.has(item.parentId)) ||
      (item.previousParentId !== undefined &&
        item.previousParentId !== null &&
        cameraFolderIds.has(item.previousParentId));
    const isCameraCapture = item.id.startsWith('cam-');

    if (isLegacyCamChild || (isCameraCapture && !item.galleryOnly)) {
      changed = true;
      migrated.push({
        ...item,
        parentId: null,
        previousParentId: null,
        galleryOnly: true,
      });
    } else {
      migrated.push(item);
    }
  }

  return { items: migrated, changed };
}

function sanitizeFilesList(raw: unknown): VirtualFileItem[] | null {
  if (!Array.isArray(raw)) return null;
  return migrateCameraFolderToGallery(raw as VirtualFileItem[]).items;
}

function loadStoredFiles(): VirtualFileItem[] {
  return sanitizeFilesList(safeLocalStorageGet(FILES_STORAGE_KEY)) ?? INITIAL_FILES;
}

function stripLargeMediaForLocalStorage(items: VirtualFileItem[]): VirtualFileItem[] {
  return items.map((item) => {
    if (!item.mediaId && !item.videoUrl?.startsWith('blob:') && !item.imageUrl?.startsWith('blob:')) {
      return item;
    }
    const copy = { ...item };
    if (copy.imageUrl?.startsWith('blob:') || (copy.imageUrl && copy.imageUrl.length > 65536)) {
      delete copy.imageUrl;
    }
    if (copy.videoUrl?.startsWith('blob:') || (copy.videoUrl && copy.videoUrl.length > 65536)) {
      delete copy.videoUrl;
    }
    return copy;
  });
}

function createInitialWindows(): WindowInstance[] {
  return [];
}

function sanitizeWindowsState(raw: unknown): PersistedWindowsState | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = raw as Partial<PersistedWindowsState>;
  if (!Array.isArray(parsed.windows)) return null;
  const validWindows = parsed.windows.filter(
    (w): w is WindowInstance =>
      Boolean(w) &&
      typeof w.id === 'string' &&
      typeof w.appId === 'string' &&
      w.appId in APP_REGISTRY &&
      typeof w.title === 'string' &&
      typeof w.x === 'number' &&
      typeof w.y === 'number' &&
      typeof w.width === 'number' &&
      typeof w.height === 'number' &&
      typeof w.zIndex === 'number' &&
      typeof w.minimized === 'boolean' &&
      typeof w.maximized === 'boolean'
  );
  const focused =
    typeof parsed.focusedWindowId === 'string' &&
    validWindows.some((w) => w.id === parsed.focusedWindowId && !w.minimized)
      ? parsed.focusedWindowId
      : null;
  return { windows: validWindows, focusedWindowId: focused };
}

function loadInitialWindowsState(): PersistedWindowsState {
  const stored = sanitizeWindowsState(safeLocalStorageGet(WINDOWS_STORAGE_KEY));
  if (stored) return stored;
  return {
    windows: createInitialWindows(),
    focusedWindowId: null,
  };
}

function formatCaptureTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(
    d.getHours()
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

interface ComputedWindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function computeGridBounds(
  count: number,
  wRect: { width: number; height: number }
): ComputedWindowBounds[] {
  if (count <= 0) return [];
  const gap = wRect.width < 640 ? 4 : 8;
  const availW = Math.max(200, wRect.width);
  const availH = Math.max(180, wRect.height);

  if (count === 1) {
    return [
      {
        x: gap,
        y: gap,
        width: Math.max(180, availW - gap * 2),
        height: Math.max(160, availH - gap * 2),
      },
    ];
  }

  const minTileW = availW < 640 ? 150 : 176;
  const maxCols = Math.max(1, Math.min(count, Math.floor((availW - gap) / (minTileW + gap))));
  const idealCols = Math.ceil(Math.sqrt(count * (availW / Math.max(200, availH))));
  const cols = Math.max(1, Math.min(maxCols, idealCols));
  const rows = Math.ceil(count / cols);

  const cellW = Math.floor((availW - gap * (cols + 1)) / cols);
  const cellH = Math.floor((availH - gap * (rows + 1)) / rows);

  // When viewport is large enough to render every tile at a comfortable height, place in a non-overlapping grid
  if (cellW >= minTileW && cellH >= 132) {
    const out: ComputedWindowBounds[] = [];
    for (let idx = 0; idx < count; idx++) {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      out.push({
        x: gap + col * (cellW + gap),
        y: gap + row * (cellH + gap),
        width: cellW,
        height: cellH,
      });
    }
    return out;
  }

  // Compact screens with many windows: tile visible rows within bounds using gentle stepped stack so nothing clips offscreen
  const fitRows = Math.max(1, Math.floor((availH - gap) / (156 + gap)));
  const perLayer = cols * fitRows;
  const slotW = Math.floor((availW - gap * (cols + 1)) / cols);
  const slotH = Math.floor((availH - gap * (fitRows + 1)) / fitRows);
  const out: ComputedWindowBounds[] = [];

  for (let idx = 0; idx < count; idx++) {
    const layer = Math.floor(idx / perLayer);
    const slot = idx % perLayer;
    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const layerOffset = Math.min(24, layer * 6);
    const w = Math.max(170, slotW - layerOffset);
    const h = Math.max(145, slotH - layerOffset);
    out.push({
      x: Math.min(Math.max(gap, availW - w - gap), gap + col * (slotW + gap) + layerOffset),
      y: Math.min(Math.max(gap, availH - h - gap), gap + row * (slotH + gap) + layerOffset),
      width: w,
      height: h,
    });
  }
  return out;
}

export default function App() {
  return <DesktopWorkspace />;
}

function DesktopWorkspace() {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [workspaceRect, setWorkspaceRect] = useState(() => ({
    width: typeof window !== 'undefined' ? Math.max(320, window.innerWidth) : 1280,
    height: typeof window !== 'undefined' ? Math.max(300, window.innerHeight - 48) : 740,
  }));

  const initialDisplay = useMemo(loadStoredDisplay, []);
  const initialWinState = useMemo(loadInitialWindowsState, []);

  const [isDark, setIsDark] = useState(initialDisplay.isDark);
  const [brightness, setBrightness] = useState(initialDisplay.brightness);
  const [wallpaperFailed, setWallpaperFailed] = useState(false);

  const [files, setFiles] = useState<VirtualFileItem[]>(loadStoredFiles);
  const filesRef = useRef<VirtualFileItem[]>(files);
  filesRef.current = files;

  const [driveWallpapers, setDriveWallpapers] = useState<WorkspaceVideoWallpaper[]>([]);
  const driveWallpapersRef = useRef<WorkspaceVideoWallpaper[]>([]);
  driveWallpapersRef.current = driveWallpapers;
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [driveSyncError, setDriveSyncError] = useState<string | null>(null);
  const [hasWorkspaceToken, setHasWorkspaceToken] = useState(() => Boolean(getAccessToken()));

  const [dockOrder, setDockOrder] = useState<AppId[]>(loadStoredDock);
  const [homeShortcuts, setHomeShortcuts] = useState<HomeAppShortcut[]>(loadStoredHomeShortcuts);
  const [appLibraryOpen, setAppLibraryOpen] = useState(false);
  const [homeEditMode, setHomeEditMode] = useState(false);
  const [settings, setSettings] = useState<SystemSettings>(loadStoredSettings);
  const [passwordConfig, setPasswordConfig] = useState<PasswordConfig>(loadPasswordConfigSync);

  const [booting, setBooting] = useState<boolean>(() => {
    const s = loadStoredSettings();
    const p = loadPasswordConfigSync();
    return s.showBootOnLaunch || (p.enabled && p.requireOnBoot);
  });
  const [bootMode, setBootMode] = useState<'boot' | 'lock'>(() => {
    const s = loadStoredSettings();
    const p = loadPasswordConfigSync();
    if (!s.showBootOnLaunch && p.enabled && p.requireOnBoot) {
      return 'lock';
    }
    return 'boot';
  });
  const [bootKey, setBootKey] = useState(0);
  const [snapPreview, setSnapPreview] = useState<SnapZone>(null);

  const [windows, setWindows] = useState<WindowInstance[]>(initialWinState.windows);
  const windowsRef = useRef<WindowInstance[]>(windows);
  windowsRef.current = windows;
  const [focusedWindowId, setFocusedWindowId] = useState<string | null>(
    initialWinState.focusedWindowId
  );
  const winSeqRef = useRef(0);
  const nextZRef = useRef(
    Math.max(15, ...initialWinState.windows.map((w) => w.zIndex), 15) + 1
  );

  // Snapshot synchronous localStorage state at mount BEFORE persistence effects run
  const initialLocalPresenceRef = useRef({
    hasFiles: typeof window !== 'undefined' && safeLocalStorageGet(FILES_STORAGE_KEY) !== null,
    hasDisplay: typeof window !== 'undefined' && safeLocalStorageGet(DISPLAY_STORAGE_KEY) !== null,
    hasSettings: typeof window !== 'undefined' && safeLocalStorageGet(SETTINGS_STORAGE_KEY) !== null,
    hasDock: typeof window !== 'undefined' && safeLocalStorageGet(DOCK_STORAGE_KEY) !== null,
    hasHome: typeof window !== 'undefined' && safeLocalStorageGet(HOME_ICONS_STORAGE_KEY) !== null,
    hasWindows: typeof window !== 'undefined' && safeLocalStorageGet(WINDOWS_STORAGE_KEY) !== null,
  });

  const filesHydratedRef = useRef(false);
  const pendingMediaSavesRef = useRef<Set<string>>(new Set());
  const customHydratedRef = useRef(false);
  const [hydrationReady, setHydrationReady] = useState(false);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  // Device Motion & Orientation accelerated sunlight / 3D button physics (zero UI)
  useEffect(() => {
    return startMotionSunlightEngine();
  }, []);

  // Hydrate files (including camera photo/video blobs) & customizations from IndexedDB fallback on boot
  useEffect(() => {
    let cancelled = false;

    const hydrateAll = async () => {
      try {
        const [
          idbFiles,
          idbDriveWallpapers,
          idbDisplay,
          idbSettings,
          idbDock,
          idbHome,
          idbWindows,
        ] = await Promise.all([
          loadFilesFromIDB(),
          loadSavedDriveWallpapers(),
          readCustomizationIDB<PersistedDisplayState>(DISPLAY_STORAGE_KEY),
          readCustomizationIDB<SystemSettings>(SETTINGS_STORAGE_KEY),
          readCustomizationIDB<AppId[]>(DOCK_STORAGE_KEY),
          readCustomizationIDB<HomeAppShortcut[]>(HOME_ICONS_STORAGE_KEY),
          readCustomizationIDB<PersistedWindowsState>(WINDOWS_STORAGE_KEY),
        ]);

        if (cancelled) return;

        if (idbFiles !== null) {
          const { items: cleanedIdbFiles, changed } = migrateCameraFolderToGallery(idbFiles);
          // Merge non-destructively in case user captured a photo during initial boot hydration
          const byId = new Map<string, VirtualFileItem>();
          for (const item of cleanedIdbFiles) {
            byId.set(item.id, item);
          }
          for (const localItem of filesRef.current) {
            const existing = byId.get(localItem.id);
            if (!existing) {
              byId.set(localItem.id, localItem);
            } else if (
              !existing.imageUrl &&
              !existing.videoUrl &&
              (localItem.imageUrl || localItem.videoUrl)
            ) {
              byId.set(localItem.id, { ...existing, ...localItem });
            }
          }
          const finalFiles = migrateCameraFolderToGallery(Array.from(byId.values())).items;
          setFiles(finalFiles);
          filesRef.current = finalFiles;
          safeLocalStorageSet(FILES_STORAGE_KEY, stripLargeMediaForLocalStorage(finalFiles));
          if (changed) {
            void persistFilesIDB(finalFiles);
          }
        }
        filesHydratedRef.current = true;

        if (idbDriveWallpapers.length > 0 && driveWallpapersRef.current.length === 0) {
          setDriveWallpapers(idbDriveWallpapers);
          driveWallpapersRef.current = idbDriveWallpapers;
        }

        if (!initialLocalPresenceRef.current.hasDisplay) {
          const validDisp = sanitizeDisplay(idbDisplay);
          if (validDisp) {
            setIsDark(validDisp.isDark);
            setBrightness(validDisp.brightness);
            safeLocalStorageSet(DISPLAY_STORAGE_KEY, validDisp);
          }
        }

        if (!initialLocalPresenceRef.current.hasSettings) {
          const validSettings = sanitizeSettings(idbSettings);
          if (validSettings) {
            setSettings(validSettings);
            safeLocalStorageSet(SETTINGS_STORAGE_KEY, validSettings);
          }
        }

        if (!initialLocalPresenceRef.current.hasDock) {
          const validDock = sanitizeDockOrder(idbDock);
          if (validDock) {
            setDockOrder(validDock);
            safeLocalStorageSet(DOCK_STORAGE_KEY, validDock);
          }
        }

        if (!initialLocalPresenceRef.current.hasHome) {
          const validHome = sanitizeHomeShortcuts(idbHome);
          if (validHome) {
            setHomeShortcuts(validHome);
            safeLocalStorageSet(HOME_ICONS_STORAGE_KEY, validHome);
          }
        }

        if (!initialLocalPresenceRef.current.hasWindows) {
          const validWin = sanitizeWindowsState(idbWindows);
          if (validWin) {
            setWindows(validWin.windows);
            setFocusedWindowId(validWin.focusedWindowId);
            nextZRef.current =
              Math.max(15, ...validWin.windows.map((w) => w.zIndex), 15) + 1;
            safeLocalStorageSet(WINDOWS_STORAGE_KEY, validWin);
          }
        }

        customHydratedRef.current = true;
        setHydrationReady(true);
      } catch {
        filesHydratedRef.current = true;
        customHydratedRef.current = true;
        setHydrationReady(true);
      }
    };

    void hydrateAll();
    return () => {
      cancelled = true;
    };
  }, []);

  const syncDriveWallpapersWithToken = useCallback(async (tokenOverride?: string) => {
    const token = tokenOverride ?? getAccessToken();
    if (!token) return;
    setSyncingDrive(true);
    setDriveSyncError(null);
    try {
      const synced = await syncDriveMp4Wallpapers(token, (partial) => {
        setDriveWallpapers(partial);
        driveWallpapersRef.current = partial;
      });
      setDriveWallpapers(synced);
      driveWallpapersRef.current = synced;
    } catch (err: unknown) {
      setDriveSyncError(
        err instanceof Error ? err.message : 'Unable to load MP4 wallpapers from Google Drive.'
      );
    } finally {
      setSyncingDrive(false);
    }
  }, []);

  const activateSingleDriveWallpaper = useCallback(
    async (file: {
      id: string;
      name: string;
      mimeType?: string;
      size?: string | number;
      modifiedTime?: string;
    }) => {
      const token = getAccessToken();
      if (!token) {
        throw new Error('Please sign in with Google Workspace first.');
      }
      const activeEntry = await activateDriveWallpaperEntry(token, file);
      const nextList = [
        activeEntry,
        ...driveWallpapersRef.current.filter((w) => w.driveFileId !== activeEntry.driveFileId),
      ];
      setDriveWallpapers(nextList);
      driveWallpapersRef.current = nextList;
      await persistDriveWallpaperMeta(nextList);
      setSettings((prev) => ({
        ...prev,
        wallpaper: `drive:${activeEntry.driveFileId}`,
      }));

      // Cache smaller MP4s in background for offline reload persistence without blocking UI
      void cacheDriveWallpaperInBackground(activeEntry)
        .then(async (cached) => {
          if (!cached) return;
          const updated = driveWallpapersRef.current.map((w) =>
            w.driveFileId === cached.driveFileId ? cached : w
          );
          setDriveWallpapers(updated);
          driveWallpapersRef.current = updated;
          await persistDriveWallpaperMeta(updated);
        })
        .catch(() => {
          // Keep streamUrl active even if background IDB caching skips
        });
    },
    []
  );

  const connectWorkspaceForWallpapers = useCallback(async () => {
    setDriveSyncError(null);
    try {
      const res = await googleSignIn();
      if (res?.accessToken) {
        setHasWorkspaceToken(true);
        await syncDriveWallpapersWithToken(res.accessToken);
      }
    } catch (err: unknown) {
      setDriveSyncError(
        err instanceof Error ? err.message : 'Unable to sign in to Google Workspace.'
      );
    }
  }, [syncDriveWallpapersWithToken]);

  // Auto-sync Google Drive MP4 live wallpapers whenever the user signs into Google Workspace
  useEffect(() => {
    const existingToken = getAccessToken();
    if (existingToken) {
      setHasWorkspaceToken(true);
      void syncDriveWallpapersWithToken(existingToken);
    }
    return subscribeAccessToken((token) => {
      setHasWorkspaceToken(Boolean(token));
      if (token) {
        void syncDriveWallpapersWithToken(token);
      }
    });
  }, [syncDriveWallpapersWithToken]);

  // Permanently persist files & prune deleted media blobs from IndexedDB (strictly gated until full hydration completes)
  useEffect(() => {
    if (!filesHydratedRef.current || !hydrationReady) return;
    safeLocalStorageSet(FILES_STORAGE_KEY, stripLargeMediaForLocalStorage(files));
    const timer = window.setTimeout(() => {
      void persistFilesIDB(files);
      const activeMediaIds = new Set<string>([
        ...files.map((f) => f.mediaId).filter((id): id is string => Boolean(id)),
        ...driveWallpapers.map((w) => w.mediaId),
        ...pendingMediaSavesRef.current,
      ]);
      void pruneOrphanedMediaIDB(activeMediaIds);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [files, driveWallpapers, hydrationReady]);

  // Permanently persist ALL customizations only AFTER IDB hydration finishes so initial defaults never clobber localStorage/IDB
  useEffect(() => {
    if (!customHydratedRef.current) return;
    const payload: PersistedDisplayState = { isDark, brightness };
    safeLocalStorageSet(DISPLAY_STORAGE_KEY, payload);
    void writeCustomizationIDB(DISPLAY_STORAGE_KEY, payload);
  }, [isDark, brightness, hydrationReady]);

  useEffect(() => {
    if (!customHydratedRef.current) return;
    safeLocalStorageSet(DOCK_STORAGE_KEY, dockOrder);
    void writeCustomizationIDB(DOCK_STORAGE_KEY, dockOrder);
  }, [dockOrder, hydrationReady]);

  useEffect(() => {
    if (!customHydratedRef.current) return;
    safeLocalStorageSet(SETTINGS_STORAGE_KEY, settings);
    void writeCustomizationIDB(SETTINGS_STORAGE_KEY, settings);
  }, [settings, hydrationReady]);

  useEffect(() => {
    if (!customHydratedRef.current) return;
    safeLocalStorageSet(HOME_ICONS_STORAGE_KEY, homeShortcuts);
    void writeCustomizationIDB(HOME_ICONS_STORAGE_KEY, homeShortcuts);
  }, [homeShortcuts, hydrationReady]);

  useEffect(() => {
    if (!customHydratedRef.current) return;
    const timer = window.setTimeout(() => {
      const payload: PersistedWindowsState = { windows, focusedWindowId };
      safeLocalStorageSet(WINDOWS_STORAGE_KEY, payload);
      void writeCustomizationIDB(WINDOWS_STORAGE_KEY, payload);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [windows, focusedWindowId, hydrationReady]);

  // Hydrate password config from IndexedDB fallback if localStorage was cleared
  useEffect(() => {
    let cancelled = false;
    void readPasswordConfigFromIDB().then((idbConfig) => {
      if (cancelled || !idbConfig || !idbConfig.enabled) return;
      setPasswordConfig((current) => {
        if (current.enabled && current.hash === idbConfig.hash) return current;
        savePasswordConfig(idbConfig);
        if (idbConfig.requireOnBoot) {
          setBootMode('lock');
          setBooting(true);
        }
        return idbConfig;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateSettings = useCallback((patch: Partial<SystemSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const updatePasswordConfig = useCallback((next: PasswordConfig) => {
    setPasswordConfig(next);
    savePasswordConfig(next);
  }, []);

  const handleBootComplete = useCallback(() => {
    setBooting(false);
  }, []);

  const triggerRestartBoot = useCallback(() => {
    setBootMode('boot');
    setBootKey((k) => k + 1);
    setBooting(true);
  }, []);

  const triggerLockScreen = useCallback(() => {
    if (!passwordConfig.enabled) return;
    setBootMode('lock');
    setBootKey((k) => k + 1);
    setBooting(true);
  }, [passwordConfig.enabled]);

  // Auto-save captured Camera photos and videos directly to Photos Gallery (no Camera folder in Files)
  const saveCameraCapture = useCallback(async (capture: CameraCapturePayload) => {
    const now = new Date();
    const nowIso = now.toISOString();
    const mediaId = `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    pendingMediaSavesRef.current.add(mediaId);

    try {
      await saveMediaBlobIDB(mediaId, capture.blob);
      const objectUrl = URL.createObjectURL(capture.blob);

      const currentList = filesRef.current;
      const prefix = capture.kind === 'video' ? 'VID' : 'IMG';
      const baseStem = `${prefix}_${formatCaptureTimestamp(now)}`;
      let candidate = `${baseStem}.${capture.extension}`;
      let suffix = 1;
      while (
        currentList.some(
          (f) => !f.trashed && f.name.toLowerCase() === candidate.toLowerCase()
        )
      ) {
        candidate = `${baseStem}_${suffix}.${capture.extension}`;
        suffix += 1;
      }

      const newItem: VirtualFileItem = {
        id: `cam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: candidate,
        parentId: null,
        kind: capture.kind,
        sizeBytes: capture.blob.size,
        updatedAt: nowIso,
        mimeType: capture.mimeType,
        mediaId,
        galleryOnly: true,
        ...(capture.kind === 'video'
          ? { videoUrl: objectUrl }
          : { imageUrl: objectUrl }),
      };

      const nextSnapshot = [...currentList, newItem];
      filesRef.current = nextSnapshot;
      filesHydratedRef.current = true;
      setFiles(nextSnapshot);
      safeLocalStorageSet(FILES_STORAGE_KEY, stripLargeMediaForLocalStorage(nextSnapshot));
      await persistFilesIDB(nextSnapshot);
    } finally {
      pendingMediaSavesRef.current.delete(mediaId);
    }
  }, []);

  // Save Paint, Word, PowerPoint, and Excel exports from StudioSuiteApp directly into Files -> Studio
  const saveStudioFile = useCallback(async (payload: StudioSavePayload) => {
    const nowIso = new Date().toISOString();
    const currentList = filesRef.current;

    let studioFolder = currentList.find(
      (f) =>
        !f.trashed &&
        f.parentId === null &&
        f.kind === 'folder' &&
        f.name.toLowerCase() === 'studio'
    );
    const extraItems: VirtualFileItem[] = [];
    if (!studioFolder) {
      const folderId = currentList.some((f) => f.id === 'folder-studio')
        ? `folder-studio-${Date.now()}`
        : 'folder-studio';
      studioFolder = {
        id: folderId,
        name: 'Studio',
        parentId: null,
        kind: 'folder',
        sizeBytes: 0,
        updatedAt: nowIso,
      };
      extraItems.push(studioFolder);
    }

    let candidate = payload.name.trim() || `Studio_${Date.now()}`;
    let suffix = 1;
    while (
      currentList.some(
        (f) =>
          !f.trashed &&
          f.parentId === studioFolder!.id &&
          f.name.toLowerCase() === candidate.toLowerCase()
      )
    ) {
      const dot = payload.name.lastIndexOf('.');
      candidate =
        dot > 0
          ? `${payload.name.slice(0, dot)}_${suffix}${payload.name.slice(dot)}`
          : `${payload.name}_${suffix}`;
      suffix += 1;
    }

    let mediaId: string | undefined;
    let imageUrl: string | undefined;
    let sizeBytes = 0;

    if (payload.kind === 'image' && payload.blob) {
      mediaId = `studio-img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await saveMediaBlobIDB(mediaId, payload.blob);
      imageUrl = URL.createObjectURL(payload.blob);
      sizeBytes = payload.blob.size;
    } else {
      sizeBytes = payload.content ? new Blob([payload.content]).size : 0;
    }

    const newItem: VirtualFileItem = {
      id: `studio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: candidate,
      parentId: studioFolder.id,
      kind: payload.kind,
      sizeBytes,
      updatedAt: nowIso,
      mimeType: payload.mimeType,
      ...(mediaId ? { mediaId } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(payload.content !== undefined ? { content: payload.content } : {}),
    };

    const nextSnapshot = [...currentList, ...extraItems, newItem];
    filesRef.current = nextSnapshot;
    filesHydratedRef.current = true;
    setFiles(nextSnapshot);
    await persistFilesIDB(nextSnapshot);
  }, []);

  // Import a video from the device gallery/picker, convert only if browser codec is unsupported, apply immediately, and persist to IDB in background
  const importGalleryVideoWallpaper = useCallback(
    async (file: File, onProgress?: (status: string) => void) => {
      const MAX_BYTES = 250 * 1024 * 1024;
      if (file.size > MAX_BYTES) {
        throw new Error('Selected video exceeds 250 MB limit.');
      }
      if (file.size < 1024) {
        throw new Error('Selected video file appears empty.');
      }

      onProgress?.('Checking video...');
      const localTestUrl = URL.createObjectURL(file);
      const canPlayNatively = await new Promise<boolean>((resolve) => {
        const probe = document.createElement('video');
        probe.muted = true;
        probe.playsInline = true;
        probe.preload = 'auto';

        let settled = false;
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timer);
          probe.onloadedmetadata = null;
          probe.onloadeddata = null;
          probe.oncanplay = null;
          probe.onerror = null;
          probe.removeAttribute('src');
          probe.load();
          resolve(ok);
        };

        const timer = window.setTimeout(() => done(false), 1400);
        probe.onloadedmetadata = () => {
          if (probe.videoWidth > 0 && probe.videoHeight > 0 && probe.readyState >= 2) {
            done(true);
            return;
          }
          try {
            probe.currentTime = 0.01;
          } catch {
            // ignore seek failure
          }
        };
        probe.onloadeddata = () => done(probe.videoWidth > 0 && probe.videoHeight > 0);
        probe.oncanplay = () => done(probe.videoWidth > 0 && probe.videoHeight > 0);
        probe.onerror = () => done(false);
        probe.src = localTestUrl;
      });

      let playableBlob: Blob = file;
      let objectUrl = localTestUrl;

      if (!canPlayNatively) {
        URL.revokeObjectURL(localTestUrl);
        let convertedUrl: string | undefined;

        const DIRECT_LIMIT = 8 * 1024 * 1024;
        if (file.size <= DIRECT_LIMIT) {
          onProgress?.('Converting video...');
          const transcodeRes = await fetch('/api/video/transcode', {
            method: 'POST',
            headers: { 'Content-Type': file.type || 'application/octet-stream' },
            body: file,
          });
          if (!transcodeRes.ok) {
            let msg = 'Failed to convert device video for browser playback.';
            try {
              const data = (await transcodeRes.json()) as { error?: string };
              if (data.error) msg = data.error;
            } catch {
              // ignore
            }
            throw new Error(msg);
          }
          const data = (await transcodeRes.json()) as { url?: string };
          convertedUrl = data.url;
        } else {
          const CHUNK_SIZE = 4 * 1024 * 1024;
          const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
          onProgress?.('Uploading 0%...');
          const initRes = await fetch('/api/video/upload/init', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ totalSize: file.size, totalChunks }),
          });
          if (!initRes.ok) {
            const errData = (await initRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(errData.error || 'Failed to start video upload.');
          }
          const { uploadId } = (await initRes.json()) as { uploadId: string };

          for (let idx = 0; idx < totalChunks; idx += 1) {
            const start = idx * CHUNK_SIZE;
            const end = Math.min(file.size, start + CHUNK_SIZE);
            const pct = Math.round(((idx + 0.5) / totalChunks) * 100);
            onProgress?.(`Uploading ${pct}%...`);
            const chunkRes = await fetch('/api/video/upload/chunk', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-upload-id': uploadId,
                'x-chunk-index': String(idx),
              },
              body: file.slice(start, end),
            });
            if (!chunkRes.ok) {
              const errData = (await chunkRes.json().catch(() => ({}))) as { error?: string };
              throw new Error(errData.error || 'Failed while uploading video.');
            }
          }

          onProgress?.('Converting video...');
          const completeRes = await fetch('/api/video/upload/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uploadId }),
          });
          if (!completeRes.ok) {
            const errData = (await completeRes.json().catch(() => ({}))) as { error?: string };
            throw new Error(errData.error || 'Failed to convert device video for browser playback.');
          }
          const data = (await completeRes.json()) as { url?: string };
          convertedUrl = data.url;
        }

        if (!convertedUrl) {
          throw new Error('Conversion did not return a video URL.');
        }
        onProgress?.('Preparing playback...');
        playableBlob = await fetchBlobInRangeChunks(convertedUrl);
        objectUrl = URL.createObjectURL(playableBlob);
      }

      const nowIso = new Date().toISOString();
      const mediaId = `gallery-wp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      pendingMediaSavesRef.current.add(mediaId);

      const currentList = filesRef.current;
      let wpFolder = currentList.find(
        (f) =>
          !f.trashed &&
          f.parentId === null &&
          f.kind === 'folder' &&
          f.name.toLowerCase() === 'wallpapers'
      );
      const extraItems: VirtualFileItem[] = [];
      if (!wpFolder) {
        const folderId = currentList.some((f) => f.id === 'folder-wallpapers')
          ? `folder-wallpapers-${Date.now()}`
          : 'folder-wallpapers';
        wpFolder = {
          id: folderId,
          name: 'Wallpapers',
          parentId: null,
          kind: 'folder',
          sizeBytes: 0,
          updatedAt: nowIso,
        };
        extraItems.push(wpFolder);
      }

      const cleanName = file.name.trim() || `Wallpaper_${Date.now()}.mp4`;
      const newItem: VirtualFileItem = {
        id: `wp-vid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        parentId: wpFolder.id,
        kind: 'video',
        sizeBytes: playableBlob.size,
        updatedAt: nowIso,
        mimeType: playableBlob.type || 'video/mp4',
        mediaId,
        videoUrl: objectUrl,
      };

      const nextSnapshot = [...currentList, ...extraItems, newItem];
      filesRef.current = nextSnapshot;
      filesHydratedRef.current = true;
      setFiles(nextSnapshot);
      setSettings((prev) => ({
        ...prev,
        wallpaper: `video:${newItem.id}`,
      }));

      // Persist large video blob to IndexedDB asynchronously after playback begins so UI never freezes
      window.setTimeout(() => {
        void saveMediaBlobIDB(mediaId, playableBlob)
          .then(() => persistFilesIDB(filesRef.current))
          .finally(() => {
            pendingMediaSavesRef.current.delete(mediaId);
          });
      }, 60);
    },
    []
  );

  const deleteLocalVideoWallpaper = useCallback((fileId: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== fileId));
    setSettings((prev) =>
      prev.wallpaper === `video:${fileId}`
        ? { ...prev, wallpaper: 'f1-racing' }
        : prev
    );
  }, []);

  // Measure workspace bounds across all devices (iPhone, iPad, Desktop) and auto-adjust window bounds
  useEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    const updateRect = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.max(300, rect.width);
      const nextH = Math.max(260, rect.height);
      setWorkspaceRect({ width: nextW, height: nextH });
      setWindows((prev) => {
        let changed = false;
        const margin = nextW < 640 ? 4 : 8;
        const nextList = prev.map((w) => {
          if (w.maximized) {
            if (w.x === 0 && w.y === 0 && w.width === nextW && w.height === nextH) {
              return w;
            }
            changed = true;
            return {
              ...w,
              x: 0,
              y: 0,
              width: nextW,
              height: nextH,
            };
          }
          if (w.snapZone === 'left' || w.snapZone === 'right') {
            if (nextW < 600) {
              const nw = Math.max(200, nextW - margin * 2);
              const nh = Math.max(180, nextH - margin * 2);
              if (w.x === margin && w.y === margin && w.width === nw && w.height === nh) return w;
              changed = true;
              return { ...w, x: margin, y: margin, width: nw, height: nh };
            }
            const gap = 10;
            const halfW = Math.floor((nextW - gap * 3) / 2);
            const fullH = Math.max(200, nextH - gap * 2);
            const nx = w.snapZone === 'left' ? gap : gap * 2 + halfW;
            if (w.x === nx && w.y === gap && w.width === halfW && w.height === fullH) return w;
            changed = true;
            return { ...w, x: nx, y: gap, width: halfW, height: fullH };
          }
          const maxAvailW = Math.max(180, nextW - margin * 2);
          const maxAvailH = Math.max(140, nextH - margin * 2);
          const clampedW = Math.min(w.width, maxAvailW);
          const clampedH = Math.min(w.height, maxAvailH);
          const clampedX = Math.max(margin, Math.min(w.x, Math.max(margin, nextW - clampedW - margin)));
          const clampedY = Math.max(margin, Math.min(w.y, Math.max(margin, nextH - clampedH - margin)));
          if (
            clampedW === w.width &&
            clampedH === w.height &&
            clampedX === w.x &&
            clampedY === w.y
          ) {
            return w;
          }
          changed = true;
          return {
            ...w,
            x: clampedX,
            y: clampedY,
            width: clampedW,
            height: clampedH,
          };
        });
        return changed ? nextList : prev;
      });
    };
    updateRect();
    const ro = new ResizeObserver(updateRect);
    ro.observe(el);
    window.addEventListener('resize', updateRect);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateRect);
    };
  }, []);

  const focusWindow = useCallback((id: string) => {
    const nextZ = ++nextZRef.current;
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, minimized: false, zIndex: nextZ } : w))
    );
    setFocusedWindowId(id);
  }, []);

  const openNewWindow = useCallback(
    (
      appId: AppId,
      _dropPoint?: { clientX: number; clientY: number },
      initialPayload?: WindowInstance['initialPayload']
    ) => {
      const def = APP_REGISTRY[appId];
      const nextZ = ++nextZRef.current;
      const restoreW = Math.min(def.defaultWidth, Math.max(280, workspaceRect.width - 28));
      const restoreH = Math.min(def.defaultHeight, Math.max(240, workspaceRect.height - 28));
      const restoreX = Math.max(12, Math.round((workspaceRect.width - restoreW) / 2));
      const restoreY = Math.max(12, Math.round((workspaceRect.height - restoreH) / 2));

      const newWin: WindowInstance = {
        id: `win-${appId}-${Date.now()}-${++winSeqRef.current}`,
        appId,
        title: def.name,
        x: 0,
        y: 0,
        width: workspaceRect.width,
        height: workspaceRect.height,
        zIndex: nextZ,
        minimized: false,
        maximized: true,
        snapZone: 'maximize',
        restoreBounds: {
          x: restoreX,
          y: restoreY,
          width: restoreW,
          height: restoreH,
        },
        ...(initialPayload ? { initialPayload } : {}),
      };

      setWindows((prev) => [...prev, newWin]);
      setFocusedWindowId(newWin.id);
    },
    [workspaceRect.width, workspaceRect.height]
  );

  const activateApp = useCallback(
    (appId: AppId) => {
      const existing = windowsRef.current
        .filter((w) => w.appId === appId)
        .sort((a, b) => b.zIndex - a.zIndex);

      if (existing.length === 0) {
        openNewWindow(appId);
        return;
      }

      const topWin = existing[0];
      if (topWin.minimized) {
        focusWindow(topWin.id);
      } else if (focusedWindowId === topWin.id) {
        setWindows((prev) =>
          prev.map((w) => (w.id === topWin.id ? { ...w, minimized: true } : w))
        );
        setFocusedWindowId(null);
      } else {
        focusWindow(topWin.id);
      }
    },
    [focusedWindowId, openNewWindow, focusWindow]
  );

  const closeWindow = useCallback((id: string) => {
    setWindows((prev) => prev.filter((w) => w.id !== id));
    setFocusedWindowId((curr) => (curr === id ? null : curr));
  }, []);

  const minimizeWindow = useCallback((id: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, minimized: true } : w)));
    setFocusedWindowId((curr) => (curr === id ? null : curr));
  }, []);

  const toggleMaximize = useCallback(
    (id: string) => {
      const nextZ = ++nextZRef.current;
      const margin = workspaceRect.width < 640 ? 6 : 8;
      setWindows((prev) =>
        prev.map((w) => {
          if (w.id !== id) return w;
          if (w.maximized) {
            const restore = w.restoreBounds ?? {
              x: margin,
              y: 24,
              width: Math.min(APP_REGISTRY[w.appId].defaultWidth, workspaceRect.width - margin * 2),
              height: Math.min(APP_REGISTRY[w.appId].defaultHeight, workspaceRect.height - margin * 2),
            };
            return {
              ...w,
              ...restore,
              maximized: false,
              snapZone: null,
              zIndex: nextZ,
            };
          }
          return {
            ...w,
            restoreBounds: w.snapZone
              ? w.restoreBounds
              : { x: w.x, y: w.y, width: w.width, height: w.height },
            x: 0,
            y: 0,
            width: workspaceRect.width,
            height: workspaceRect.height,
            maximized: true,
            snapZone: 'maximize',
            zIndex: nextZ,
          };
        })
      );
      setFocusedWindowId(id);
    },
    [workspaceRect]
  );

  const snapWindow = useCallback(
    (id: string, zone: SnapZone) => {
      if (!zone) return;
      if (zone === 'maximize' || workspaceRect.width < 600) {
        toggleMaximize(id);
        return;
      }
      const nextZ = ++nextZRef.current;
      const gap = 10;
      const halfW = Math.floor((workspaceRect.width - gap * 3) / 2);
      const fullH = Math.max(260, workspaceRect.height - gap * 2);

      setWindows((prev) =>
        prev.map((w) => {
          if (w.id !== id) return w;
          const restore = w.restoreBounds ?? { x: w.x, y: w.y, width: w.width, height: w.height };
          return {
            ...w,
            restoreBounds: restore,
            x: zone === 'left' ? gap : gap * 2 + halfW,
            y: gap,
            width: halfW,
            height: fullH,
            maximized: false,
            snapZone: zone,
            zIndex: nextZ,
          };
        })
      );
      setFocusedWindowId(id);
    },
    [workspaceRect, toggleMaximize]
  );

  const moveWindow = useCallback((id: string, x: number, y: number) => {
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, x, y, maximized: false, snapZone: null } : w))
    );
  }, []);

  const resizeWindow = useCallback(
    (id: string, x: number, y: number, width: number, height: number) => {
      setWindows((prev) =>
        prev.map((w) =>
          w.id === id
            ? { ...w, x, y, width, height, maximized: false, snapZone: null }
            : w
        )
      );
    },
    []
  );

  // Adaptive Workspace Layout Presets
  const handleTileSplit = useCallback(() => {
    const current = windowsRef.current;
    const visible = current.filter((w) => !w.minimized);
    const targets = visible.length >= 2 ? visible.slice(-2) : current.slice(-2);
    if (targets.length === 0) return;
    if (targets.length === 1) {
      snapWindow(targets[0].id, 'maximize');
      return;
    }

    const gap = 10;
    if (workspaceRect.width < 640) {
      const halfH = Math.floor((workspaceRect.height - gap * 3) / 2);
      const fullW = Math.max(200, workspaceRect.width - gap * 2);
      setWindows((prev) =>
        prev.map((w) => {
          if (w.id === targets[0].id) {
            return {
              ...w,
              minimized: false,
              maximized: false,
              snapZone: null,
              x: gap,
              y: gap,
              width: fullW,
              height: Math.max(160, halfH),
            };
          }
          if (w.id === targets[1].id) {
            return {
              ...w,
              minimized: false,
              maximized: false,
              snapZone: null,
              x: gap,
              y: gap * 2 + halfH,
              width: fullW,
              height: Math.max(160, halfH),
            };
          }
          return w;
        })
      );
      return;
    }

    const halfW = Math.floor((workspaceRect.width - gap * 3) / 2);
    const fullH = Math.max(200, workspaceRect.height - gap * 2);

    setWindows((prev) =>
      prev.map((w) => {
        if (w.id === targets[0].id) {
          return {
            ...w,
            minimized: false,
            maximized: false,
            snapZone: 'left',
            x: gap,
            y: gap,
            width: halfW,
            height: fullH,
          };
        }
        if (w.id === targets[1].id) {
          return {
            ...w,
            minimized: false,
            maximized: false,
            snapZone: 'right',
            x: gap * 2 + halfW,
            y: gap,
            width: halfW,
            height: fullH,
          };
        }
        return w;
      })
    );
  }, [workspaceRect, snapWindow]);

  const handleTileGrid = useCallback(() => {
    setWindows((prev) => {
      if (prev.length === 0) return prev;
      const bounds = computeGridBounds(prev.length, workspaceRect);
      return prev.map((w, idx) => {
        const b = bounds[idx];
        return {
          ...w,
          minimized: false,
          maximized: false,
          snapZone: null,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
        };
      });
    });
  }, [workspaceRect]);

  const handleOpenAllApps = useCallback(() => {
    const now = Date.now();
    let lastFocusedId: string | null = null;
    setWindows((prev) => {
      const existingByApp = new Map<AppId, WindowInstance>();
      for (const w of prev) {
        if (!existingByApp.has(w.appId)) {
          existingByApp.set(w.appId, w);
        }
      }

      const combined: WindowInstance[] = [];
      for (const appId of DEFAULT_DOCK_ORDER) {
        const existing = existingByApp.get(appId);
        if (existing) {
          combined.push(existing);
        } else {
          const def = APP_REGISTRY[appId];
          combined.push({
            id: `win-${appId}-${now}-${++winSeqRef.current}`,
            appId,
            title: def.name,
            x: 0,
            y: 0,
            width: Math.min(def.defaultWidth, workspaceRect.width),
            height: Math.min(def.defaultHeight, workspaceRect.height),
            zIndex: ++nextZRef.current,
            minimized: false,
            maximized: false,
            snapZone: null,
          });
        }
      }

      const bounds = computeGridBounds(combined.length, workspaceRect);
      const laidOut = combined.map((w, idx) => {
        const b = bounds[idx];
        return {
          ...w,
          minimized: false,
          maximized: false,
          snapZone: null as SnapZone,
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          zIndex: ++nextZRef.current,
        };
      });
      lastFocusedId = laidOut.length > 0 ? laidOut[laidOut.length - 1].id : null;
      return laidOut;
    });
    if (lastFocusedId) {
      setFocusedWindowId(lastFocusedId);
    }
  }, [workspaceRect]);

  const handleCascade = useCallback(() => {
    const isCompact = workspaceRect.width < 640;
    setWindows((prev) =>
      prev.map((w, idx) => {
        const def = APP_REGISTRY[w.appId];
        const targetW = isCompact
          ? Math.max(200, workspaceRect.width - 16)
          : Math.min(def.defaultWidth, workspaceRect.width - 36);
        const targetH = isCompact
          ? Math.max(200, workspaceRect.height - 48)
          : Math.min(def.defaultHeight, workspaceRect.height - 36);
        return {
          ...w,
          minimized: false,
          maximized: false,
          snapZone: null,
          x: Math.min(
            (isCompact ? 8 : 24) + (idx % 6) * (isCompact ? 6 : 24),
            Math.max(8, workspaceRect.width - targetW - 8)
          ),
          y: Math.min(12 + (idx % 6) * 20, Math.max(8, workspaceRect.height - targetH - 8)),
          width: targetW,
          height: targetH,
          zIndex: 20 + idx,
        };
      })
    );
  }, [workspaceRect]);

  const handleMinimizeAll = useCallback(() => {
    setWindows((prev) => prev.map((w) => ({ ...w, minimized: true })));
    setFocusedWindowId(null);
  }, []);

  const executeAgentTool = useCallback(
    (name: string, args: Record<string, unknown>): AgentToolExecutionResult => {
      switch (name) {
        case 'openApp': {
          const rawAppId = String(args.appId ?? '').trim().toLowerCase() as AppId;
          if (!rawAppId || !(rawAppId in APP_REGISTRY)) {
            return {
              ok: false,
              summary: `Unknown app: ${String(args.appId ?? '')}`,
              detail: { ok: false, error: `Unknown appId "${String(args.appId ?? '')}".` },
            };
          }
          const url = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : undefined;
          const searchQuery =
            typeof args.searchQuery === 'string' && args.searchQuery.trim()
              ? args.searchQuery.trim()
              : undefined;

          if (url || searchQuery) {
            openNewWindow(rawAppId, undefined, { url, searchQuery });
            return {
              ok: true,
              summary: `Opened ${APP_REGISTRY[rawAppId].shortName}${
                searchQuery ? `: ${searchQuery}` : url ? `: ${url}` : ''
              }`,
              detail: { ok: true, appId: rawAppId, url, searchQuery },
            };
          }

          const existing = windowsRef.current
            .filter((w) => w.appId === rawAppId)
            .sort((a, b) => b.zIndex - a.zIndex);
          if (existing.length > 0) {
            focusWindow(existing[0].id);
          } else {
            openNewWindow(rawAppId);
          }
          return {
            ok: true,
            summary: `Opened ${APP_REGISTRY[rawAppId].name}`,
            detail: { ok: true, appId: rawAppId },
          };
        }

        case 'closeApp': {
          const targetWindowId =
            typeof args.windowId === 'string' && args.windowId.trim()
              ? args.windowId.trim()
              : undefined;
          const targetAppId =
            typeof args.appId === 'string' && args.appId.trim()
              ? (args.appId.trim().toLowerCase() as AppId)
              : undefined;

          const currentWins = windowsRef.current;
          let target = targetWindowId
            ? currentWins.find((w) => w.id === targetWindowId)
            : undefined;
          if (!target && targetAppId) {
            target = [...currentWins]
              .filter((w) => w.appId === targetAppId)
              .sort((a, b) => b.zIndex - a.zIndex)[0];
          }
          if (!target) {
            return {
              ok: false,
              summary: 'No matching window open',
              detail: { ok: false, error: 'No matching open window was found.' },
            };
          }
          closeWindow(target.id);
          return {
            ok: true,
            summary: `Closed ${target.title}`,
            detail: { ok: true, closedWindowId: target.id, appId: target.appId },
          };
        }

        case 'arrangeWindows': {
          const layout = String(args.layout ?? '').trim().toLowerCase();
          if (layout === 'open_all') {
            handleOpenAllApps();
            return { ok: true, summary: 'Opened all apps', detail: { ok: true, layout } };
          }
          if (layout === 'split') {
            handleTileSplit();
            return { ok: true, summary: 'Tiled windows 50/50', detail: { ok: true, layout } };
          }
          if (layout === 'grid') {
            handleTileGrid();
            return { ok: true, summary: 'Tiled windows in grid', detail: { ok: true, layout } };
          }
          if (layout === 'cascade') {
            handleCascade();
            return { ok: true, summary: 'Cascaded windows', detail: { ok: true, layout } };
          }
          if (layout === 'minimize_all') {
            handleMinimizeAll();
            return {
              ok: true,
              summary: 'Minimized all windows',
              detail: { ok: true, layout },
            };
          }
          return {
            ok: false,
            summary: `Unknown layout: ${layout}`,
            detail: { ok: false, error: `Unsupported layout "${layout}".` },
          };
        }

        case 'createFile': {
          const rawName = String(args.name ?? '').trim();
          if (!rawName) {
            return {
              ok: false,
              summary: 'Missing file name',
              detail: { ok: false, error: 'File name is required.' },
            };
          }
          const rawKind = String(args.kind ?? 'text').trim().toLowerCase();
          const kind: VirtualFileItem['kind'] =
            rawKind === 'folder' ? 'folder' : rawKind === 'code' ? 'code' : 'text';
          const content = kind === 'folder' ? undefined : String(args.content ?? '');

          const currentList = filesRef.current;
          let candidate = rawName;
          let suffix = 1;
          while (
            currentList.some(
              (f) => !f.trashed && f.parentId === null && f.name.toLowerCase() === candidate.toLowerCase()
            )
          ) {
            const dotIdx = rawName.lastIndexOf('.');
            if (dotIdx > 0 && kind !== 'folder') {
              candidate = `${rawName.slice(0, dotIdx)}_${suffix}${rawName.slice(dotIdx)}`;
            } else {
              candidate = `${rawName}_${suffix}`;
            }
            suffix++;
          }

          const newItem: VirtualFileItem = {
            id: `${kind === 'folder' ? 'folder' : 'file'}-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 6)}`,
            name: candidate,
            parentId: null,
            kind,
            sizeBytes: content ? new Blob([content]).size : 0,
            updatedAt: new Date().toISOString(),
            ...(kind !== 'folder'
              ? {
                  mimeType: kind === 'code' ? 'text/plain' : 'text/markdown',
                  content: content ?? '',
                }
              : {}),
          };

          const nextSnapshot = [...currentList, newItem];
          filesRef.current = nextSnapshot;
          setFiles(nextSnapshot);
          return {
            ok: true,
            summary: `Created ${kind === 'folder' ? 'folder' : 'file'} ${candidate}`,
            detail: { ok: true, id: newItem.id, name: candidate, kind },
          };
        }

        case 'buildApp': {
          const appName = String(args.appName ?? '').trim() || 'CustomApp';
          const appDescription = String(args.appDescription ?? '').trim();
          const codeContent = String(args.codeContent ?? '').trim();
          if (!codeContent) {
            return {
              ok: false,
              summary: 'Missing app code content',
              detail: { ok: false, error: 'codeContent is required to build an app.' },
            };
          }
          const slug = appName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'CustomApp';
          const ext = codeContent.includes('<html') || codeContent.includes('<!doctype') ? 'html' : 'tsx';
          const fileName = `${slug}.${ext}`;
          const fullContent = appDescription
            ? `${ext === 'html' ? `<!-- ${appDescription} -->` : `// ${appDescription}`}\n${codeContent}`
            : codeContent;

          const currentList = filesRef.current;
          let candidate = fileName;
          let suffix = 1;
          while (
            currentList.some(
              (f) => !f.trashed && f.parentId === null && f.name.toLowerCase() === candidate.toLowerCase()
            )
          ) {
            candidate = `${slug}_${suffix}.${ext}`;
            suffix += 1;
          }

          const newItem: VirtualFileItem = {
            id: `app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: candidate,
            parentId: null,
            kind: 'code',
            sizeBytes: new Blob([fullContent]).size,
            updatedAt: new Date().toISOString(),
            mimeType: ext === 'html' ? 'text/html' : 'text/plain',
            content: fullContent,
          };

          const nextSnapshot = [...currentList, newItem];
          filesRef.current = nextSnapshot;
          setFiles(nextSnapshot);
          return {
            ok: true,
            summary: `Built ${appName} (${candidate})`,
            detail: { ok: true, id: newItem.id, name: candidate, appName },
          };
        }

        case 'updateFile': {
          const query = String(args.fileName ?? '').trim().toLowerCase();
          const content = String(args.content ?? '');
          if (!query) {
            return {
              ok: false,
              summary: 'Missing target file name',
              detail: { ok: false, error: 'fileName is required.' },
            };
          }
          const currentList = filesRef.current;
          const activeFiles = currentList.filter((f) => !f.trashed && f.kind !== 'folder');
          const match =
            activeFiles.find((f) => f.name.toLowerCase() === query) ??
            activeFiles.find((f) => f.name.toLowerCase().includes(query));

          if (!match) {
            return {
              ok: false,
              summary: `File not found: ${String(args.fileName ?? '')}`,
              detail: { ok: false, error: `No active file matched "${String(args.fileName ?? '')}".` },
            };
          }

          const nextBytes = new Blob([content]).size;
          const nowIso = new Date().toISOString();
          const nextSnapshot = currentList.map((f) =>
            f.id === match.id
              ? { ...f, content, sizeBytes: nextBytes, updatedAt: nowIso }
              : f
          );
          filesRef.current = nextSnapshot;
          setFiles(nextSnapshot);
          return {
            ok: true,
            summary: `Updated ${match.name}`,
            detail: { ok: true, id: match.id, name: match.name, sizeBytes: nextBytes },
          };
        }

        case 'deleteFile': {
          const query = String(args.fileName ?? '').trim().toLowerCase();
          if (!query) {
            return {
              ok: false,
              summary: 'Missing target file name',
              detail: { ok: false, error: 'fileName is required.' },
            };
          }
          const currentList = filesRef.current;
          const activeItems = currentList.filter((f) => !f.trashed);
          const match =
            activeItems.find((f) => f.name.toLowerCase() === query) ??
            activeItems.find((f) => f.name.toLowerCase().includes(query));

          if (!match) {
            return {
              ok: false,
              summary: `Item not found: ${String(args.fileName ?? '')}`,
              detail: { ok: false, error: `No active file matched "${String(args.fileName ?? '')}".` },
            };
          }

          const nextSnapshot = currentList.map((f) =>
            f.id === match.id
              ? { ...f, trashed: true, previousParentId: f.parentId }
              : f
          );
          filesRef.current = nextSnapshot;
          setFiles(nextSnapshot);
          return {
            ok: true,
            summary: `Moved ${match.name} to Trash`,
            detail: { ok: true, id: match.id, name: match.name },
          };
        }

        case 'updateSystemSettings': {
          const changes: string[] = [];
          if (typeof args.isDark === 'boolean') {
            setIsDark(args.isDark);
            changes.push(args.isDark ? 'Dark mode' : 'Light mode');
          }
          if (typeof args.brightness === 'number' && Number.isFinite(args.brightness)) {
            const clamped = Math.max(55, Math.min(100, Math.round(args.brightness)));
            setBrightness(clamped);
            changes.push(`Brightness ${clamped}%`);
          }
          const patch: Partial<SystemSettings> = {};
          if (
            typeof args.wallpaper === 'string' &&
            (args.wallpaper === 'f1-racing' ||
              args.wallpaper.startsWith('video:') ||
              args.wallpaper.startsWith('drive:'))
          ) {
            patch.wallpaper = args.wallpaper as WallpaperPreset;
            changes.push(`Wallpaper ${args.wallpaper}`);
          }
          if (typeof args.snapIconsToGrid === 'boolean') {
            patch.snapIconsToGrid = args.snapIconsToGrid;
            changes.push(args.snapIconsToGrid ? 'Grid snap enabled' : 'Free icon placement');
          }
          if (Object.keys(patch).length > 0) {
            updateSettings(patch);
          }

          if (changes.length === 0) {
            return {
              ok: false,
              summary: 'No valid settings supplied',
              detail: { ok: false, error: 'No recognized settings fields were provided.' },
            };
          }
          return {
            ok: true,
            summary: changes.join(', '),
            detail: { ok: true, applied: changes },
          };
        }

        case 'systemPower': {
          const action = String(args.action ?? '').trim().toLowerCase();
          if (action === 'lock') {
            if (!passwordConfig.enabled) {
              return {
                ok: false,
                summary: 'Password lock is not enabled',
                detail: {
                  ok: false,
                  error: 'OS password is not configured. Enable it in Settings > Security first.',
                },
              };
            }
            triggerLockScreen();
            return { ok: true, summary: 'Locked Saffonixos', detail: { ok: true, action } };
          }
          if (action === 'restart') {
            triggerRestartBoot();
            return { ok: true, summary: 'Restarting Saffonixos', detail: { ok: true, action } };
          }
          return {
            ok: false,
            summary: `Unknown power action: ${action}`,
            detail: { ok: false, error: `Unsupported action "${action}".` },
          };
        }

        default:
          return {
            ok: false,
            summary: `Unsupported tool: ${name}`,
            detail: { ok: false, error: `Unknown tool "${name}".` },
          };
      }
    },
    [
      passwordConfig.enabled,
      openNewWindow,
      focusWindow,
      closeWindow,
      handleOpenAllApps,
      handleTileSplit,
      handleTileGrid,
      handleCascade,
      handleMinimizeAll,
      updateSettings,
      triggerLockScreen,
      triggerRestartBoot,
    ]
  );

  const agentWorkspaceContext = useMemo(
    () => ({
      openWindows: windows.map((w) => ({
        id: w.id,
        appId: w.appId,
        title: w.title,
        minimized: w.minimized,
        maximized: w.maximized,
      })),
      files: files
        .filter((f) => !f.trashed)
        .slice(0, 12)
        .map((f) => ({
          name: f.name,
          kind: f.kind,
          sizeBytes: f.sizeBytes,
          ...(typeof f.content === 'string' && f.content.length > 0
            ? { contentPreview: f.content.slice(0, 400) }
            : {}),
        })),
      settings: {
        isDark,
        brightness,
        wallpaper: settings.wallpaper,
        snapIconsToGrid: settings.snapIconsToGrid,
        passwordEnabled: passwordConfig.enabled,
      },
      device: {
        width: Math.round(workspaceRect.width),
        height: Math.round(workspaceRect.height),
        isCompact: workspaceRect.width < 640,
      },
    }),
    [windows, files, isDark, brightness, settings, passwordConfig.enabled, workspaceRect]
  );

  const handleResetFiles = useCallback(() => {
    filesRef.current.forEach((f) => {
      if (f.mediaId) void deleteMediaBlobIDB(f.mediaId);
    });
    setFiles([]);
  }, []);

  const handleOpenThemes = useCallback(() => {
    openNewWindow('themes');
  }, [openNewWindow]);

  const handleOpenAppById = useCallback(
    (appId: AppId) => openNewWindow(appId),
    [openNewWindow]
  );

  const handleChangeWallpaper = useCallback(
    (wallpaper: WallpaperPreset) => updateSettings({ wallpaper }),
    [updateSettings]
  );

  const handleSyncDriveWallpapers = useCallback(
    async () => {
      await syncDriveWallpapersWithToken();
    },
    [syncDriveWallpapersWithToken]
  );

  const handleResetAllSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    setIsDark(true);
    setBrightness(100);
    setDockOrder(DEFAULT_DOCK_ORDER);
  }, []);

  const handleResetDockOrder = useCallback(() => setDockOrder(DEFAULT_DOCK_ORDER), []);

  const handleAlignHomeIcons = useCallback(() => {
    const colStep = 90;
    const rowStep = 94;
    const maxRows = Math.max(
      2,
      Math.floor((Math.max(260, workspaceRect.height) - 36) / rowStep)
    );
    setHomeShortcuts((prev) =>
      prev.map((item, idx) => ({
        ...item,
        x: 18 + Math.floor(idx / maxRows) * colStep,
        y: 18 + (idx % maxRows) * rowStep,
      }))
    );
  }, [workspaceRect.height]);

  const handleResetHomeIcons = useCallback(() => {
    setHomeShortcuts(
      createDefaultHomeShortcuts(workspaceRect.width, workspaceRect.height)
    );
  }, [workspaceRect.width, workspaceRect.height]);

  return (
    <div className="w-screen h-dvh overflow-hidden bg-zinc-200 dark:bg-zinc-950 relative">
      {/* Saffonixos Adaptive Bootup & Password Lock Screen */}
      {booting && (
        <BootScreen
          key={bootKey}
          initialMode={bootMode}
          pauseAfterBoot={settings.pauseAfterBoot}
          passwordConfig={passwordConfig}
          onComplete={handleBootComplete}
        />
      )}

      <div
        inert={booting}
        aria-hidden={booting}
        style={{ filter: `brightness(${brightness}%)` }}
        className="w-full h-full flex flex-col overflow-hidden bg-zinc-200 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
      >
        {/* Adaptive Workspace Canvas */}
        <main
          ref={workspaceRef}
          onPointerDown={(e) => {
            if (appLibraryOpen) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const distFromRight = rect.right - e.clientX;
            if (distFromRight > 44) return;
            const startX = e.clientX;
            const onMove = (ev: PointerEvent) => {
              if (startX - ev.clientX >= 28) {
                setAppLibraryOpen(true);
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
              }
            };
            const onUp = () => {
              window.removeEventListener('pointermove', onMove);
              window.removeEventListener('pointerup', onUp);
            };
            window.addEventListener('pointermove', onMove);
            window.addEventListener('pointerup', onUp);
          }}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes('application/x-saffonixos-app') ||
              e.dataTransfer.types.includes('application/x-saffonixos-home-pin')
            ) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            const homePinApp = e.dataTransfer.getData('application/x-saffonixos-home-pin') as AppId;
            if (homePinApp && APP_REGISTRY[homePinApp] && workspaceRef.current) {
              e.preventDefault();
              const rect = workspaceRef.current.getBoundingClientRect();
              const x = Math.max(10, Math.min(rect.width - 88, e.clientX - rect.left - 38));
              const y = Math.max(10, Math.min(rect.height - 92, e.clientY - rect.top - 41));
              setHomeShortcuts((prev) => [
                ...prev,
                {
                  id: `home-${homePinApp}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                  appId: homePinApp,
                  x,
                  y,
                },
              ]);
              setAppLibraryOpen(false);
              return;
            }
            const appId = e.dataTransfer.getData('application/x-saffonixos-app') as AppId;
            if (appId && APP_REGISTRY[appId]) {
              e.preventDefault();
              openNewWindow(appId, { clientX: e.clientX, clientY: e.clientY });
            }
          }}
          className="flex-1 relative overflow-hidden"
        >
          {settings.wallpaper === 'f1-racing' ? (
            <div className="absolute inset-0 overflow-hidden pointer-events-none select-none bg-zinc-950">
              <img
                src={F1_WALLPAPER_URL}
                alt="F1 Racing Live Wallpaper"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover anim-120-f1-live"
              />
              <div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-amber-400/15 to-transparent anim-120-f1-sweep" />
            </div>
          ) : settings.wallpaper.startsWith('drive:') ? (
            (() => {
              const driveId = settings.wallpaper.slice(6);
              const wp = driveWallpapers.find((w) => w.driveFileId === driveId);
              const primarySrc = wp?.streamUrl || wp?.videoUrl;
              if (primarySrc) {
                return (
                  <LiveVideoWallpaper
                    key={`drive-bg-${driveId}`}
                    src={primarySrc}
                    fallbackSrc={wp?.videoUrl}
                    poster={wp?.posterUrl}
                    alt={wp?.name || 'Google Drive Live Wallpaper'}
                    className="absolute inset-0 w-full h-full"
                  />
                );
              }
              return (
                <img
                  src={WALLPAPER_URL}
                  alt="Saffonixos Fallback Backdrop"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
                />
              );
            })()
          ) : settings.wallpaper.startsWith('video:') ? (
            (() => {
              const fileId = settings.wallpaper.slice(6);
              const videoItem = files.find((f) => f.id === fileId);
              if (videoItem && videoItem.videoUrl) {
                return (
                  <LiveVideoWallpaper
                    key={`local-bg-${videoItem.videoUrl}`}
                    src={videoItem.videoUrl}
                    alt={videoItem.name}
                    className="absolute inset-0 w-full h-full"
                  />
                );
              }
              return (
                <div className="absolute inset-0 overflow-hidden pointer-events-none select-none bg-zinc-950">
                  <img
                    src={F1_WALLPAPER_URL}
                    alt="F1 Racing Live Wallpaper"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover anim-120-f1-live"
                  />
                </div>
              );
            })()
          ) : (
            <div className="absolute inset-0 overflow-hidden pointer-events-none select-none bg-zinc-950">
              <img
                src={F1_WALLPAPER_URL}
                alt="F1 Racing Live Wallpaper"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover anim-120-f1-live"
              />
              <div className="absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-amber-400/15 to-transparent anim-120-f1-sweep" />
            </div>
          )}
          <div
            className={`absolute inset-0 pointer-events-none transition-colors duration-200 ${
              isDark ? 'bg-zinc-950/35' : 'bg-white/25'
            }`}
          />

          {/* Customizable Homescreen App Icons (Drag anywhere on desktop) */}
          <HomescreenGrid
            shortcuts={homeShortcuts}
            workspaceRect={workspaceRect}
            snapToGrid={settings.snapIconsToGrid}
            editMode={homeEditMode}
            onChangeEditMode={setHomeEditMode}
            onMoveShortcut={(id, x, y) => {
              setHomeShortcuts((prev) =>
                prev.map((s) => (s.id === id ? { ...s, x, y } : s))
              );
            }}
            onRemoveShortcut={(id) => {
              setHomeShortcuts((prev) => prev.filter((s) => s.id !== id));
            }}
            onOpenApp={(appId) => openNewWindow(appId)}
            onAlignGrid={() => {
              const colStep = 90;
              const rowStep = 94;
              const maxRows = Math.max(
                2,
                Math.floor((Math.max(260, workspaceRect.height) - 36) / rowStep)
              );
              setHomeShortcuts((prev) =>
                prev.map((item, idx) => ({
                  ...item,
                  x: 18 + Math.floor(idx / maxRows) * colStep,
                  y: 18 + (idx % maxRows) * rowStep,
                }))
              );
            }}
            onAddAllApps={() => {
              setHomeShortcuts((prev) => {
                const existing = new Set(prev.map((s) => s.appId));
                const missing = DEFAULT_DOCK_ORDER.filter((id) => !existing.has(id));
                if (missing.length === 0) return prev;
                const colStep = 90;
                const rowStep = 94;
                const maxRows = Math.max(
                  2,
                  Math.floor((Math.max(260, workspaceRect.height) - 36) / rowStep)
                );
                const startIdx = prev.length;
                const added: HomeAppShortcut[] = missing.map((appId, offset) => {
                  const idx = startIdx + offset;
                  return {
                    id: `home-${appId}-${Date.now()}-${offset}`,
                    appId,
                    x: Math.min(
                      Math.max(12, workspaceRect.width - 96),
                      18 + Math.floor(idx / maxRows) * colStep
                    ),
                    y: 18 + (idx % maxRows) * rowStep,
                  };
                });
                return [...prev, ...added];
              });
            }}
            onResetShortcuts={() =>
              setHomeShortcuts(
                createDefaultHomeShortcuts(workspaceRect.width, workspaceRect.height)
              )
            }
            onOpenAppLibrary={() => setAppLibraryOpen(true)}
            onOpenDisplaySettings={() => openNewWindow('settings')}
          />

          {/* Right Swipe-Out App Library Drawer */}
          <AppLibraryDrawer
            open={appLibraryOpen}
            onOpenChange={setAppLibraryOpen}
            shortcuts={homeShortcuts}
            onOpenApp={handleOpenAppById}
            onOpenAllApps={handleOpenAllApps}
            onAddToHome={(appId) => {
              setHomeShortcuts((prev) => {
                const idx = prev.length;
                const colStep = 90;
                const rowStep = 94;
                const maxRows = Math.max(
                  2,
                  Math.floor((Math.max(260, workspaceRect.height) - 36) / rowStep)
                );
                return [
                  ...prev,
                  {
                    id: `home-${appId}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                    appId,
                    x: Math.min(
                      Math.max(12, workspaceRect.width - 96),
                      18 + Math.floor(idx / maxRows) * colStep
                    ),
                    y: Math.min(
                      Math.max(12, workspaceRect.height - 96),
                      18 + (idx % maxRows) * rowStep
                    ),
                  },
                ];
              });
            }}
            onCustomizeHome={() => setHomeEditMode(true)}
          />

          {/* Homescreen Agentic AI Widget */}
          {settings.showAgentWidget && (
            <HomeAgentWidget
              workspaceRect={workspaceRect}
              workspaceContext={agentWorkspaceContext}
              onExecuteTool={executeAgentTool}
            />
          )}

          {/* Edge-Snap Preview Overlay */}
          {snapPreview && (
            <div
              style={{
                left:
                  snapPreview === 'maximize'
                    ? 0
                    : snapPreview === 'right'
                    ? Math.floor(workspaceRect.width / 2) + 5
                    : 10,
                top: snapPreview === 'maximize' ? 0 : 10,
                width:
                  snapPreview === 'maximize'
                    ? workspaceRect.width
                    : Math.floor((workspaceRect.width - 30) / 2),
                height:
                  snapPreview === 'maximize'
                    ? workspaceRect.height
                    : workspaceRect.height - 20,
              }}
              className="anim-120-pop absolute z-40 border-2 border-amber-500 bg-amber-500/15 backdrop-blur-[2px] rounded-[2px] pointer-events-none"
            />
          )}

          {/* Active Multi-Window Stack */}
          {windows.map((win) => (
            <WindowFrame
              key={win.id}
              win={win}
              isFocused={focusedWindowId === win.id}
              workspaceRect={workspaceRect}
              onFocus={focusWindow}
              onClose={closeWindow}
              onMinimize={minimizeWindow}
              onToggleMaximize={toggleMaximize}
              onSnap={snapWindow}
              onMove={moveWindow}
              onResize={resizeWindow}
              onSnapPreview={setSnapPreview}
            >
              <MemoAppContent
                appId={win.appId}
                initialPayload={win.initialPayload}
                isAppFocused={!booting && focusedWindowId === win.id && !win.minimized}
                files={files}
                onChangeFiles={setFiles}
                onResetFiles={handleResetFiles}
                onSaveCameraCapture={saveCameraCapture}
                onSaveStudioFile={saveStudioFile}
                settings={settings}
                isDark={isDark}
                brightness={brightness}
                driveWallpapers={driveWallpapers}
                syncingDrive={syncingDrive}
                driveSyncError={driveSyncError}
                hasWorkspaceToken={hasWorkspaceToken}
                onChangeWallpaper={handleChangeWallpaper}
                onToggleTheme={setIsDark}
                onChangeBrightness={setBrightness}
                onSyncDrive={handleSyncDriveWallpapers}
                onConnectWorkspace={connectWorkspaceForWallpapers}
                onImportDeviceVideo={importGalleryVideoWallpaper}
                onDeleteLocalVideo={deleteLocalVideoWallpaper}
                onActivateDriveWallpaper={activateSingleDriveWallpaper}
                onOpenThemes={handleOpenThemes}
                agentWorkspaceContext={agentWorkspaceContext}
                onExecuteAgentTool={executeAgentTool}
                onUpdateSettings={updateSettings}
                passwordConfig={passwordConfig}
                onUpdatePasswordConfig={updatePasswordConfig}
                onLockScreen={triggerLockScreen}
                onResetAllSettings={handleResetAllSettings}
                onRestartBoot={triggerRestartBoot}
                onTileSplit={handleTileSplit}
                onTileGrid={handleTileGrid}
                onCascade={handleCascade}
                onMinimizeAll={handleMinimizeAll}
                onResetDockOrder={handleResetDockOrder}
                onAlignHomeIcons={handleAlignHomeIcons}
                onResetHomeIcons={handleResetHomeIcons}
                onOpenApp={handleOpenAppById}
                windows={windows}
                workspaceRect={workspaceRect}
              />
            </WindowFrame>
          ))}
        </main>

        {/* Single Unified App Slider + Date/Time + Controls Bar */}
        <TopSystemBar
          dockOrder={dockOrder}
          focusedWindowId={focusedWindowId}
          windows={windows}
          isDark={isDark}
          onToggleTheme={() => setIsDark((d) => !d)}
          onActivateApp={activateApp}
          onOpenNewWindow={handleOpenAppById}
          onReorderDock={setDockOrder}
          onDropAppToDesktop={(appId, clientX, clientY) =>
            openNewWindow(appId, { clientX, clientY })
          }
          onTileSplit={handleTileSplit}
          onTileGrid={handleTileGrid}
          onCascade={handleCascade}
          onMinimizeAll={handleMinimizeAll}
          brightness={brightness}
          onChangeBrightness={setBrightness}
          onFocusWindow={focusWindow}
          onOpenSettings={() => openNewWindow('settings')}
          onRestartBoot={triggerRestartBoot}
          passwordEnabled={passwordConfig.enabled}
          onLockScreen={triggerLockScreen}
        />
      </div>
    </div>
  );
}

interface MemoAppContentProps {
  appId: AppId;
  initialPayload?: WindowInstance['initialPayload'];
  isAppFocused: boolean;
  files: VirtualFileItem[];
  onChangeFiles: React.Dispatch<React.SetStateAction<VirtualFileItem[]>>;
  onResetFiles: () => void;
  onSaveCameraCapture: (capture: CameraCapturePayload) => Promise<void>;
  onSaveStudioFile: (payload: StudioSavePayload) => Promise<void>;
  settings: SystemSettings;
  isDark: boolean;
  brightness: number;
  driveWallpapers: WorkspaceVideoWallpaper[];
  syncingDrive: boolean;
  driveSyncError: string | null;
  hasWorkspaceToken: boolean;
  onChangeWallpaper: (wallpaper: WallpaperPreset) => void;
  onToggleTheme: (next: boolean) => void;
  onChangeBrightness: (next: number) => void;
  onSyncDrive: () => Promise<void>;
  onConnectWorkspace: () => Promise<void>;
  onImportDeviceVideo: (file: File, onProgress?: (status: string) => void) => Promise<void>;
  onDeleteLocalVideo: (fileId: string) => void;
  onActivateDriveWallpaper: (file: {
    id: string;
    name: string;
    mimeType?: string;
    size?: string | number;
    modifiedTime?: string;
  }) => Promise<void>;
  onOpenThemes: () => void;
  agentWorkspaceContext: Record<string, unknown>;
  onExecuteAgentTool: (name: string, args: Record<string, unknown>) => AgentToolExecutionResult;
  onUpdateSettings: (patch: Partial<SystemSettings>) => void;
  passwordConfig: PasswordConfig;
  onUpdatePasswordConfig: (next: PasswordConfig) => void;
  onLockScreen: () => void;
  onResetAllSettings: () => void;
  onRestartBoot: () => void;
  onTileSplit: () => void;
  onTileGrid: () => void;
  onCascade: () => void;
  onMinimizeAll: () => void;
  onResetDockOrder: () => void;
  onAlignHomeIcons: () => void;
  onResetHomeIcons: () => void;
  onOpenApp: (appId: AppId) => void;
  windows: WindowInstance[];
  workspaceRect: { width: number; height: number };
}

const MemoAppContent = memo(function MemoAppContent(props: MemoAppContentProps) {
  switch (props.appId) {
    case 'browser':
      return <PrivateBrowserApp initialUrl={props.initialPayload?.url} />;
    case 'files':
      return (
        <FileManagerApp
          files={props.files}
          onChangeFiles={props.onChangeFiles}
          onResetFiles={props.onResetFiles}
        />
      );
    case 'camera':
      return <CameraApp onSaveCapture={props.onSaveCameraCapture} />;
    case 'youtube':
      return (
        <YouTubeApp
          initialQuery={props.initialPayload?.searchQuery ?? props.initialPayload?.url}
        />
      );
    case 'calculator':
      return <CalculatorApp isFocused={props.isAppFocused} />;
    case 'games':
      return <GamesApp isFocused={props.isAppFocused} />;
    case 'workspace':
      return (
        <GoogleWorkspaceApp
          activeWallpaper={props.settings.wallpaper}
          onSetLiveWallpaper={props.onActivateDriveWallpaper}
          onOpenThemes={props.onOpenThemes}
        />
      );
    case 'studio':
      return <StudioSuiteApp onSaveToFiles={props.onSaveStudioFile} />;
    case 'themes':
      return (
        <ThemesApp
          currentWallpaper={props.settings.wallpaper}
          onChangeWallpaper={props.onChangeWallpaper}
          isDark={props.isDark}
          onToggleTheme={props.onToggleTheme}
          brightness={props.brightness}
          onChangeBrightness={props.onChangeBrightness}
          files={props.files}
          driveWallpapers={props.driveWallpapers}
          syncingDrive={props.syncingDrive}
          driveSyncError={props.driveSyncError}
          hasWorkspaceToken={props.hasWorkspaceToken}
          onSyncDrive={props.onSyncDrive}
          onConnectWorkspace={props.onConnectWorkspace}
          onImportDeviceVideo={props.onImportDeviceVideo}
          onDeleteLocalVideo={props.onDeleteLocalVideo}
        />
      );
    case 'calendar':
      return <CalendarApp />;
    case 'python':
      return <PythonApp />;
    case 'claude':
      return <ClaudeApp />;
    case 'chatgpt':
      return <ChatGptApp />;
    case 'books':
      return <BooksApp />;
    case 'carbonate':
      return (
        <CarbonateApp
          workspaceContext={props.agentWorkspaceContext}
          onExecuteTool={props.onExecuteAgentTool}
        />
      );
    case 'compass':
      return <CompassApp />;
    case 'settings':
      return (
        <SettingsApp
          isDark={props.isDark}
          onToggleTheme={props.onToggleTheme}
          brightness={props.brightness}
          onChangeBrightness={props.onChangeBrightness}
          settings={props.settings}
          onUpdateSettings={props.onUpdateSettings}
          passwordConfig={props.passwordConfig}
          onUpdatePasswordConfig={props.onUpdatePasswordConfig}
          onLockScreen={props.onLockScreen}
          onResetAllSettings={props.onResetAllSettings}
          onRestartBoot={props.onRestartBoot}
          onTileSplit={props.onTileSplit}
          onTileGrid={props.onTileGrid}
          onCascade={props.onCascade}
          onMinimizeAll={props.onMinimizeAll}
          onResetDockOrder={props.onResetDockOrder}
          onAlignHomeIcons={props.onAlignHomeIcons}
          onResetHomeIcons={props.onResetHomeIcons}
          onOpenApp={props.onOpenApp}
          files={props.files}
          onResetFiles={props.onResetFiles}
          windows={props.windows}
          workspaceRect={props.workspaceRect}
        />
      );
  }
}, (prev, next) => {
  if (prev.appId !== next.appId || prev.initialPayload !== next.initialPayload) return false;
  switch (next.appId) {
    case 'calculator':
    case 'games':
      return prev.isAppFocused === next.isAppFocused;
    case 'files':
      return prev.files === next.files;
    case 'workspace':
      return (
        prev.settings.wallpaper === next.settings.wallpaper &&
        prev.onActivateDriveWallpaper === next.onActivateDriveWallpaper &&
        prev.onOpenThemes === next.onOpenThemes
      );
    case 'themes':
      return (
        prev.settings.wallpaper === next.settings.wallpaper &&
        prev.isDark === next.isDark &&
        prev.brightness === next.brightness &&
        prev.files === next.files &&
        prev.driveWallpapers === next.driveWallpapers &&
        prev.syncingDrive === next.syncingDrive &&
        prev.driveSyncError === next.driveSyncError &&
        prev.hasWorkspaceToken === next.hasWorkspaceToken
      );
    case 'carbonate':
      return (
        prev.agentWorkspaceContext === next.agentWorkspaceContext &&
        prev.onExecuteAgentTool === next.onExecuteAgentTool
      );
    case 'settings':
      return (
        prev.isDark === next.isDark &&
        prev.brightness === next.brightness &&
        prev.settings === next.settings &&
        prev.passwordConfig === next.passwordConfig &&
        prev.files === next.files &&
        prev.windows === next.windows &&
        prev.workspaceRect === next.workspaceRect
      );
    default:
      // Browser, Camera, YouTube, Studio, Calendar, Python, Claude, ChatGPT, Books, Compass have stable callbacks
      return true;
  }
});
