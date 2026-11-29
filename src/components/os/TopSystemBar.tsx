import React, { useEffect, useState } from 'react';
import {
  Columns2,
  Layers,
  LayoutGrid,
  Lock,
  Minimize,
  Moon,
  Plus,
  Power,
  Settings,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import { APP_REGISTRY } from '../../data/apps';
import { AppId, WindowInstance } from '../../types/os';
import { AppGlyph } from './AppGlyph';

interface TopSystemBarProps {
  dockOrder: AppId[];
  focusedWindowId: string | null;
  windows: WindowInstance[];
  isDark: boolean;
  onToggleTheme: () => void;
  onActivateApp: (appId: AppId) => void;
  onOpenNewWindow: (appId: AppId) => void;
  onReorderDock: (nextOrder: AppId[]) => void;
  onDropAppToDesktop: (appId: AppId, clientX: number, clientY: number) => void;
  onTileSplit: () => void;
  onTileGrid: () => void;
  onCascade: () => void;
  onMinimizeAll: () => void;
  brightness: number;
  onChangeBrightness: (val: number) => void;
  onFocusWindow: (id: string) => void;
  onOpenSettings: () => void;
  onRestartBoot: () => void;
  passwordEnabled: boolean;
  onLockScreen: () => void;
}

export function TopSystemBar({
  dockOrder,
  focusedWindowId,
  windows,
  isDark,
  onToggleTheme,
  onActivateApp,
  onOpenNewWindow,
  onReorderDock,
  onDropAppToDesktop,
  onTileSplit,
  onTileGrid,
  onCascade,
  onMinimizeAll,
  brightness,
  onChangeBrightness,
  onFocusWindow,
  onOpenSettings,
  onRestartBoot,
  passwordEnabled,
  onLockScreen,
}: TopSystemBarProps) {
  const [now, setNow] = useState(() => new Date());
  const [controlOpen, setControlOpen] = useState(false);
  const [draggedApp, setDraggedApp] = useState<AppId | null>(null);
  const [dragOverApp, setDragOverApp] = useState<AppId | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const formattedDate = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const formattedTime = now.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });

  const openCount = windows.filter((w) => !w.minimized).length;

  const handleDragStart = (appId: AppId) => (e: React.DragEvent<HTMLDivElement>) => {
    setDraggedApp(appId);
    e.dataTransfer.setData('application/x-saffonixos-app', appId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOverItem = (targetApp: AppId) => (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (draggedApp && draggedApp !== targetApp) {
      setDragOverApp(targetApp);
    }
  };

  const handleDropOnItem = (targetApp: AppId) => (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (draggedApp && draggedApp !== targetApp) {
      const next = [...dockOrder];
      const fromIdx = next.indexOf(draggedApp);
      const toIdx = next.indexOf(targetApp);
      if (fromIdx !== -1 && toIdx !== -1) {
        next.splice(fromIdx, 1);
        next.splice(toIdx, 0, draggedApp);
        onReorderDock(next);
      }
    }
    setDraggedApp(null);
    setDragOverApp(null);
  };

  const handleDragEnd = (appId: AppId) => (e: React.DragEvent<HTMLDivElement>) => {
    if (e.clientY > 8 && e.clientY < window.innerHeight - 56 && e.clientX > 0) {
      onDropAppToDesktop(appId, e.clientX, e.clientY);
    }
    setDraggedApp(null);
    setDragOverApp(null);
  };

  return (
    <footer className="min-h-11 pb-[env(safe-area-inset-bottom)] px-2 sm:px-3 flex items-center justify-between gap-2 bg-zinc-100/95 dark:bg-zinc-950/95 text-zinc-900 dark:text-zinc-100 border-t border-zinc-300 dark:border-zinc-800 z-50 relative shrink-0 backdrop-blur-md text-xs">
      {/* Left Zone: Brand Mark */}
      <div className="hidden md:flex items-center gap-2 shrink-0 pr-2 border-r border-zinc-300 dark:border-zinc-800">
        <span className="text-xs font-bold tracking-tight whitespace-nowrap">
          Saffonixos
        </span>
      </div>

      {/* Center Zone: Unified Horizontal App Slider */}
      <nav
        aria-label="Application Dock"
        className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto py-1"
      >
        {dockOrder.map((appId) => {
          const def = APP_REGISTRY[appId];
          if (!def) return null;
          const appWindows = windows.filter((w) => w.appId === appId);
          const hasOpen = appWindows.length > 0;
          const isFocused = appWindows.some((w) => w.id === focusedWindowId && !w.minimized);
          const isDropTarget = dragOverApp === appId;

          return (
            <div
              key={appId}
              draggable
              onDragStart={handleDragStart(appId)}
              onDragOver={handleDragOverItem(appId)}
              onDrop={handleDropOnItem(appId)}
              onDragEnd={handleDragEnd(appId)}
              className={`gpu-interactive group relative flex items-center rounded-[2px] border shrink-0 transition-colors duration-100 ${
                isDropTarget
                  ? 'border-amber-500 bg-amber-500/20'
                  : isFocused
                    ? 'border-zinc-400/90 dark:border-zinc-600 bg-white dark:bg-zinc-800/90'
                    : hasOpen
                      ? 'border-zinc-300/90 dark:border-zinc-700/90 bg-white/70 dark:bg-zinc-900/70'
                      : 'border-transparent hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-200/70 dark:hover:bg-zinc-800/70'
              }`}
            >
              <button
                type="button"
                onClick={() => onActivateApp(appId)}
                title={`${def.name} (Drag to canvas or reorder)`}
                className="h-8 px-1.5 sm:px-2 flex items-center gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-zinc-500 cursor-pointer whitespace-nowrap"
              >
                <AppGlyph appId={appId} size="sm" />
                <span className="hidden sm:inline text-[11px] font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                  {def.shortName}
                </span>
              </button>

              {hasOpen && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenNewWindow(appId);
                  }}
                  title={`Open another ${def.name} window`}
                  aria-label={`Open another ${def.name} window`}
                  className="hidden lg:flex h-8 w-5 items-center justify-center text-zinc-500 hover:text-amber-500 transition-colors cursor-pointer shrink-0"
                >
                  <Plus size={11} />
                </button>
              )}

              {hasOpen && (
                <span
                  aria-hidden="true"
                  className={`absolute bottom-0 left-1.5 right-1.5 h-0.5 ${
                    isFocused ? 'bg-zinc-900 dark:bg-zinc-100' : 'bg-zinc-400 dark:bg-zinc-500'
                  }`}
                />
              )}
            </div>
          );
        })}
      </nav>

      {/* Right Zone: Live Date & Time + System Controls */}
      <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-zinc-300 dark:border-zinc-800">
        <div className="text-[11px] font-mono tabular-nums text-zinc-700 dark:text-zinc-300 whitespace-nowrap pr-0.5 sm:pr-1">
          <span className="hidden md:inline">{formattedDate} · </span>
          {formattedTime}
        </div>

        {openCount > 0 && (
          <button
            type="button"
            onClick={onMinimizeAll}
            title="Show Desktop"
            aria-label="Show Desktop"
            className="hidden sm:flex h-7 w-7 items-center justify-center border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] transition-colors shrink-0 cursor-pointer"
          >
            <Minimize size={12} />
          </button>
        )}

        {passwordEnabled && (
          <button
            type="button"
            onClick={onLockScreen}
            title="Lock Saffonixos"
            aria-label="Lock Saffonixos"
            className="h-7 w-7 flex items-center justify-center border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] transition-colors shrink-0 cursor-pointer"
          >
            <Lock size={12} className="text-amber-500" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setControlOpen((prev) => !prev)}
          aria-expanded={controlOpen}
          title="Workspace Control Center"
          className={`h-7 px-2 flex items-center gap-1 text-xs font-medium border rounded-[2px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            controlOpen
              ? 'bg-amber-500 text-zinc-950 border-amber-500'
              : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:border-amber-500'
          }`}
        >
          <SlidersHorizontal size={12} />
          <span className="font-mono tabular-nums">{openCount}</span>
        </button>
      </div>

      {/* Boxy Control Center Popover */}
      {controlOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setControlOpen(false)}
          />
          <div className="anim-120-pop absolute right-2 sm:right-3 bottom-12 w-[calc(100vw-24px)] max-w-72 max-h-[calc(100dvh-5rem)] overflow-y-auto bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 shadow-2xl rounded-[2px] p-4 z-50 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-200 dark:border-zinc-800">
              <span className="text-xs font-semibold">Workspace Control</span>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {windows.length} running
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-b border-zinc-200 dark:border-zinc-800">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Dark Mode</span>
              <button
                type="button"
                onClick={onToggleTheme}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                className="h-7 px-3 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center gap-1.5 cursor-pointer"
              >
                {isDark ? <Sun size={13} className="text-amber-400" /> : <Moon size={13} />}
                <span>{isDark ? 'Light' : 'Dark'}</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-600 dark:text-zinc-400">Display Brightness</span>
                <span className="font-mono tabular-nums">{brightness}%</span>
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

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onTileSplit();
                  setControlOpen(false);
                }}
                className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Columns2 size={13} />
                Split 50/50
              </button>
              <button
                type="button"
                onClick={() => {
                  onTileGrid();
                  setControlOpen(false);
                }}
                className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LayoutGrid size={13} />
                Tile All
              </button>
              <button
                type="button"
                onClick={() => {
                  onCascade();
                  setControlOpen(false);
                }}
                className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Layers size={13} />
                Cascade
              </button>
              <button
                type="button"
                onClick={() => {
                  onMinimizeAll();
                  setControlOpen(false);
                }}
                className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Minimize size={13} />
                Desktop
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenSettings();
                  setControlOpen(false);
                }}
                className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Settings size={13} />
                Settings
              </button>
              <button
                type="button"
                onClick={() => {
                  onRestartBoot();
                  setControlOpen(false);
                }}
                className="px-3 py-2 text-xs font-medium border border-zinc-300 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Power size={13} />
                Restart
              </button>
            </div>

            {passwordEnabled && (
              <button
                type="button"
                onClick={() => {
                  setControlOpen(false);
                  onLockScreen();
                }}
                className="w-full py-2 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock size={13} />
                Lock Screen
              </button>
            )}

            {windows.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  Open Windows
                </div>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {windows.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        onFocusWindow(w.id);
                        setControlOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 rounded-[2px] bg-zinc-50 dark:bg-zinc-900 cursor-pointer"
                    >
                      <span className="truncate font-medium">{w.title}</span>
                      <span className="text-[11px] font-mono text-zinc-500 ml-2 shrink-0">
                        {w.minimized ? 'Minimized' : w.snapZone ?? 'Window'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </footer>
  );
}
