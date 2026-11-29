import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Grid,
  LayoutGrid,
  Minus,
  Palette,
  PanelRightOpen,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import { APP_REGISTRY } from '../../data/apps';
import { AppId, HomeAppShortcut } from '../../types/os';
import { AppGlyph } from './AppGlyph';

interface HomescreenGridProps {
  shortcuts: HomeAppShortcut[];
  workspaceRect: { width: number; height: number };
  snapToGrid: boolean;
  editMode: boolean;
  onChangeEditMode: (editing: boolean) => void;
  onMoveShortcut: (id: string, x: number, y: number) => void;
  onRemoveShortcut: (id: string) => void;
  onOpenApp: (appId: AppId) => void;
  onAlignGrid: () => void;
  onAddAllApps: () => void;
  onResetShortcuts: () => void;
  onOpenAppLibrary: () => void;
  onOpenDisplaySettings: () => void;
}

const ICON_W = 76;
const ICON_H = 82;
const GRID_STEP = 24;

export function HomescreenGrid({
  shortcuts,
  workspaceRect,
  snapToGrid,
  editMode,
  onChangeEditMode,
  onMoveShortcut,
  onRemoveShortcut,
  onOpenApp,
  onAlignGrid,
  onAddAllApps,
  onResetShortcuts,
  onOpenAppLibrary,
  onOpenDisplaySettings,
}: HomescreenGridProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const iconRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const longPressTimerRef = useRef<number | null>(null);
  const desktopHoldTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener('pointerdown', closeMenu);
    return () => window.removeEventListener('pointerdown', closeMenu);
  }, []);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
      if (desktopHoldTimerRef.current) window.clearTimeout(desktopHoldTimerRef.current);
    };
  }, []);

  const clampPos = (rawX: number, rawY: number) => {
    const pad = 10;
    const maxX = Math.max(pad, workspaceRect.width - ICON_W - pad);
    const maxY = Math.max(pad, workspaceRect.height - ICON_H - pad);
    let x = Math.max(pad, Math.min(maxX, rawX));
    let y = Math.max(pad, Math.min(maxY, rawY));
    if (snapToGrid) {
      x = Math.max(pad, Math.min(maxX, Math.round(x / GRID_STEP) * GRID_STEP));
      y = Math.max(pad, Math.min(maxY, Math.round(y / GRID_STEP) * GRID_STEP));
    }
    return { x, y };
  };

  const handleIconPointerDown = (
    shortcut: HomeAppShortcut,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if ((e.target as HTMLElement).closest('button[data-remove-icon="true"]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const clampedInitial = clampPos(shortcut.x, shortcut.y);
    const originX = clampedInitial.x;
    const originY = clampedInitial.y;
    let moved = false;
    let currentX = originX;
    let currentY = originY;
    let rafId = 0;

    const applyTransform = () => {
      rafId = 0;
      const el = iconRefs.current[shortcut.id];
      if (el) {
        el.style.transform = `translate3d(${currentX}px, ${currentY}px, 0) scale(1.04)`;
      }
    };

    if (longPressTimerRef.current) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      if (!moved) {
        onChangeEditMode(true);
      }
    }, 520);

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) >= 6) {
        moved = true;
        if (longPressTimerRef.current) {
          window.clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
        }
        setDraggingId(shortcut.id);
      }
      if (moved) {
        const next = clampPos(originX + dx, originY + dy);
        currentX = next.x;
        currentY = next.y;
        if (!rafId) {
          rafId = window.requestAnimationFrame(applyTransform);
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      if (longPressTimerRef.current) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      if (moved) {
        const next = clampPos(originX + (ev.clientX - startX), originY + (ev.clientY - startY));
        const el = iconRefs.current[shortcut.id];
        if (el) {
          el.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
        }
        onMoveShortcut(shortcut.id, next.x, next.y);
        setDraggingId(null);
      } else {
        setDraggingId(null);
        if (!editMode) {
          onOpenApp(shortcut.appId);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleBackgroundContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    e.preventDefault();
    const menuW = 196;
    const menuH = 196;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(8, Math.min(rect.width - menuW - 8, e.clientX - rect.left));
    const relY = Math.max(8, Math.min(rect.height - menuH - 8, e.clientY - rect.top));
    setContextMenu({ x: relX, y: relY });
  };

  const handleBackgroundPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (contextMenu) setContextMenu(null);
    if (desktopHoldTimerRef.current) window.clearTimeout(desktopHoldTimerRef.current);
    const clientX = e.clientX;
    const clientY = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    desktopHoldTimerRef.current = window.setTimeout(() => {
      const menuW = 196;
      const menuH = 196;
      const relX = Math.max(8, Math.min(rect.width - menuW - 8, clientX - rect.left));
      const relY = Math.max(8, Math.min(rect.height - menuH - 8, clientY - rect.top));
      setContextMenu({ x: relX, y: relY });
    }, 600);
  };

  const cancelBackgroundHold = () => {
    if (desktopHoldTimerRef.current) {
      window.clearTimeout(desktopHoldTimerRef.current);
      desktopHoldTimerRef.current = null;
    }
  };

  return (
    <div
      onContextMenu={handleBackgroundContextMenu}
      onPointerDown={handleBackgroundPointerDown}
      onPointerUp={cancelBackgroundHold}
      onPointerMove={cancelBackgroundHold}
      onPointerCancel={cancelBackgroundHold}
      className="absolute inset-0 z-[5] select-none"
    >
      {/* Floating Customize Toolbar when Edit Mode is Active */}
      {editMode && (
        <div className="anim-120-pop absolute top-3 left-1/2 -translate-x-1/2 z-[15] px-2 py-1.5 bg-white/95 dark:bg-zinc-950/95 border border-amber-500/80 rounded-[2px] shadow-xl backdrop-blur-md flex items-center gap-1.5 max-w-[calc(100%-24px)] overflow-x-auto">
          <span className="text-[11px] font-semibold px-1.5 whitespace-nowrap">
            Drag icons anywhere
          </span>
          <button
            type="button"
            onClick={onAlignGrid}
            className="h-6 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors duration-100"
          >
            <Grid size={11} />
            Align
          </button>
          <button
            type="button"
            onClick={onAddAllApps}
            className="h-6 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors duration-100"
          >
            <LayoutGrid size={11} />
            All Apps
          </button>
          <button
            type="button"
            onClick={onResetShortcuts}
            className="h-6 px-2 text-[11px] font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors duration-100"
          >
            <RotateCcw size={11} />
            Reset
          </button>
          <button
            type="button"
            onClick={() => onChangeEditMode(false)}
            className="h-6 px-2.5 text-[11px] font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors duration-100"
          >
            <Check size={11} />
            Done
          </button>
        </div>
      )}

      {/* Customizable App Icons (GPU 120fps translate3d positioning) */}
      {shortcuts.map((shortcut) => {
        const def = APP_REGISTRY[shortcut.appId];
        if (!def) return null;
        const isDragging = draggingId === shortcut.id;
        const pos = clampPos(shortcut.x, shortcut.y);

        return (
          <div
            key={shortcut.id}
            ref={(el) => {
              iconRefs.current[shortcut.id] = el;
            }}
            role="button"
            tabIndex={0}
            aria-label={`Open ${def.name}`}
            title={editMode ? `Drag ${def.name} anywhere` : `Open ${def.name} (drag to move)`}
            onPointerDown={(e) => handleIconPointerDown(shortcut, e)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenApp(shortcut.appId);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onChangeEditMode(true);
            }}
            style={{
              transform: isDragging
                ? undefined
                : `translate3d(${pos.x}px, ${pos.y}px, 0)`,
              width: `${ICON_W}px`,
              height: `${ICON_H}px`,
            }}
            className={`gpu-120 group absolute top-0 left-0 flex flex-col items-center justify-center gap-1.5 p-1 touch-none cursor-grab active:cursor-grabbing ${
              isDragging
                ? 'z-[14] opacity-95'
                : 'transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-[1.06] active:scale-95'
            }`}
          >
            {editMode && (
              <button
                type="button"
                data-remove-icon="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveShortcut(shortcut.id);
                }}
                title={`Remove ${def.shortName} from homescreen`}
                aria-label={`Remove ${def.shortName} from homescreen`}
                className="absolute -top-1 -right-1 w-4 h-4 bg-red-600 hover:bg-red-500 text-white rounded-[2px] flex items-center justify-center shadow cursor-pointer"
              >
                <Minus size={10} />
              </button>
            )}

            <div className="pointer-events-none drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)] transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:-translate-y-0.5">
              <AppGlyph appId={shortcut.appId} size="lg" />
            </div>
            <span className="max-w-full px-0.5 text-[11px] font-semibold leading-tight text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.92),0_0_8px_rgba(0,0,0,0.65)] truncate pointer-events-none">
              {def.shortName}
            </span>
          </div>
        );
      })}

      {/* Right-Click / Long-Press Homescreen Context Menu */}
      {contextMenu && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="anim-120-pop absolute z-[30] w-48 bg-white/95 dark:bg-zinc-950/95 border border-zinc-300 dark:border-zinc-700 rounded-[2px] shadow-2xl backdrop-blur-md py-1 text-xs"
        >
          <button
            type="button"
            onClick={() => {
              onChangeEditMode(!editMode);
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-amber-500/15 flex items-center gap-2 cursor-pointer"
          >
            <Sliders size={12} className="text-amber-500" />
            {editMode ? 'Done Customizing' : 'Customize Homescreen'}
          </button>
          <button
            type="button"
            onClick={() => {
              onOpenAppLibrary();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-amber-500/15 flex items-center gap-2 cursor-pointer"
          >
            <PanelRightOpen size={12} className="text-amber-500" />
            Open App Library
          </button>
          <button
            type="button"
            onClick={() => {
              onAlignGrid();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-amber-500/15 flex items-center gap-2 cursor-pointer"
          >
            <Grid size={12} />
            Align Icons to Grid
          </button>
          <button
            type="button"
            onClick={() => {
              onAddAllApps();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-amber-500/15 flex items-center gap-2 cursor-pointer"
          >
            <LayoutGrid size={12} />
            Place All Apps
          </button>
          <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
          <button
            type="button"
            onClick={() => {
              onOpenDisplaySettings();
              setContextMenu(null);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-amber-500/15 flex items-center gap-2 cursor-pointer"
          >
            <Palette size={12} />
            Wallpaper &amp; Display
          </button>
        </div>
      )}
    </div>
  );
}
