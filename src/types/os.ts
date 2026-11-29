export type AppId =
  | 'browser'
  | 'files'
  | 'youtube'
  | 'camera'
  | 'calculator'
  | 'workspace'
  | 'studio'
  | 'games'
  | 'calendar'
  | 'python'
  | 'claude'
  | 'chatgpt'
  | 'books'
  | 'carbonate'
  | 'compass'
  | 'themes'
  | 'settings';

export type WallpaperPreset =
  | 'f1-racing'
  | `video:${string}`
  | `drive:${string}`;

export interface SystemSettings {
  wallpaper: WallpaperPreset;
  showBootOnLaunch: boolean;
  pauseAfterBoot: boolean;
  showAgentWidget: boolean;
  snapIconsToGrid: boolean;
}

export interface PasswordConfig {
  enabled: boolean;
  hash: string;
  salt: string;
  hint: string;
  requireOnBoot: boolean;
}

export type SnapZone = 'left' | 'right' | 'maximize' | null;

export interface AppDefinition {
  id: AppId;
  name: string;
  shortName: string;
  description: string;
  accentColor: string;
  defaultWidth: number;
  defaultHeight: number;
  minWidth: number;
  minHeight: number;
}

export interface WindowInstance {
  id: string;
  appId: AppId;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  minimized: boolean;
  maximized: boolean;
  snapZone: SnapZone;
  restoreBounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  initialPayload?: {
    url?: string;
    fileId?: string;
    searchQuery?: string;
  };
}

export type FileKind = 'folder' | 'text' | 'image' | 'video' | 'code';

export interface VirtualFileItem {
  id: string;
  name: string;
  parentId: string | null; // null = root
  kind: FileKind;
  sizeBytes: number;
  updatedAt: string;
  content?: string;
  imageUrl?: string;
  videoUrl?: string;
  mediaId?: string;
  mimeType?: string;
  galleryOnly?: boolean;
  trashed?: boolean;
  previousParentId?: string | null;
}

export interface HomeAppShortcut {
  id: string;
  appId: AppId;
  x: number;
  y: number;
}
