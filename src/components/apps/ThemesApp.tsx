import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Film,
  HardDrive,
  Loader2,
  Monitor,
  Palette,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { F1_WALLPAPER_URL, WALLPAPER_URL } from '../../data/apps';
import { formatBytes } from '../../data/initialFiles';
import { WorkspaceVideoWallpaper } from '../../lib/driveWallpapers';
import { VirtualFileItem, WallpaperPreset } from '../../types/os';
import { LiveVideoWallpaper } from '../os/LiveVideoWallpaper';
import { GoogleSignInButton } from '../workspace/GoogleSignInButton';

interface ThemesAppProps {
  currentWallpaper: WallpaperPreset;
  onChangeWallpaper: (wallpaper: WallpaperPreset) => void;
  isDark: boolean;
  onToggleTheme: (dark: boolean) => void;
  brightness: number;
  onChangeBrightness: (b: number) => void;
  files?: VirtualFileItem[];
  driveWallpapers?: WorkspaceVideoWallpaper[];
  syncingDrive?: boolean;
  driveSyncError?: string | null;
  hasWorkspaceToken?: boolean;
  onSyncDrive?: () => Promise<void>;
  onConnectWorkspace?: () => Promise<void>;
  onImportDeviceVideo?: (file: File, onProgress?: (status: string) => void) => Promise<void>;
  onDeleteLocalVideo?: (fileId: string) => void;
}

function VideoThumbPreview({
  src,
  fallbackSrc,
  poster,
  alt,
  onCodecError,
}: {
  src: string;
  fallbackSrc?: string;
  poster?: string;
  alt: string;
  onCodecError?: (msg: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);
  const vidRef = useRef<HTMLVideoElement | null>(null);

  if (hovered) {
    return (
      <div
        onMouseLeave={() => setHovered(false)}
        className="absolute inset-0 w-full h-full"
      >
        <LiveVideoWallpaper
          src={src}
          fallbackSrc={fallbackSrc}
          poster={poster}
          alt={alt}
          preload="metadata"
          onCodecError={onCodecError}
          className="absolute inset-0 w-full h-full"
        />
      </div>
    );
  }

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      className="absolute inset-0 w-full h-full pointer-events-auto"
    >
      {poster && !posterFailed ? (
        <img
          src={poster}
          alt={alt}
          onError={() => setPosterFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : src.startsWith('blob:') ? (
        <video
          ref={vidRef}
          src={src}
          muted
          playsInline
          preload="metadata"
          onLoadedMetadata={() => {
            const el = vidRef.current;
            if (el && el.currentTime < 0.05) {
              try {
                el.currentTime = 0.05;
              } catch {
                // ignore
              }
            }
          }}
          className="w-full h-full object-cover pointer-events-none"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-zinc-950">
          <Video size={18} className="text-zinc-500" />
        </div>
      )}
    </div>
  );
}

const THEME_PRESETS: Array<{
  id: WallpaperPreset;
  name: string;
  description: string;
  previewClass?: string;
  imageUrl?: string;
  isLive?: boolean;
}> = [
  {
    id: 'f1-racing',
    name: 'F1 Racing Live Wallpaper',
    description: 'High-octane F1 speed and precision track dynamics',
    imageUrl: F1_WALLPAPER_URL,
    isLive: true,
  },
];

export function ThemesApp({
  currentWallpaper,
  onChangeWallpaper,
  isDark,
  onToggleTheme,
  brightness,
  onChangeBrightness,
  files = [],
  driveWallpapers = [],
  syncingDrive = false,
  driveSyncError = null,
  hasWorkspaceToken = false,
  onSyncDrive,
  onConnectWorkspace,
  onImportDeviceVideo,
  onDeleteLocalVideo,
}: ThemesAppProps) {
  const [notice, setNotice] = useState<string | null>(null);
  const [codecWarnings, setCodecWarnings] = useState<Record<string, string>>({});
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [importingVideo, setImportingVideo] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [galleryError, setGalleryError] = useState<string | null>(null);

  useEffect(() => {
    if (hasWorkspaceToken && driveWallpapers.length === 0 && !syncingDrive) {
      void onSyncDrive?.();
    }
  }, [hasWorkspaceToken, driveWallpapers.length, syncingDrive, onSyncDrive]);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2400);
  };

  const handleGalleryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportDeviceVideo) return;
    setGalleryError(null);
    setImportingVideo(true);
    setImportStatus('Checking video...');
    try {
      await onImportDeviceVideo(file, (status) => setImportStatus(status));
      flash(`Applied "${file.name}" as live wallpaper`);
    } catch (err) {
      setGalleryError(err instanceof Error ? err.message : 'Could not import selected video.');
    } finally {
      setImportingVideo(false);
      setImportStatus(null);
    }
  };

  const localVideoFiles = useMemo(
    () =>
      files.filter((f) => {
        if (f.trashed) return false;
        const lower = f.name.toLowerCase();
        return (
          f.kind === 'video' ||
          lower.endsWith('.mp4') ||
          lower.endsWith('.webm') ||
          lower.endsWith('.mov') ||
          lower.endsWith('.m4v')
        );
      }),
    [files]
  );

  return (
    <div className="h-full flex flex-col bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 select-none overflow-hidden">
      {/* Header */}
      <div className="px-3 @sm:px-6 py-3 @sm:py-3.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center shrink-0">
            <Palette size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm @sm:text-base font-bold tracking-tight truncate">
              Themes &amp; Wallpapers
            </h1>
            <p className="text-xs text-zinc-500 truncate">
              Customize desktop appearance, brightness, and live MP4 wallpapers
            </p>
          </div>
        </div>
        {notice && (
          <div className="px-3 py-1 bg-emerald-500/10 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 text-xs font-medium rounded-[2px] flex items-center gap-1.5 shrink-0">
            <Check size={12} />
            <span>{notice}</span>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-3 @sm:p-6 min-h-0">
        <div className="space-y-7 max-w-5xl mx-auto">
          {/* Google Workspace MP4 Live Wallpapers */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <HardDrive size={14} className="text-amber-500" />
                <span>
                  Google Workspace Live Wallpapers
                  {driveWallpapers.length > 0 ? ` (${driveWallpapers.length})` : ''}
                </span>
              </div>

              {hasWorkspaceToken ? (
                <button
                  type="button"
                  disabled={syncingDrive}
                  onClick={() => void onSyncDrive?.()}
                  className="h-8 px-3 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors duration-100 whitespace-nowrap"
                >
                  {syncingDrive ? (
                    <Loader2 size={12} className="animate-spin text-amber-500" />
                  ) : (
                    <RefreshCw size={12} />
                  )}
                  <span>{syncingDrive ? 'Syncing Drive...' : 'Sync Workspace'}</span>
                </button>
              ) : (
                <GoogleSignInButton
                  onClick={() => void onConnectWorkspace?.()}
                  disabled={syncingDrive}
                  label={
                    syncingDrive
                      ? 'Connecting...'
                      : driveWallpapers.length > 0
                        ? 'Reconnect Workspace'
                        : 'Sign in with Google'
                  }
                />
              )}
            </div>

            {driveSyncError && (
              <div className="px-3 py-2 border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400 text-xs rounded-[2px]">
                {driveSyncError}
              </div>
            )}

            {driveWallpapers.length > 0 ? (
              <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3.5">
                {driveWallpapers.map((wp) => {
                  const presetId = `drive:${wp.driveFileId}` as WallpaperPreset;
                  const active = currentWallpaper === presetId;
                  const primarySrc = wp.streamUrl || wp.videoUrl;
                  const playable = Boolean(primarySrc);
                  const warning = codecWarnings[wp.driveFileId] || wp.error;
                  return (
                    <button
                      key={wp.driveFileId}
                      type="button"
                      disabled={!playable}
                      onClick={() => {
                        if (!playable) return;
                        onChangeWallpaper(presetId);
                        flash(`Applied "${wp.name}" live wallpaper`);
                      }}
                      className={`p-3 border rounded-[2px] flex items-start gap-3 text-left gpu-120 transition-colors duration-100 ${
                        playable ? 'cursor-pointer' : 'cursor-wait opacity-85'
                      } ${
                        active
                          ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 bg-zinc-50 dark:bg-zinc-900'
                      }`}
                    >
                      <div className="w-24 h-14 border border-zinc-300 dark:border-zinc-700 rounded-[2px] overflow-hidden shrink-0 relative bg-zinc-950 flex items-center justify-center">
                        {primarySrc ? (
                          <VideoThumbPreview
                            src={primarySrc}
                            fallbackSrc={wp.videoUrl}
                            poster={wp.posterUrl}
                            alt={wp.name}
                            onCodecError={(msg) =>
                              setCodecWarnings((prev) =>
                                prev[wp.driveFileId] === msg ? prev : { ...prev, [wp.driveFileId]: msg }
                              )
                            }
                          />
                        ) : wp.downloading ? (
                          <Loader2 size={18} className="animate-spin text-amber-400" />
                        ) : (
                          <Video size={20} className="text-zinc-500" />
                        )}
                        {active && (
                          <div className="absolute inset-0 z-10 bg-amber-500/25 flex items-center justify-center">
                            <Check size={16} strokeWidth={3} className="text-white drop-shadow" />
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="text-xs font-semibold truncate">{wp.name}</div>
                          {active && (
                            <span className="text-[11px] font-medium text-amber-500 shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 leading-snug">
                          {warning
                            ? warning
                            : wp.sizeBytes > 0
                              ? `MP4 · ${formatBytes(wp.sizeBytes)}`
                              : 'Google Drive MP4'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/50 rounded-[2px] text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {syncingDrive ? (
                  <div className="flex items-center gap-2">
                    <Loader2 size={14} className="animate-spin text-amber-500" />
                    <span>Loading MP4 live wallpapers from your Google Workspace Drive...</span>
                  </div>
                ) : hasWorkspaceToken ? (
                  'No MP4 video files found in your Google Drive yet. Upload .mp4 videos to Google Drive and click Sync Workspace.'
                ) : (
                  'Sign in with Google Workspace to automatically import your MP4 videos as looping live wallpapers.'
                )}
              </div>
            )}
          </section>

          {/* Device Gallery & Local OS Video Wallpapers */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Film size={14} className="text-amber-500" />
                <span>
                  Device Gallery &amp; Local Videos
                  {localVideoFiles.length > 0 ? ` (${localVideoFiles.length})` : ''}
                </span>
              </div>

              {onImportDeviceVideo && (
                <>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="video/*,.mp4,.mov,.webm,.m4v"
                    className="hidden"
                    onChange={(e) => void handleGalleryFileChange(e)}
                  />
                  <button
                    type="button"
                    disabled={importingVideo}
                    onClick={() => galleryInputRef.current?.click()}
                    className="h-8 px-3 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-wait transition-colors duration-100 whitespace-nowrap"
                  >
                    {importingVideo ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Upload size={12} />
                    )}
                    <span>
                      {importingVideo
                        ? importStatus || 'Importing video...'
                        : 'Choose Video'}
                    </span>
                  </button>
                </>
              )}
            </div>

            {galleryError && (
              <div className="px-3 py-2 border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400 text-xs rounded-[2px]">
                {galleryError}
              </div>
            )}

            {localVideoFiles.length > 0 ? (
              <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3.5">
                {localVideoFiles.map((vf) => {
                  const presetId = `video:${vf.id}` as WallpaperPreset;
                  const active = currentWallpaper === presetId;
                  return (
                    <div
                      key={vf.id}
                      className={`p-3 border rounded-[2px] flex items-start gap-2.5 text-left gpu-120 transition-colors duration-100 relative ${
                        active
                          ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                          : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 bg-zinc-50 dark:bg-zinc-900'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onChangeWallpaper(presetId);
                          flash(`Applied live video wallpaper "${vf.name}"`);
                        }}
                        className="flex items-start gap-3 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="w-24 h-14 border border-zinc-300 dark:border-zinc-700 rounded-[2px] overflow-hidden shrink-0 relative bg-zinc-950 flex items-center justify-center">
                          {vf.videoUrl ? (
                            <VideoThumbPreview
                              src={vf.videoUrl}
                              alt={vf.name}
                            />
                          ) : (
                            <Video size={20} className="text-amber-400" />
                          )}
                          {active && (
                            <div className="absolute inset-0 z-10 bg-amber-500/25 flex items-center justify-center">
                              <Check size={16} strokeWidth={3} className="text-white drop-shadow" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="text-xs font-semibold truncate">{vf.name}</div>
                            {active && (
                              <span className="text-[11px] font-medium text-amber-500 shrink-0">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 leading-snug">
                            {vf.sizeBytes > 0 ? `Video · ${formatBytes(vf.sizeBytes)}` : 'Saved in OS Files'}
                          </div>
                        </div>
                      </button>

                      {onDeleteLocalVideo && (
                        <button
                          type="button"
                          title={`Remove ${vf.name}`}
                          aria-label={`Remove ${vf.name}`}
                          onClick={() => {
                            onDeleteLocalVideo(vf.id);
                            flash(`Removed "${vf.name}"`);
                          }}
                          className="w-7 h-7 flex items-center justify-center text-zinc-400 hover:text-red-500 hover:bg-red-500/10 rounded-[2px] transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/50 rounded-[2px] text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Select an MP4, MOV, or WebM video from your device gallery to set it as a looping live wallpaper.
              </div>
            )}
          </section>

          {/* Built-In Wallpapers Section */}
          <section className="space-y-3">
            <div className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              Wallpaper Collection
            </div>
            <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3.5">
              {THEME_PRESETS.map((preset) => {
                const active = currentWallpaper === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onChangeWallpaper(preset.id);
                      flash(`Applied "${preset.name}" wallpaper`);
                    }}
                    className={`p-3 border rounded-[2px] flex items-start gap-3 text-left gpu-120 transition-colors duration-100 cursor-pointer ${
                      active
                        ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/30'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 bg-zinc-50 dark:bg-zinc-900'
                    }`}
                  >
                    <div className="w-24 h-14 border border-zinc-300 dark:border-zinc-700 rounded-[2px] overflow-hidden shrink-0 relative bg-zinc-950">
                      {preset.imageUrl ? (
                        <img
                          src={preset.imageUrl}
                          alt={preset.name}
                          referrerPolicy="no-referrer"
                          className={`w-full h-full object-cover ${preset.isLive ? 'anim-120-f1-live' : ''}`}
                        />
                      ) : (
                        <div className={`w-full h-full ${preset.previewClass}`} />
                      )}
                      {active && (
                        <div className="absolute inset-0 bg-amber-500/25 flex items-center justify-center">
                          <Check size={16} strokeWidth={3} className="text-white drop-shadow" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="text-xs font-semibold truncate">{preset.name}</div>
                        {active && (
                          <span className="text-[11px] font-medium text-amber-500 shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 leading-snug">
                        {preset.description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Display Mode & Brightness */}
          <section className="space-y-3 pt-1">
            <div className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              Display Mode &amp; Brightness
            </div>
            <div className="grid grid-cols-1 @sm:grid-cols-2 gap-3.5">
              <button
                type="button"
                onClick={() => {
                  onToggleTheme(true);
                  flash('Enabled Dark Mode');
                }}
                className={`p-3.5 border rounded-[2px] flex items-center justify-between text-left cursor-pointer transition-colors duration-100 ${
                  isDark
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 bg-zinc-950 text-amber-400 border border-zinc-800 rounded-[2px] flex items-center justify-center shrink-0">
                    <Sparkles size={14} />
                  </div>
                  <div>
                    <div className="text-xs font-semibold">Dark Studio Mode</div>
                    <div className="text-[11px] text-zinc-500">Optimized for low-glare depth</div>
                  </div>
                </div>
                {isDark && <Check size={14} className="text-amber-500 shrink-0" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleTheme(false);
                  flash('Enabled Light Mode');
                }}
                className={`p-3.5 border rounded-[2px] flex items-center justify-between text-left cursor-pointer transition-colors duration-100 ${
                  !isDark
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 bg-zinc-100 text-zinc-900 border border-zinc-300 rounded-[2px] flex items-center justify-center shrink-0">
                    <Monitor size={14} />
                  </div>
                  <div>
                    <div className="text-xs font-semibold">Light Daylight Mode</div>
                    <div className="text-[11px] text-zinc-500">Crisp neutral studio paper</div>
                  </div>
                </div>
                {!isDark && <Check size={14} className="text-amber-500 shrink-0" />}
              </button>
            </div>

            <div className="p-4 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">Display Brightness Calibration</span>
                <span className="font-mono tabular-nums text-zinc-500">{brightness}%</span>
              </div>
              <input
                type="range"
                min={55}
                max={100}
                value={brightness}
                onChange={(e) => onChangeBrightness(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
