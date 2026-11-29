import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  GripHorizontal,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

export interface AgentActionLog {
  id: string;
  tool: string;
  summary: string;
  ok: boolean;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actions?: AgentActionLog[];
  isError?: boolean;
  retryPrompt?: string;
}

export interface AgentToolExecutionResult {
  ok: boolean;
  summary: string;
  detail: Record<string, unknown>;
}

interface HomeAgentWidgetProps {
  workspaceRect: { width: number; height: number };
  workspaceContext: Record<string, unknown>;
  onExecuteTool: (name: string, args: Record<string, unknown>) => AgentToolExecutionResult;
}

interface AgentApiResponse {
  text?: string;
  functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
  modelContent?: Record<string, unknown> | null;
  error?: string;
}

interface PersistedWidgetState {
  hasMoved: boolean;
  pos: { x: number; y: number };
  collapsed: boolean;
  expanded: boolean;
}

const WIDGET_STORAGE_KEY = 'saffonixos_agent_widget_v1';

const APP_KEYWORDS: Array<{ appId: string; keywords: string[] }> = [
  { appId: 'browser', keywords: ['browser', 'web', 'internet', 'chrome'] },
  { appId: 'files', keywords: ['files', 'file manager', 'drive', 'finder'] },
  { appId: 'camera', keywords: ['camera', 'photo', 'video', 'cam'] },
  { appId: 'youtube', keywords: ['youtube', 'videos', 'yt'] },
  { appId: 'calculator', keywords: ['calculator', 'calc', 'math'] },
  { appId: 'workspace', keywords: ['workspace', 'google workspace', 'docs', 'sheets', 'gmail'] },
  {
    appId: 'studio',
    keywords: [
      'studio',
      'office',
      'paint',
      'ms paint',
      'word',
      'ms word',
      'powerpoint',
      'power point',
      'excel',
      'ms excel',
      'slides',
      'spreadsheet',
    ],
  },
  { appId: 'calendar', keywords: ['calendar', 'schedule', 'events', 'date', 'agenda'] },
  { appId: 'python', keywords: ['python', 'py', 'python editor', 'python playground', 'coding'] },
  { appId: 'claude', keywords: ['claude', 'claude ai', 'anthropic'] },
  { appId: 'chatgpt', keywords: ['chatgpt', 'gpt', 'openai'] },
  { appId: 'books', keywords: ['books', 'book', 'ebook', 'ebooks', 'reader', 'library', 'pdf'] },
  { appId: 'carbonate', keywords: ['carbonate', 'agent', 'ai app', 'assistant'] },
  { appId: 'games', keywords: ['games', 'game', 'snake', 'neon snake', 'car', 'racing', 'car game', 'racer'] },
  { appId: 'compass', keywords: ['compass', 'bearing', 'north', 'heading'] },
  { appId: 'themes', keywords: ['themes', 'theme', 'wallpaper', 'wallpapers', 'customization'] },
  { appId: 'settings', keywords: ['settings', 'preferences', 'config'] },
];

function isValidPersistedWidget(val: unknown): val is PersistedWidgetState {
  if (!val || typeof val !== 'object') return false;
  const v = val as Partial<PersistedWidgetState>;
  return (
    typeof v.hasMoved === 'boolean' &&
    typeof v.collapsed === 'boolean' &&
    typeof v.expanded === 'boolean' &&
    Boolean(v.pos) &&
    typeof v.pos?.x === 'number' &&
    typeof v.pos?.y === 'number'
  );
}

function matchDeterministicOsActions(
  rawPrompt: string
): Array<{ name: string; args: Record<string, unknown> }> {
  const trimmed = rawPrompt.trim();
  const lower = trimmed.toLowerCase();

  // YouTube search / play
  const playYtMatch = trimmed.match(/^(?:play|search\s+youtube\s+(?:for)?)\s+(.+?)(?:\s+on\s+youtube)?$/i);
  if (playYtMatch?.[1] && /youtube|play/i.test(trimmed)) {
    return [{ name: 'openApp', args: { appId: 'youtube', searchQuery: playYtMatch[1].trim() } }];
  }
  const ytSearchMatch = trimmed.match(
    /^(?:open\s+)?youtube(?:\s+and)?(?:\s+(?:search|play|find|for))?\s+(.+)$/i
  );
  if (ytSearchMatch?.[1]) {
    const query = ytSearchMatch[1].trim();
    if (query) {
      return [{ name: 'openApp', args: { appId: 'youtube', searchQuery: query } }];
    }
  }

  // Create file or folder
  const createMatch = trimmed.match(
    /^(?:create|make|write|new)\s+(?:a\s+)?(?:(folder|file)\s+)?(?:called\s+|named\s+)?([a-zA-Z0-9_.-]+)(?:\s+(?:with|containing|content|saying)\s+(.+))?$/i
  );
  if (createMatch?.[2]) {
    const isFolder = createMatch[1]?.toLowerCase() === 'folder';
    const name = createMatch[2].trim();
    const content = createMatch[3]?.trim() ?? '';
    const isCode = /\.(ts|tsx|js|jsx|json|css|html|py)$/i.test(name);
    return [
      {
        name: 'createFile',
        args: {
          name,
          kind: isFolder ? 'folder' : isCode ? 'code' : 'text',
          ...(content ? { content } : {}),
        },
      },
    ];
  }

  // Delete file or folder
  const deleteMatch = trimmed.match(/^(?:delete|remove|trash)\s+(?:file\s+|folder\s+)?([a-zA-Z0-9_.-]+)$/i);
  if (deleteMatch?.[1]) {
    return [{ name: 'deleteFile', args: { fileName: deleteMatch[1].trim() } }];
  }

  // Window arrangement
  if (/\b(split\s*50\/50|split\s*view|split\s*windows?|tile\s*split)\b/i.test(lower)) {
    return [{ name: 'arrangeWindows', args: { layout: 'split' } }];
  }
  if (/\b(tile\s*grid|grid\s*view|grid\s*windows?)\b/i.test(lower)) {
    return [{ name: 'arrangeWindows', args: { layout: 'grid' } }];
  }
  if (/\b(cascade)\b/i.test(lower)) {
    return [{ name: 'arrangeWindows', args: { layout: 'cascade' } }];
  }
  if (/\b(minimize\s*all|show\s*desktop|show\s*homescreen)\b/i.test(lower)) {
    return [{ name: 'arrangeWindows', args: { layout: 'minimize_all' } }];
  }

  // Display settings
  if (/\bdark\s*mode\b|\bswitch\s+to\s+dark\b/i.test(lower)) {
    return [{ name: 'updateSystemSettings', args: { isDark: true } }];
  }
  if (/\blight\s*mode\b|\bswitch\s+to\s+light\b/i.test(lower)) {
    return [{ name: 'updateSystemSettings', args: { isDark: false } }];
  }
  const brightMatch = lower.match(/\bbrightness\s*(?:to\s*)?(\d{2,3})\b/);
  if (brightMatch?.[1]) {
    return [{ name: 'updateSystemSettings', args: { brightness: Number(brightMatch[1]) } }];
  }
  const wpMatch = lower.match(/\bwallpaper\s+(f1-racing|f1|architectural|graphite|amber-grid|slate)\b/);
  if (wpMatch?.[1]) {
    const val = wpMatch[1] === 'f1' ? 'f1-racing' : wpMatch[1];
    return [{ name: 'updateSystemSettings', args: { wallpaper: val } }];
  }

  // Power actions
  if (/^(?:lock|lock\s+screen|lock\s+os)$/i.test(lower)) {
    return [{ name: 'systemPower', args: { action: 'lock' } }];
  }
  if (/^(?:restart|reboot|restart\s+os|reboot\s+os)$/i.test(lower)) {
    return [{ name: 'systemPower', args: { action: 'restart' } }];
  }

  // Open / close apps or URLs
  const openMatch = trimmed.match(/^(?:open|launch|start|show|go\s+to)\s+(.+)$/i);
  if (openMatch?.[1]) {
    const target = openMatch[1].trim().toLowerCase();
    for (const entry of APP_KEYWORDS) {
      if (entry.keywords.some((kw) => target === kw || target.includes(kw))) {
        return [{ name: 'openApp', args: { appId: entry.appId } }];
      }
    }
    if (/^https?:\/\/|^[a-z0-9-]+\.[a-z]{2,}/i.test(target)) {
      return [{ name: 'openApp', args: { appId: 'browser', url: openMatch[1].trim() } }];
    }
  }

  const closeMatch = trimmed.match(/^(?:close|quit|exit)\s+(.+)$/i);
  if (closeMatch?.[1]) {
    const target = closeMatch[1].trim().toLowerCase();
    for (const entry of APP_KEYWORDS) {
      if (entry.keywords.some((kw) => target === kw || target.includes(kw))) {
        return [{ name: 'closeApp', args: { appId: entry.appId } }];
      }
    }
  }

  return [];
}

export function HomeAgentWidget({
  workspaceRect,
  workspaceContext,
  onExecuteTool,
}: HomeAgentWidgetProps) {
  const isCompact = workspaceRect.width < 640;
  const topFloor = 8;

  const initialPersisted = safeLocalStorageGet<PersistedWidgetState>(WIDGET_STORAGE_KEY);
  const [collapsed, setCollapsed] = useState(
    isValidPersistedWidget(initialPersisted) ? initialPersisted.collapsed : false
  );
  const [expanded, setExpanded] = useState(
    isValidPersistedWidget(initialPersisted) ? initialPersisted.expanded : false
  );
  const [hasMoved, setHasMoved] = useState(
    isValidPersistedWidget(initialPersisted) ? initialPersisted.hasMoved : false
  );
  const [pos, setPos] = useState<{ x: number; y: number }>(
    isValidPersistedWidget(initialPersisted)
      ? initialPersisted.pos
      : { x: 10, y: topFloor + 8 }
  );

  const widgetW = expanded
    ? isCompact
      ? Math.max(244, workspaceRect.width - 20)
      : Math.min(296, Math.max(250, workspaceRect.width - 28))
    : isCompact
      ? Math.min(188, Math.max(168, workspaceRect.width - 28))
      : 196;

  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);

  const sectionRef = useRef<HTMLElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const idbHydratedRef = useRef(false);
  const onExecuteToolRef = useRef(onExecuteTool);
  onExecuteToolRef.current = onExecuteTool;
  const workspaceContextRef = useRef(workspaceContext);
  workspaceContextRef.current = workspaceContext;

  // Hydrate widget state from IndexedDB if localStorage was wiped
  useEffect(() => {
    let cancelled = false;
    void readCustomizationIDB<PersistedWidgetState>(WIDGET_STORAGE_KEY).then((stored) => {
      if (cancelled) return;
      idbHydratedRef.current = true;
      if (isValidPersistedWidget(stored) && !safeLocalStorageGet<PersistedWidgetState>(WIDGET_STORAGE_KEY)) {
        setHasMoved(stored.hasMoved);
        setPos(stored.pos);
        setCollapsed(stored.collapsed);
        setExpanded(stored.expanded);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Permanently persist widget position & collapsed/expanded customization across reboots
  useEffect(() => {
    const payload: PersistedWidgetState = { hasMoved, pos, collapsed, expanded };
    safeLocalStorageSet(WIDGET_STORAGE_KEY, payload);
    if (idbHydratedRef.current || hasMoved || collapsed || expanded) {
      void writeCustomizationIDB(WIDGET_STORAGE_KEY, payload);
    }
  }, [hasMoved, pos, collapsed, expanded]);

  useEffect(() => {
    if (!hasMoved) return;
    setPos((prev) => {
      const maxX = Math.max(8, workspaceRect.width - widgetW - 8);
      const maxY = Math.max(topFloor, workspaceRect.height - (collapsed ? 36 : 120));
      const clampedX = Math.max(8, Math.min(prev.x, maxX));
      const clampedY = Math.max(topFloor, Math.min(prev.y, maxY));
      if (clampedX === prev.x && clampedY === prev.y) return prev;
      return { x: clampedX, y: clampedY };
    });
  }, [workspaceRect.width, workspaceRect.height, widgetW, topFloor, collapsed, hasMoved]);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages, busy, collapsed, expanded]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();

    const section = sectionRef.current;
    const rect = section?.getBoundingClientRect();
    const parentRect = section?.offsetParent?.getBoundingClientRect();

    const currentX = hasMoved
      ? pos.x
      : rect && parentRect
        ? rect.left - parentRect.left
        : Math.max(8, workspaceRect.width - widgetW - 10);
    const currentY = hasMoved
      ? pos.y
      : rect && parentRect
        ? rect.top - parentRect.top
        : Math.max(topFloor, workspaceRect.height - 140);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let nextX = currentX;
    let nextY = currentY;
    let rafId = 0;

    setHasMoved(true);
    setPos({ x: currentX, y: currentY });

    const applyDomPos = () => {
      rafId = 0;
      const el = sectionRef.current;
      if (el) {
        el.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
      }
    };

    const onMove = (ev: PointerEvent) => {
      nextX = Math.max(
        8,
        Math.min(workspaceRect.width - widgetW - 8, currentX + (ev.clientX - startClientX))
      );
      nextY = Math.max(
        topFloor,
        Math.min(workspaceRect.height - 40, currentY + (ev.clientY - startClientY))
      );
      if (!rafId) {
        rafId = window.requestAnimationFrame(applyDomPos);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        applyDomPos();
      }
      setPos({ x: nextX, y: nextY });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const executeLocalActionsAndReply = (prompt: string, note: string): boolean => {
    const directActions = matchDeterministicOsActions(prompt);
    if (directActions.length === 0) return false;

    const logs: AgentActionLog[] = directActions.map((act) => {
      const outcome = onExecuteToolRef.current(act.name, act.args);
      return {
        id: `${act.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tool: act.name,
        summary: outcome.summary,
        ok: outcome.ok,
      };
    });
    setMessages((prev) => [
      ...prev,
      {
        id: `mod-${Date.now()}`,
        role: 'model',
        text: `${logs.map((l) => l.summary).join(' · ')}${note ? ` (${note})` : ''}.`,
        actions: logs,
      },
    ]);
    return true;
  };

  const runAgentPrompt = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || busy) return;

    const userMsg: AgentChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      text: prompt,
    };

    const historySnapshot = messages
      .filter((m) => !m.isError)
      .slice(-16)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setBusy(true);
    if (collapsed) setCollapsed(false);

    const parseAgentResponse = async (res: Response): Promise<AgentApiResponse> => {
      const raw = await res.text();
      if (!raw) return { error: `Empty response from agent (HTTP ${res.status}).` };
      try {
        return JSON.parse(raw) as AgentApiResponse;
      } catch {
        return { error: `Unexpected response from agent (HTTP ${res.status}).` };
      }
    };

    const fetchWithTimeout = async (body: Record<string, unknown>): Promise<Response> => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 35000);
      try {
        return await fetch('/api/agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timer);
      }
    };

    try {
      const res1 = await fetchWithTimeout({
        message: prompt,
        history: historySnapshot,
        workspaceContext: workspaceContextRef.current,
      });
      const data1 = await parseAgentResponse(res1);

      if (!res1.ok || data1.error) {
        if (executeLocalActionsAndReply(prompt, 'executed directly')) {
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'model',
            text: data1.error || `Agent error (HTTP ${res1.status}).`,
            isError: true,
            retryPrompt: prompt,
          },
        ]);
        return;
      }

      let currentData = data1;
      const allActions: AgentActionLog[] = [];
      const contContents: Array<Record<string, unknown>> = [
        ...historySnapshot.map((h) => ({
          role: h.role,
          parts: [{ text: h.text }],
        })),
        { role: 'user', parts: [{ text: prompt }] },
      ];

      for (let round = 0; round < 4; round++) {
        const calls = Array.isArray(currentData.functionCalls)
          ? currentData.functionCalls
          : [];
        if (calls.length === 0) break;

        const functionResponseParts: Array<Record<string, unknown>> = [];
        for (const fc of calls) {
          const toolName = fc.name || '';
          const toolArgs = fc.args ?? {};
          const outcome = onExecuteToolRef.current(toolName, toolArgs);
          allActions.push({
            id: `${toolName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            tool: toolName,
            summary: outcome.summary,
            ok: outcome.ok,
          });
          functionResponseParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: toolName,
              response: outcome.detail,
            },
          });
        }

        if (!currentData.modelContent) break;

        contContents.push(currentData.modelContent);
        contContents.push({ role: 'user', parts: functionResponseParts });

        try {
          const nextRes = await fetchWithTimeout({
            continuation: { contents: contContents },
            workspaceContext: workspaceContextRef.current,
          });
          if (!nextRes.ok) break;
          const parsedNext = await parseAgentResponse(nextRes);
          if (parsedNext.error) break;
          currentData = parsedNext;
        } catch {
          break;
        }
      }

      const trimmedReply = currentData.text?.trim() || '';

      if (allActions.length === 0 && !trimmedReply) {
        if (executeLocalActionsAndReply(prompt, 'executed directly')) {
          return;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'model',
            text: 'No response from AI model. Tap Retry.',
            isError: true,
            retryPrompt: prompt,
          },
        ]);
        return;
      }

      const replyText = trimmedReply || allActions.map((a) => a.summary).join(' · ');

      setMessages((prev) => [
        ...prev,
        {
          id: `mod-${Date.now()}`,
          role: 'model',
          text: replyText,
          ...(allActions.length > 0 ? { actions: allActions } : {}),
        },
      ]);
    } catch {
      if (executeLocalActionsAndReply(prompt, 'executed directly')) {
        return;
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'model',
          text: 'Unable to reach Saffonixos Agent.',
          isError: true,
          retryPrompt: prompt,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const positionStyle: React.CSSProperties = hasMoved
    ? {
        top: 0,
        left: 0,
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        width: `${widgetW}px`,
      }
    : {
        right: isCompact ? '20px' : '24px',
        bottom: isCompact ? '8px' : '12px',
        width: `${widgetW}px`,
      };

  return (
    <section
      ref={sectionRef}
      aria-label="Saffonixos Carbonate AI"
      style={positionStyle}
      className="gpu-120 absolute z-[9] flex flex-col border border-zinc-300 dark:border-zinc-700 bg-white/95 dark:bg-zinc-950/95 text-zinc-900 dark:text-zinc-100 rounded-[2px] shadow-lg backdrop-blur-md overflow-hidden transition-[width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
    >
      {/* Compact Widget Header */}
      <div
        onPointerDown={handleHeaderPointerDown}
        className="h-6 px-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100/90 dark:bg-zinc-900/90 flex items-center justify-between gap-1 select-none cursor-grab active:cursor-grabbing touch-none"
      >
        <div className="flex items-center gap-1 min-w-0">
          <div className="w-3.5 h-3.5 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center shrink-0">
            <Bot size={9} />
          </div>
          <span className="text-[10px] font-bold tracking-tight truncate">Carbonate</span>
          <GripHorizontal size={10} className="text-zinc-400 shrink-0" />
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {messages.length > 0 && !collapsed && (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="New chat"
              aria-label="New chat"
              className="w-4 h-4 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors duration-100 cursor-pointer"
            >
              <RotateCcw size={9} />
            </button>
          )}
          {!collapsed && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Compact size' : 'Expand chat'}
              aria-label={expanded ? 'Compact size' : 'Expand chat'}
              className="w-4 h-4 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors duration-100 cursor-pointer"
            >
              {expanded ? <Minimize2 size={9} /> : <Maximize2 size={9} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Open agent' : 'Minimize widget'}
            aria-label={collapsed ? 'Open agent' : 'Minimize widget'}
            className="w-4 h-4 flex items-center justify-center rounded-[2px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors duration-100 cursor-pointer"
          >
            {collapsed ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
          </button>
        </div>
      </div>

      {/* Chat & Action Feed */}
      {!collapsed && (
        <>
          {(messages.length > 0 || busy || expanded) && (
            <div
              ref={feedRef}
              className={`${
                expanded ? 'max-h-52' : 'max-h-28'
              } overflow-y-auto px-1.5 py-1 space-y-1 text-[10.5px] border-b border-zinc-200 dark:border-zinc-800`}
            >
              {messages.length === 0 && !busy ? (
                <div className="py-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                  Ask anything or give an OS command.
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`space-y-1 ${
                      msg.role === 'user' ? 'pl-5 text-right' : 'pr-1 text-left'
                    }`}
                  >
                    {msg.actions && msg.actions.length > 0 && (
                      <div className="space-y-0.5">
                        {msg.actions.map((act) => (
                          <div
                            key={act.id}
                            className="px-1.5 py-0.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center gap-1 text-[10px] font-mono"
                          >
                            <Check
                              size={10}
                              className={
                                act.ok ? 'text-emerald-500 shrink-0' : 'text-red-500 shrink-0'
                              }
                            />
                            <span className="truncate text-zinc-700 dark:text-zinc-300">
                              {act.summary}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div
                      className={`inline-block max-w-full px-2 py-1 rounded-[2px] leading-snug text-left whitespace-pre-wrap break-words select-text ${
                        msg.role === 'user'
                          ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-medium'
                          : msg.isError
                            ? 'border border-red-500/40 bg-red-500/10 text-red-500'
                            : 'border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200'
                      }`}
                    >
                      <div>{msg.text}</div>
                      {msg.isError && msg.retryPrompt && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runAgentPrompt(msg.retryPrompt!)}
                          className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold border border-red-500/40 hover:border-amber-500 bg-white/80 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 rounded-[2px] cursor-pointer"
                        >
                          <RefreshCw size={9} />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}

              {busy && (
                <div className="flex items-center gap-1.5 py-0.5 text-[10px] text-zinc-500 dark:text-zinc-400">
                  <Loader2 size={10} className="animate-spin text-amber-500" />
                  <span>Thinking...</span>
                </div>
              )}
            </div>
          )}

          {/* Compact Chat Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAgentPrompt(input);
            }}
            className="p-1 flex items-center gap-1 bg-white dark:bg-zinc-950"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy}
              autoCapitalize="sentences"
              placeholder="Ask Carbonate..."
              className="flex-1 h-6 px-1.5 text-[11px] border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] focus:outline-none focus:border-amber-500 min-w-0 select-text"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send message"
              className="h-6 w-6 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 rounded-[2px] flex items-center justify-center transition-colors duration-100 cursor-pointer shrink-0"
            >
              {busy ? <Loader2 size={10} className="animate-spin" /> : <CornerDownLeft size={10} />}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
