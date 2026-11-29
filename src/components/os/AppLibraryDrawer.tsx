import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Plus,
  Search,
  Sliders,
  X,
} from 'lucide-react';
import { APP_REGISTRY, DEFAULT_DOCK_ORDER } from '../../data/apps';
import { AppId, HomeAppShortcut } from '../../types/os';
import { AppGlyph } from './AppGlyph';

interface AppLibraryDrawerProps {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  shortcuts: HomeAppShortcut[];
  onOpenApp: (appId: AppId) => void;
  onOpenAllApps: () => void;
  onAddToHome: (appId: AppId) => void;
  onCustomizeHome: () => void;
}

export function AppLibraryDrawer({
  open,
  onOpenChange,
  shortcuts,
  onOpenApp,
  onOpenAllApps,
  onAddToHome,
  onCustomizeHome,
}: AppLibraryDrawerProps) {
  const [query, setQuery] = useState('');
  const [swiping, setSwiping] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DEFAULT_DOCK_ORDER.map((id) => APP_REGISTRY[id]).filter((app) => {
      if (!q) return true;
      return (
        app.name.toLowerCase().includes(q) ||
        app.shortName.toLowerCase().includes(q) ||
        app.description.toLowerCase().includes(q)
      );
    });
  }, [query]);

  const homeAppSet = useMemo(() => new Set(shortcuts.map((s) => s.appId)), [shortcuts]);

  // Right-edge 120fps swipe-to-open gesture (direct GPU translate3d in rAF)
  const handleEdgePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const startX = e.clientX;
    let moved = false;
    let currentDeltaLeft = 0;
    let rafId = 0;
    setSwiping(true);

    const applyEdgeDrag = () => {
      rafId = 0;
      const el = drawerRef.current;
      if (el) {
        const px = Math.min(320, Math.max(0, currentDeltaLeft));
        el.style.transform = `translate3d(calc(100% - ${px}px), 0, 0)`;
      }
    };

    const onMove = (ev: PointerEvent) => {
      const deltaLeft = startX - ev.clientX;
      if (deltaLeft > 6) {
        moved = true;
        currentDeltaLeft = deltaLeft;
        if (!rafId) {
          rafId = window.requestAnimationFrame(applyEdgeDrag);
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (rafId) window.cancelAnimationFrame(rafId);
      const deltaLeft = startX - ev.clientX;
      setSwiping(false);
      if (drawerRef.current) {
        drawerRef.current.style.transform = !moved || deltaLeft >= 24 ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)';
      }
      if (!moved || deltaLeft >= 24) {
        onOpenChange(true);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Swipe right inside open drawer to close at 120fps
  const handleDrawerPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button, input, [draggable="true"]')) return;
    const startX = e.clientX;
    let currentDeltaRight = 0;
    let rafId = 0;
    setSwiping(true);

    const applyCloseDrag = () => {
      rafId = 0;
      const el = drawerRef.current;
      if (el) {
        const px = Math.min(320, Math.max(0, currentDeltaRight));
        el.style.transform = `translate3d(${px}px, 0, 0)`;
      }
    };

    const onMove = (ev: PointerEvent) => {
      const deltaRight = ev.clientX - startX;
      if (deltaRight > 0) {
        currentDeltaRight = deltaRight;
        if (!rafId) {
          rafId = window.requestAnimationFrame(applyCloseDrag);
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (rafId) window.cancelAnimationFrame(rafId);
      const deltaRight = ev.clientX - startX;
      setSwiping(false);
      if (drawerRef.current) {
        drawerRef.current.style.transform = deltaRight >= 42 ? 'translate3d(100%, 0, 0)' : 'translate3d(0, 0, 0)';
      }
      if (deltaRight >= 42) {
        onOpenChange(false);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <>
      {/* Right-Edge Swipe Zone & Pull Handle */}
      {!open && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Swipe left or tap to open App Library"
          title="Swipe left or click for App Library"
          onPointerDown={handleEdgePointerDown}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenChange(true);
            }
          }}
          className="absolute top-0 right-0 bottom-0 w-4 sm:w-5 z-[42] flex items-center justify-end touch-none cursor-ew-resize group"
        >
          <div className="h-24 w-3.5 sm:w-4 bg-white/25 dark:bg-zinc-950/35 border-y border-l border-white/35 dark:border-white/15 group-hover:border-amber-500 rounded-l-[2px] shadow-md backdrop-blur-md flex flex-col items-center justify-center gap-1 transition-colors duration-100">
            <ChevronLeft size={11} className="text-amber-500" />
            <span className="w-0.5 h-4 bg-zinc-400/80 dark:bg-zinc-500/80 group-hover:bg-amber-500 transition-colors duration-100" />
          </div>
        </div>
      )}

      {/* Backdrop when open */}
      {open && (
        <div
          aria-hidden="true"
          onClick={() => onOpenChange(false)}
          className="absolute inset-0 z-[43] bg-transparent backdrop-blur-[1px] transition-opacity duration-150"
        />
      )}

      {/* Right Slide-Out App Library Drawer */}
      <aside
        ref={drawerRef}
        aria-label="App Library"
        aria-hidden={!open && !swiping}
        onPointerDown={handleDrawerPointerDown}
        style={
          swiping
            ? undefined
            : { transform: open ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)' }
        }
        className={`gpu-120 absolute top-0 right-0 bottom-0 w-[min(308px,86vw)] z-[44] bg-white/15 dark:bg-zinc-950/25 border-l border-white/25 dark:border-white/15 shadow-2xl backdrop-blur-xl text-zinc-900 dark:text-zinc-100 flex flex-col ${
          swiping ? '' : 'transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]'
        }`}
      >
        {/* Header */}
        <div className="px-3 py-2.5 border-b border-white/20 dark:border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-xs font-bold tracking-tight drop-shadow-sm">App Library</h2>
            <p className="text-[10px] text-zinc-700 dark:text-zinc-300/90 truncate">
              Click to open or drag onto homescreen
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            title="Close App Library"
            aria-label="Close App Library"
            className="w-7 h-7 flex items-center justify-center border border-white/30 dark:border-white/15 bg-white/15 dark:bg-black/20 hover:border-amber-500 rounded-[2px] text-zinc-800 dark:text-zinc-200 cursor-pointer shrink-0 transition-colors duration-100"
          >
            <ChevronRight size={14} />
          </button>
        </div>

        {/* Search Input */}
        <div className="p-2.5 border-b border-white/20 dark:border-white/10 shrink-0">
          <div className="h-8 px-2.5 flex items-center border border-white/30 dark:border-white/15 bg-white/25 dark:bg-black/25 backdrop-blur-sm rounded-[2px] focus-within:border-amber-500">
            <Search size={12} className="text-zinc-600 dark:text-zinc-300 mr-2 shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search apps..."
              className="flex-1 text-xs bg-transparent placeholder:text-zinc-600 dark:placeholder:text-zinc-400 focus:outline-none min-w-0"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        {/* App Icons Grid */}
        <div className="flex-1 overflow-y-auto p-3">
          {filteredApps.length === 0 ? (
            <div className="p-6 text-center text-xs text-zinc-500 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px]">
              No apps matched &ldquo;{query}&rdquo;.
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3">
              {filteredApps.map((app) => {
                const onHome = homeAppSet.has(app.id);
                return (
                  <div
                    key={app.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-saffonixos-home-pin', app.id);
                      e.dataTransfer.setData('application/x-saffonixos-app', app.id);
                      e.dataTransfer.effectAllowed = 'copyMove';
                    }}
                    className="gpu-interactive group relative flex flex-col items-center text-center p-2 rounded-[2px] hover:bg-white/25 dark:hover:bg-white/10 cursor-pointer"
                    onClick={() => {
                      onOpenApp(app.id);
                      onOpenChange(false);
                    }}
                    title={`${app.name} — Click to open, drag to homescreen`}
                  >
                    <div className="relative mb-1.5">
                      <AppGlyph appId={app.id} size="lg" />
                      {onHome && (
                        <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-emerald-500 text-zinc-950 rounded-full flex items-center justify-center text-[9px] font-bold shadow">
                          ✓
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold tracking-tight truncate w-full">
                      {app.shortName}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddToHome(app.id);
                      }}
                      className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 w-5 h-5 bg-amber-500 text-zinc-950 rounded-full flex items-center justify-center text-[10px] shadow transition-opacity"
                      title="Add to Home"
                    >
                      +
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-2.5 border-t border-white/20 dark:border-white/10 bg-white/10 dark:bg-black/20 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              onOpenAllApps();
              onOpenChange(false);
            }}
            className="h-8 px-2.5 text-xs font-semibold border border-white/30 dark:border-white/15 bg-white/25 dark:bg-zinc-900/70 hover:border-amber-500 text-zinc-900 dark:text-zinc-100 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-100 shrink-0"
            title="Open all apps tiled across workspace"
          >
            <LayoutGrid size={12} />
            Open All
          </button>
          <button
            type="button"
            onClick={() => {
              onCustomizeHome();
              onOpenChange(false);
            }}
            className="flex-1 h-8 px-2.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-100 min-w-0 truncate"
          >
            <Sliders size={12} className="shrink-0" />
            <span className="truncate">Customize Homescreen</span>
          </button>
        </div>
      </aside>
    </>
  );
}
