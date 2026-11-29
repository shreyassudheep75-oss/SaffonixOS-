import React, { memo, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  PanelRight,
  X,
} from 'lucide-react';
import { SnapZone, WindowInstance } from '../../types/os';
import { APP_REGISTRY } from '../../data/apps';
import { AppGlyph } from './AppGlyph';

interface WindowFrameProps {
  win: WindowInstance;
  isFocused: boolean;
  workspaceRect: { width: number; height: number };
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  onMinimize: (id: string) => void;
  onToggleMaximize: (id: string) => void;
  onSnap: (id: string, zone: SnapZone) => void;
  onMove: (id: string, x: number, y: number) => void;
  onResize: (id: string, x: number, y: number, width: number, height: number) => void;
  onSnapPreview: (zone: SnapZone) => void;
  children: React.ReactNode;
}

const SNAP_THRESHOLD = 26;

export const WindowFrame = memo(function WindowFrame({
  win,
  isFocused,
  workspaceRect,
  onFocus,
  onClose,
  onMinimize,
  onToggleMaximize,
  onSnap,
  onMove,
  onResize,
  onSnapPreview,
  children,
}: WindowFrameProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [entering, setEntering] = useState(true);
  const [interacting, setInteracting] = useState(false);
  const appDef = APP_REGISTRY[win.appId];

  const handleTitlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.button !== 0) return;

    e.preventDefault();
    setInteracting(true);
    onFocus(win.id);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let startX = win.x;
    let startY = win.y;
    let currentX = win.x;
    let currentY = win.y;
    let currentWidth = win.width;
    let wasSnappedOrMaximized = win.maximized || win.snapZone !== null;
    let hasMoved = false;
    let activeSnap: SnapZone = null;
    let lastPreviewSnap: SnapZone = null;
    let rafId = 0;

    const applyDomPosition = () => {
      rafId = 0;
      const el = frameRef.current;
      if (el) {
        el.style.transform = `translate3d(${currentX}px, ${currentY}px, 0)`;
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startClientX;
      const dy = moveEvent.clientY - startClientY;
      const parentRect = frameRef.current?.parentElement?.getBoundingClientRect();

      if (wasSnappedOrMaximized && Math.hypot(dx, dy) > 6) {
        const restoredW = Math.min(
          win.restoreBounds?.width ?? appDef.defaultWidth,
          Math.max(280, workspaceRect.width - 16)
        );
        const restoredH = Math.min(
          win.restoreBounds?.height ?? appDef.defaultHeight,
          Math.max(260, workspaceRect.height - 16)
        );
        const ratio = Math.min(0.8, Math.max(0.2, (startClientX - win.x) / Math.max(win.width, 1)));
        const localX = moveEvent.clientX - (parentRect?.left ?? 0);
        const localY = moveEvent.clientY - (parentRect?.top ?? 0);
        startX = localX - restoredW * ratio - dx;
        startY = Math.max(0, localY - 18) - dy;
        currentWidth = restoredW;
        currentX = startX + dx;
        currentY = Math.max(0, startY + dy);
        onResize(win.id, currentX, currentY, restoredW, restoredH);
        wasSnappedOrMaximized = false;
        hasMoved = true;
      }

      if (!wasSnappedOrMaximized) {
        hasMoved = hasMoved || Math.hypot(dx, dy) > 2;
        currentX = Math.max(
          -currentWidth + 100,
          Math.min(workspaceRect.width - 100, startX + dx)
        );
        currentY = Math.max(
          0,
          Math.min(workspaceRect.height - 44, startY + dy)
        );
        if (!rafId) {
          rafId = window.requestAnimationFrame(applyDomPosition);
        }
      }

      const relX = moveEvent.clientX - (parentRect?.left ?? 0);
      const relY = moveEvent.clientY - (parentRect?.top ?? 0);
      if (workspaceRect.width >= 600 && relX <= SNAP_THRESHOLD) {
        activeSnap = 'left';
      } else if (workspaceRect.width >= 600 && relX >= workspaceRect.width - SNAP_THRESHOLD) {
        activeSnap = 'right';
      } else if (relY <= 12) {
        activeSnap = 'maximize';
      } else {
        activeSnap = null;
      }
      if (activeSnap !== lastPreviewSnap) {
        lastPreviewSnap = activeSnap;
        onSnapPreview(activeSnap);
      }
    };

    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      setInteracting(false);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        applyDomPosition();
      }
      if (activeSnap) {
        onSnap(win.id, activeSnap);
      } else if (hasMoved && !wasSnappedOrMaximized) {
        onMove(win.id, currentX, currentY);
      }
      onSnapPreview(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  type ResizeDir = 'e' | 's' | 'w' | 'se' | 'sw';

  const startResize = (dir: ResizeDir) => (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setInteracting(true);
    onFocus(win.id);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = win.x;
    const startY = win.y;
    const startW = win.width;
    const startH = win.height;
    const effectiveMinW = Math.min(appDef.minWidth, Math.max(180, workspaceRect.width - 12));
    const effectiveMinH = Math.min(appDef.minHeight, Math.max(160, workspaceRect.height - 12));

    let nextX = startX;
    let nextY = startY;
    let nextW = startW;
    let nextH = startH;
    let rafId = 0;

    const applyDomBounds = () => {
      rafId = 0;
      const el = frameRef.current;
      if (el) {
        el.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
        el.style.width = `${nextW}px`;
        el.style.height = `${nextH}px`;
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startClientX;
      const dy = moveEvent.clientY - startClientY;

      nextX = startX;
      nextY = startY;
      nextW = startW;
      nextH = startH;

      if (dir.includes('e')) {
        nextW = Math.max(effectiveMinW, Math.min(workspaceRect.width - startX, startW + dx));
      }
      if (dir.includes('s')) {
        nextH = Math.max(effectiveMinH, Math.min(workspaceRect.height - startY, startH + dy));
      }
      if (dir.includes('w')) {
        const proposedW = startW - dx;
        if (proposedW >= effectiveMinW) {
          const clampedX = Math.max(0, startX + dx);
          nextW = startW + (startX - clampedX);
          nextX = clampedX;
        }
      }

      if (!rafId) {
        rafId = window.requestAnimationFrame(applyDomBounds);
      }
    };

    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      setInteracting(false);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        applyDomBounds();
      }
      onResize(win.id, nextX, nextY, nextW, nextH);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  };

  if (win.minimized) {
    return null;
  }

  return (
    <div
      ref={frameRef}
      onPointerDown={() => onFocus(win.id)}
      onAnimationEnd={() => setEntering(false)}
      style={
        {
          '--win-x': `${win.x}px`,
          '--win-y': `${win.y}px`,
          transform: `translate3d(${win.x}px, ${win.y}px, 0)`,
          width: `${win.width}px`,
          height: `${win.height}px`,
          zIndex: win.zIndex,
        } as React.CSSProperties
      }
      className={`gpu-120 ${entering ? 'anim-120-window' : ''} ${
        interacting ? '' : 'gpu-win-transition'
      } absolute top-0 left-0 flex flex-col rounded-[2px] overflow-hidden ${
        isFocused
          ? 'border border-zinc-400 dark:border-zinc-500 shadow-[0_18px_50px_rgba(0,0,0,0.45)]'
          : 'border border-zinc-300 dark:border-zinc-700/90 shadow-[0_8px_24px_rgba(0,0,0,0.22)] opacity-[0.98]'
      } bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100`}
    >
      {/* Boxy Window Title Bar */}
      <div
        onPointerDown={handleTitlePointerDown}
        onDoubleClick={() => onToggleMaximize(win.id)}
        className={`@container h-10 px-2 @[360px]:px-3 flex items-center justify-between gap-1.5 @[360px]:gap-2 border-b select-none touch-none cursor-grab active:cursor-grabbing shrink-0 ${
          isFocused
            ? 'bg-zinc-100 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-800'
            : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800/80'
        }`}
      >
        <div className="flex items-center gap-1.5 @[360px]:gap-2.5 min-w-0">
          <AppGlyph appId={win.appId} size="sm" />
          <span className="text-xs font-semibold tracking-tight truncate">
            {win.title}
          </span>
          {win.snapZone && (
            <span className="hidden @[360px]:inline text-[11px] text-zinc-500 dark:text-zinc-400 font-mono whitespace-nowrap">
              · {win.snapZone === 'left' ? 'Left Half' : win.snapZone === 'right' ? 'Right Half' : 'Full'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 @[360px]:gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onSnap(win.id, 'left')}
            title="Snap Left Half"
            aria-label="Snap Left Half"
            className={`hidden @[360px]:flex w-7 h-7 items-center justify-center rounded-[2px] border transition-colors duration-100 ${
              win.snapZone === 'left'
                ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800'
            }`}
          >
            <PanelLeft size={13} />
          </button>
          <button
            type="button"
            onClick={() => onSnap(win.id, 'right')}
            title="Snap Right Half"
            aria-label="Snap Right Half"
            className={`hidden @[360px]:flex w-7 h-7 items-center justify-center rounded-[2px] border transition-colors duration-100 ${
              win.snapZone === 'right'
                ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800'
            }`}
          >
            <PanelRight size={13} />
          </button>
          <div className="hidden @[360px]:block w-px h-4 bg-zinc-300 dark:bg-zinc-700 mx-0.5" />
          <button
            type="button"
            onClick={() => onMinimize(win.id)}
            title="Minimize"
            aria-label="Minimize window"
            className="w-7 h-7 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors duration-100"
          >
            <Minus size={13} />
          </button>
          <button
            type="button"
            onClick={() => onToggleMaximize(win.id)}
            title={win.maximized ? 'Restore' : 'Maximize'}
            aria-label={win.maximized ? 'Restore window' : 'Maximize window'}
            className="w-7 h-7 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors duration-100"
          >
            {win.maximized ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            type="button"
            onClick={() => onClose(win.id)}
            title="Close"
            aria-label="Close window"
            className="w-7 h-7 flex items-center justify-center rounded-[2px] text-zinc-500 hover:bg-red-600 hover:text-white transition-colors duration-100"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* App Content Viewport */}
      <div className="saffonixos-app-viewport @container flex flex-col flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden relative bg-white dark:bg-zinc-900">
        {children}
      </div>

      {/* Resize Handles (Always available so user can resize from full-space or floating mode) */}
      <div
        onPointerDown={startResize('e')}
        className="absolute top-10 right-0 bottom-3 w-2.5 cursor-ew-resize touch-none z-20 hover:bg-amber-500/40"
      />
      <div
        onPointerDown={startResize('w')}
        className="absolute top-10 left-0 bottom-3 w-2.5 cursor-ew-resize touch-none z-20 hover:bg-amber-500/40"
      />
      <div
        onPointerDown={startResize('s')}
        className="absolute left-3 right-3 bottom-0 h-2.5 cursor-ns-resize touch-none z-20 hover:bg-amber-500/40"
      />
      <div
        onPointerDown={startResize('se')}
        className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize touch-none z-30 flex items-end justify-end p-0.5 hover:bg-amber-500/30"
      >
        <span className="w-2 h-2 border-r-2 border-b-2 border-zinc-400 dark:border-zinc-500" />
      </div>
      <div
        onPointerDown={startResize('sw')}
        className="absolute left-0 bottom-0 w-4 h-4 cursor-nesw-resize touch-none z-30 hover:bg-amber-500/30"
      />
    </div>
  );
});
