import {
  BookOpen,
  Bot,
  Calculator,
  Calendar,
  Camera,
  Code2,
  Compass,
  Folder,
  Gamepad2,
  Globe,
  Grid2X2,
  Layers,
  MessageSquareCode,
  Palette,
  Play,
  Settings,
  Shield,
  Sparkles,
} from 'lucide-react';
import { AppId } from '../../types/os';

interface AppGlyphProps {
  appId: AppId;
  size?: 'sm' | 'md' | 'lg';
}

export function AppGlyph({ appId, size = 'md' }: AppGlyphProps) {
  const containerSize =
    size === 'sm'
      ? 'w-5 h-5'
      : size === 'lg'
        ? 'w-12 h-12'
        : 'w-9 h-9';

  const iconSize = size === 'sm' ? 12 : size === 'lg' ? 22 : 18;

  switch (appId) {
    case 'browser':
      return (
        <div
          className={`${containerSize} relative flex items-center justify-center bg-zinc-900 dark:bg-zinc-950 text-amber-400 border border-amber-500/60 rounded-[2px] shrink-0`}
        >
          <Globe size={iconSize} strokeWidth={1.8} />
          {size !== 'sm' && (
            <Shield
              size={Math.round(iconSize * 0.55)}
              className="absolute -bottom-1 -right-1 bg-amber-500 text-zinc-950 p-0.5 rounded-[1px]"
              strokeWidth={2.4}
            />
          )}
        </div>
      );
    case 'files':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-emerald-600 text-white border border-emerald-400/50 rounded-[2px] shrink-0`}
        >
          <Folder size={iconSize} strokeWidth={1.8} />
        </div>
      );
    case 'camera':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-zinc-900 dark:bg-zinc-950 text-amber-400 border border-amber-500/70 rounded-[2px] shrink-0`}
        >
          <Camera size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'youtube':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-red-600 text-white border border-red-400/50 rounded-[2px] shrink-0`}
        >
          <Play size={iconSize} fill="currentColor" strokeWidth={1.5} />
        </div>
      );
    case 'games':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-emerald-500 text-zinc-950 border border-emerald-300/60 rounded-[2px] shrink-0`}
        >
          <Gamepad2 size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'calculator':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-amber-500 text-zinc-950 border border-amber-300/60 rounded-[2px] shrink-0`}
        >
          <Calculator size={iconSize} strokeWidth={2} />
        </div>
      );
    case 'calendar':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-blue-600 text-white border border-blue-400/60 rounded-[2px] shrink-0`}
        >
          <Calendar size={iconSize} strokeWidth={1.8} />
        </div>
      );
    case 'workspace':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-blue-600 text-white border border-blue-400/60 rounded-[2px] shrink-0`}
        >
          <Grid2X2 size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'studio':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-gradient-to-br from-amber-500 to-orange-600 text-zinc-950 border border-amber-300/70 rounded-[2px] shrink-0`}
        >
          <Layers size={iconSize} strokeWidth={2} />
        </div>
      );
    case 'python':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-amber-500 text-zinc-950 border border-amber-300/70 rounded-[2px] shrink-0`}
        >
          <Code2 size={iconSize} strokeWidth={2} />
        </div>
      );
    case 'claude':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-[#D97757] text-white border border-orange-300/60 rounded-[2px] shrink-0`}
        >
          <Sparkles size={iconSize} strokeWidth={2} />
        </div>
      );
    case 'chatgpt':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-[#10A37F] text-white border border-emerald-300/60 rounded-[2px] shrink-0`}
        >
          <MessageSquareCode size={iconSize} strokeWidth={2} />
        </div>
      );
    case 'books':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-gradient-to-br from-amber-600 to-amber-800 text-amber-50 border border-amber-400/60 rounded-[2px] shrink-0`}
        >
          <BookOpen size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'carbonate':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-zinc-900 dark:bg-zinc-950 text-amber-400 border border-amber-500/80 rounded-[2px] shrink-0`}
        >
          <Bot size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'compass':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-zinc-900 dark:bg-zinc-950 text-amber-400 border border-amber-500/70 rounded-[2px] shrink-0`}
        >
          <Compass size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'themes':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-amber-500 text-zinc-950 border border-amber-300/60 rounded-[2px] shrink-0`}
        >
          <Palette size={iconSize} strokeWidth={1.9} />
        </div>
      );
    case 'settings':
      return (
        <div
          className={`${containerSize} flex items-center justify-center bg-zinc-800 dark:bg-zinc-950 text-amber-400 border border-zinc-600 dark:border-zinc-700 rounded-[2px] shrink-0`}
        >
          <Settings size={iconSize} strokeWidth={1.8} />
        </div>
      );
  }
}
