import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  CornerDownLeft,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';
import { AgentActionLog, AgentToolExecutionResult } from '../os/HomeAgentWidget';

interface CarbonateMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actions?: AgentActionLog[];
  isError?: boolean;
  retryPrompt?: string;
}

interface CarbonateThread {
  id: string;
  title: string;
  messages: CarbonateMessage[];
  updatedAt: string;
}

interface CarbonateAppProps {
  workspaceContext: Record<string, unknown>;
  onExecuteTool: (name: string, args: Record<string, unknown>) => AgentToolExecutionResult;
}

interface AgentApiResponse {
  text?: string;
  functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
  modelContent?: Record<string, unknown> | null;
  error?: string;
}

const CARBONATE_THREADS_KEY = 'saffonixos_carbonate_threads_v1';

function createBlankThread(): CarbonateThread {
  return {
    id: `carb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Session',
    messages: [],
    updatedAt: new Date().toISOString(),
  };
}

function isValidThreads(raw: unknown): raw is CarbonateThread[] {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  return raw.every(
    (t) =>
      Boolean(t) &&
      typeof t === 'object' &&
      typeof t.id === 'string' &&
      typeof t.title === 'string' &&
      Array.isArray(t.messages)
  );
}

function renderFormattedText(
  text: string,
  onCopy: (val: string, key: string) => void,
  copiedKey: string | null
) {
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
      const inner = part.slice(3, -3);
      const nl = inner.indexOf('\n');
      const lang =
        nl > 0 && /^[a-zA-Z0-9_-]{1,20}$/.test(inner.slice(0, nl).trim())
          ? inner.slice(0, nl).trim()
          : 'code';
      const body = nl >= 0 && lang !== 'code' ? inner.slice(nl + 1) : inner;
      const key = `cblk-${idx}`;
      return (
        <div
          key={key}
          className="my-2 border border-zinc-300 dark:border-zinc-700 bg-zinc-950 text-zinc-100 rounded-[2px] overflow-hidden"
        >
          <div className="px-2.5 py-1 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between text-[10px] font-mono text-zinc-400">
            <span>{lang}</span>
            <button
              type="button"
              onClick={() => onCopy(body, key)}
              className="flex items-center gap-1 hover:text-white cursor-pointer"
            >
              {copiedKey === key ? (
                <>
                  <Check size={10} className="text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy size={10} />
                  Copy
                </>
              )}
            </button>
          </div>
          <pre className="p-2.5 text-[11px] font-mono overflow-x-auto whitespace-pre select-text leading-relaxed">
            <code>{body}</code>
          </pre>
        </div>
      );
    }
    return (
      <span key={`ctxt-${idx}`} className="whitespace-pre-wrap break-words">
        {part}
      </span>
    );
  });
}

export function CarbonateApp({ workspaceContext, onExecuteTool }: CarbonateAppProps) {
  const [threads, setThreads] = useState<CarbonateThread[]>(() => {
    const saved = safeLocalStorageGet<CarbonateThread[]>(CARBONATE_THREADS_KEY);
    return isValidThreads(saved) ? saved : [createBlankThread()];
  });
  const [activeId, setActiveId] = useState<string>(() => threads[0]?.id ?? '');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const initialLocalThreadsRef = useRef<boolean>(
    isValidThreads(safeLocalStorageGet<CarbonateThread[]>(CARBONATE_THREADS_KEY))
  );
  const feedRef = useRef<HTMLDivElement>(null);
  const hydratedRef = useRef(false);
  const onExecuteToolRef = useRef(onExecuteTool);
  onExecuteToolRef.current = onExecuteTool;
  const workspaceContextRef = useRef(workspaceContext);
  workspaceContextRef.current = workspaceContext;

  useEffect(() => {
    let cancelled = false;
    void readCustomizationIDB<CarbonateThread[]>(CARBONATE_THREADS_KEY).then((stored) => {
      if (cancelled) return;
      hydratedRef.current = true;
      if (isValidThreads(stored) && !initialLocalThreadsRef.current) {
        setThreads(stored);
        setActiveId(stored[0].id);
        safeLocalStorageSet(CARBONATE_THREADS_KEY, stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(CARBONATE_THREADS_KEY, threads);
    void writeCustomizationIDB(CARBONATE_THREADS_KEY, threads);
  }, [threads]);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeId) ?? threads[0],
    [threads, activeId]
  );

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [activeThread?.messages.length, busy]);

  const handleNewThread = () => {
    const fresh = createBlankThread();
    setThreads((prev) => [fresh, ...prev]);
    setActiveId(fresh.id);
    setSidebarOpen(false);
  };

  const handleDeleteThread = (id: string) => {
    setThreads((prev) => {
      const rest = prev.filter((t) => t.id !== id);
      if (rest.length === 0) {
        const fresh = createBlankThread();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) {
        setActiveId(rest[0].id);
      }
      return rest;
    });
  };

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const runPrompt = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || busy || !activeThread) return;

    const targetId = activeThread.id;
    const now = new Date().toISOString();
    const userMsg: CarbonateMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      text: prompt,
    };

    const historySnapshot = activeThread.messages
      .filter((m) => !m.isError)
      .slice(-18)
      .map((m) => ({ role: m.role, text: m.text }));

    const isFirst = historySnapshot.length === 0;
    const nextTitle = isFirst
      ? prompt.length > 32
        ? `${prompt.slice(0, 32)}…`
        : prompt
      : activeThread.title;

    setThreads((prev) =>
      prev.map((t) =>
        t.id === targetId
          ? {
              ...t,
              title: nextTitle,
              updatedAt: now,
              messages: [...t.messages.filter((m) => !m.isError), userMsg],
            }
          : t
      )
    );
    setInput('');
    setBusy(true);

    const fetchAgent = async (body: Record<string, unknown>): Promise<Response> => {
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

    const parseAgent = async (res: Response): Promise<AgentApiResponse> => {
      const raw = await res.text();
      if (!raw) return { error: `Empty response from agent (HTTP ${res.status}).` };
      try {
        return JSON.parse(raw) as AgentApiResponse;
      } catch {
        return { error: `Unexpected response from agent (HTTP ${res.status}).` };
      }
    };

    try {
      const res1 = await fetchAgent({
        message: prompt,
        history: historySnapshot,
        workspaceContext: workspaceContextRef.current,
      });
      const data1 = await parseAgent(res1);

      if (!res1.ok || data1.error) {
        const errMsg: CarbonateMessage = {
          id: `err-${Date.now()}`,
          role: 'model',
          text: data1.error || `Carbonate error (HTTP ${res1.status}).`,
          isError: true,
          retryPrompt: prompt,
        };
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetId
              ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, errMsg] }
              : t
          )
        );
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

      for (let round = 0; round < 4; round += 1) {
        const calls = Array.isArray(currentData.functionCalls)
          ? currentData.functionCalls
          : [];
        if (calls.length === 0) break;

        const fnParts: Array<Record<string, unknown>> = [];
        for (const fc of calls) {
          const toolName = fc.name || '';
          const outcome = onExecuteToolRef.current(toolName, fc.args ?? {});
          allActions.push({
            id: `${toolName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            tool: toolName,
            summary: outcome.summary,
            ok: outcome.ok,
          });
          fnParts.push({
            functionResponse: {
              ...(fc.id ? { id: fc.id } : {}),
              name: toolName,
              response: outcome.detail,
            },
          });
        }

        if (!currentData.modelContent) break;
        contContents.push(currentData.modelContent);
        contContents.push({ role: 'user', parts: fnParts });

        try {
          const nextRes = await fetchAgent({
            continuation: { contents: contContents },
            workspaceContext: workspaceContextRef.current,
          });
          if (!nextRes.ok) break;
          const nextData = await parseAgent(nextRes);
          if (nextData.error) break;
          currentData = nextData;
        } catch {
          break;
        }
      }

      const replyText =
        currentData.text?.trim() || allActions.map((a) => a.summary).join(' · ');

      if (!replyText) {
        const errMsg: CarbonateMessage = {
          id: `err-${Date.now()}`,
          role: 'model',
          text: 'No response from Carbonate model. Tap Retry.',
          isError: true,
          retryPrompt: prompt,
        };
        setThreads((prev) =>
          prev.map((t) =>
            t.id === targetId
              ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, errMsg] }
              : t
          )
        );
        return;
      }

      const modelMsg: CarbonateMessage = {
        id: `mod-${Date.now()}`,
        role: 'model',
        text: replyText,
        ...(allActions.length > 0 ? { actions: allActions } : {}),
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetId
            ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, modelMsg] }
            : t
        )
      );
    } catch {
      const errMsg: CarbonateMessage = {
        id: `err-${Date.now()}`,
        role: 'model',
        text: 'Unable to reach Carbonate AI service.',
        isError: true,
        retryPrompt: prompt,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetId
            ? { ...t, updatedAt: new Date().toISOString(), messages: [...t.messages, errMsg] }
            : t
        )
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full flex bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 text-xs overflow-hidden relative">
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="@md:hidden absolute inset-0 z-10 bg-black/40 backdrop-blur-[1px]"
        />
      )}

      {/* Sessions Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'flex absolute inset-y-0 left-0 z-20 @md:static shadow-2xl @md:shadow-none' : 'hidden @md:flex'
        } w-60 border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 flex-col shrink-0`}
      >
        <div className="h-11 px-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center shrink-0">
              <Bot size={14} />
            </div>
            <span className="font-bold tracking-tight truncate">Carbonate</span>
          </div>
          <button
            type="button"
            onClick={handleNewThread}
            className="gpu-120 h-8 px-2.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold rounded-[2px] flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus size={12} />
            New
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
          {threads.map((thread) => {
            const active = thread.id === activeThread?.id;
            return (
              <div
                key={thread.id}
                onClick={() => {
                  setActiveId(thread.id);
                  setSidebarOpen(false);
                }}
                className={`gpu-120 group px-2.5 py-2 border rounded-[2px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'border-amber-500 bg-amber-500/10 text-zinc-900 dark:text-white'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:border-zinc-400 dark:hover:border-zinc-700 text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MessageSquare size={12} className="text-amber-500 shrink-0" />
                  <span className="truncate font-medium">{thread.title}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteThread(thread.id);
                  }}
                  aria-label="Delete session"
                  className="opacity-75 @sm:opacity-0 @sm:group-hover:opacity-100 w-6 h-6 flex items-center justify-center rounded-[2px] text-zinc-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Agent Workspace */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        <header className="h-11 px-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title="Toggle sessions"
              aria-label="Toggle sessions"
              className="@md:hidden w-8 h-8 border border-zinc-300 dark:border-zinc-700 rounded-[2px] flex items-center justify-center cursor-pointer shrink-0"
            >
              {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
            </button>
            <span className="font-bold tracking-tight truncate">
              {activeThread?.title ?? 'Carbonate AI'}
            </span>
          </div>

          <button
            type="button"
            onClick={handleNewThread}
            title="New session"
            aria-label="New session"
            className="@md:hidden w-8 h-8 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center font-semibold cursor-pointer shrink-0"
          >
            <Plus size={14} />
          </button>
        </header>

        <div ref={feedRef} className="flex-1 overflow-y-auto p-3 @sm:p-5 min-h-0">
          {!activeThread || activeThread.messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto px-3">
              <div className="w-11 h-11 bg-amber-500 text-zinc-950 rounded-[2px] flex items-center justify-center mb-3 shadow">
                <Bot size={22} />
              </div>
              <h2 className="text-base font-bold tracking-tight mb-1">Carbonate AI</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed mb-4">
                Full-workspace AI assistant &amp; autonomous OS controller. Ask questions, summarize files, build apps, or control Saffonixos directly.
              </p>
              <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2 w-full">
                {[
                  'Open Books and arrange open windows side by side',
                  'Summarize the active files in my workspace',
                  'Create a checklist file named sprint_tasks.md',
                  'Build a Pomodoro timer app in HTML',
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void runPrompt(suggestion)}
                    className="gpu-120 p-2.5 text-left text-[11px] border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto w-full space-y-4">
              {activeThread.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] @sm:max-w-[82%] space-y-1.5 ${
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    {msg.actions && msg.actions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.actions.map((act) => (
                          <div
                            key={act.id}
                            className="px-2 py-1 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center gap-1.5 text-[10.5px] font-mono"
                          >
                            <Check
                              size={11}
                              className={act.ok ? 'text-emerald-500 shrink-0' : 'text-red-500 shrink-0'}
                            />
                            <span className="text-zinc-700 dark:text-zinc-300">{act.summary}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div
                      className={`px-3.5 py-2.5 rounded-[2px] text-xs leading-relaxed select-text ${
                        msg.role === 'user'
                          ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-medium'
                          : msg.isError
                            ? 'border border-red-500/40 bg-red-500/10 text-red-500'
                            : 'border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100'
                      }`}
                    >
                      {msg.role === 'model' && !msg.isError && (
                        <div className="flex items-center justify-between gap-3 mb-1.5 pb-1 border-b border-zinc-200/70 dark:border-zinc-800">
                          <span className="text-[11px] font-semibold text-amber-500 flex items-center gap-1">
                            <Bot size={11} />
                            Carbonate
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.text, msg.id)}
                            className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === msg.id ? (
                              <>
                                <Check size={11} className="text-emerald-500" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy size={11} />
                                Copy
                              </>
                            )}
                          </button>
                        </div>
                      )}

                      <div>{renderFormattedText(msg.text, handleCopy, copiedKey)}</div>

                      {msg.isError && msg.retryPrompt && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runPrompt(msg.retryPrompt!)}
                          className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-red-500/50 hover:border-amber-500 bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 rounded-[2px] cursor-pointer"
                        >
                          <RefreshCw size={10} />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {busy && (
                <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <Loader2 size={13} className="animate-spin text-amber-500" />
                  <span>Carbonate is thinking...</span>
                </div>
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runPrompt(input);
          }}
          className="p-2.5 @sm:p-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 shrink-0"
        >
          <div className="max-w-3xl mx-auto w-full flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void runPrompt(input);
                }
              }}
              disabled={busy}
              rows={1}
              placeholder="Ask Carbonate or issue an OS command..."
              className="flex-1 min-h-[38px] max-h-32 px-3 py-2 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500 resize-none select-text"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="gpu-120 h-9 px-3.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <CornerDownLeft size={13} />}
              <span className="hidden @sm:inline">Send</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
