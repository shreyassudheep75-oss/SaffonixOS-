import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  CornerDownLeft,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

interface ClaudeMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  isError?: boolean;
  retryPrompt?: string;
}

interface ClaudeConversation {
  id: string;
  title: string;
  model: ClaudeModelId;
  systemPrompt: string;
  messages: ClaudeMessage[];
  updatedAt: string;
}

type ClaudeModelId =
  | 'claude-sonnet-4-20250514'
  | 'claude-3-7-sonnet-latest'
  | 'claude-3-5-haiku-latest';

const CLAUDE_MODELS: Array<{ id: ClaudeModelId; label: string; tag: string }> = [
  { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4', tag: 'Balanced' },
  { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet', tag: 'Reasoning' },
  { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku', tag: 'Fast' },
];

const CLAUDE_CHATS_STORAGE_KEY = 'saffonixos_claude_chats_v1';

function createBlankConversation(): ClaudeConversation {
  const now = new Date().toISOString();
  return {
    id: `claude-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'New Chat',
    model: 'claude-sonnet-4-20250514',
    systemPrompt: '',
    messages: [],
    updatedAt: now,
  };
}

function isValidConversations(raw: unknown): raw is ClaudeConversation[] {
  if (!Array.isArray(raw) || raw.length === 0) return false;
  return raw.every(
    (c) =>
      Boolean(c) &&
      typeof c === 'object' &&
      typeof c.id === 'string' &&
      typeof c.title === 'string' &&
      Array.isArray(c.messages)
  );
}

function renderMessageContent(content: string, onCopyBlock: (code: string, key: string) => void, copiedKey: string | null) {
  const segments = content.split(/(```[\s\S]*?```)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith('```') && seg.endsWith('```') && seg.length >= 6) {
      const inner = seg.slice(3, -3);
      const firstNewline = inner.indexOf('\n');
      const lang =
        firstNewline > 0 && /^[a-zA-Z0-9_-]{1,20}$/.test(inner.slice(0, firstNewline).trim())
          ? inner.slice(0, firstNewline).trim()
          : 'code';
      const codeBody = firstNewline >= 0 && lang !== 'code' ? inner.slice(firstNewline + 1) : inner;
      const blockKey = `blk-${idx}`;
      return (
        <div
          key={blockKey}
          className="my-2 border border-zinc-300 dark:border-zinc-700 bg-zinc-950 text-zinc-100 rounded-[2px] overflow-hidden"
        >
          <div className="px-2.5 py-1 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between text-[10px] font-mono text-zinc-400">
            <span>{lang}</span>
            <button
              type="button"
              onClick={() => onCopyBlock(codeBody, blockKey)}
              className="flex items-center gap-1 hover:text-white cursor-pointer"
            >
              {copiedKey === blockKey ? (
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
            <code>{codeBody}</code>
          </pre>
        </div>
      );
    }
    return (
      <span key={`txt-${idx}`} className="whitespace-pre-wrap break-words">
        {seg}
      </span>
    );
  });
}

export function ClaudeApp() {
  const [conversations, setConversations] = useState<ClaudeConversation[]>(() => {
    const stored = safeLocalStorageGet<ClaudeConversation[]>(CLAUDE_CHATS_STORAGE_KEY);
    return isValidConversations(stored) ? stored : [createBlankConversation()];
  });
  const [activeId, setActiveId] = useState<string>(() => conversations[0]?.id ?? '');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showSystemBar, setShowSystemBar] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const initialLocalChatsRef = useRef<boolean>(
    isValidConversations(safeLocalStorageGet<ClaudeConversation[]>(CLAUDE_CHATS_STORAGE_KEY))
  );
  const feedRef = useRef<HTMLDivElement>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void readCustomizationIDB<ClaudeConversation[]>(CLAUDE_CHATS_STORAGE_KEY).then((stored) => {
      if (cancelled) return;
      hydratedRef.current = true;
      if (isValidConversations(stored) && !initialLocalChatsRef.current) {
        setConversations(stored);
        setActiveId(stored[0].id);
        safeLocalStorageSet(CLAUDE_CHATS_STORAGE_KEY, stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(CLAUDE_CHATS_STORAGE_KEY, conversations);
    void writeCustomizationIDB(CLAUDE_CHATS_STORAGE_KEY, conversations);
  }, [conversations]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? conversations[0],
    [conversations, activeId]
  );

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [activeConversation?.messages.length, busy]);

  const updateActiveConversation = (updater: (conv: ClaudeConversation) => ClaudeConversation) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConversation?.id ? updater(c) : c))
    );
  };

  const handleNewChat = () => {
    const blank = createBlankConversation();
    setConversations((prev) => [blank, ...prev]);
    setActiveId(blank.id);
    setSidebarOpen(false);
  };

  const handleDeleteChat = (id: string) => {
    setConversations((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      if (remaining.length === 0) {
        const fresh = createBlankConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) {
        setActiveId(remaining[0].id);
      }
      return remaining;
    });
  };

  const handleCopyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const sendPrompt = async (rawText: string) => {
    const prompt = rawText.trim();
    if (!prompt || busy || !activeConversation) return;

    const targetChatId = activeConversation.id;
    const now = new Date().toISOString();
    const userMessage: ClaudeMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: prompt,
      createdAt: now,
    };

    const historyMessages = activeConversation.messages
      .filter((m) => !m.isError)
      .slice(-24)
      .map((m) => ({ role: m.role, content: m.content }));

    const isFirstMessage = activeConversation.messages.filter((m) => !m.isError).length === 0;
    const nextTitle = isFirstMessage
      ? prompt.length > 34
        ? `${prompt.slice(0, 34)}…`
        : prompt
      : activeConversation.title;

    setConversations((prev) =>
      prev.map((c) =>
        c.id === targetChatId
          ? {
              ...c,
              title: nextTitle,
              updatedAt: now,
              messages: [...c.messages.filter((m) => !m.isError), userMessage],
            }
          : c
      )
    );
    setInput('');
    setBusy(true);

    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 45000);
      let res: Response;
      try {
        res = await fetch('/api/claude', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: activeConversation.model,
            system: activeConversation.systemPrompt || undefined,
            messages: [...historyMessages, { role: 'user', content: prompt }],
          }),
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }

      const rawBody = await res.text();
      let data: { text?: string; error?: string } = {};
      try {
        data = rawBody ? (JSON.parse(rawBody) as { text?: string; error?: string }) : {};
      } catch {
        data = { error: `Unexpected server response (HTTP ${res.status}).` };
      }

      if (!res.ok || data.error || !data.text) {
        const errMsg: ClaudeMessage = {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: data.error || `Claude request failed (HTTP ${res.status}).`,
          createdAt: new Date().toISOString(),
          isError: true,
          retryPrompt: prompt,
        };
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetChatId
              ? { ...c, updatedAt: new Date().toISOString(), messages: [...c.messages, errMsg] }
              : c
          )
        );
        return;
      }

      const replyMsg: ClaudeMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.text,
        createdAt: new Date().toISOString(),
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetChatId
            ? { ...c, updatedAt: new Date().toISOString(), messages: [...c.messages, replyMsg] }
            : c
        )
      );
    } catch (err: unknown) {
      const errMsg: ClaudeMessage = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content:
          err instanceof Error && err.name === 'AbortError'
            ? 'Request timed out. Please try again.'
            : 'Unable to reach Claude API route.',
        createdAt: new Date().toISOString(),
        isError: true,
        retryPrompt: prompt,
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetChatId
            ? { ...c, updatedAt: new Date().toISOString(), messages: [...c.messages, errMsg] }
            : c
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

      {/* Conversations Sidebar */}
      <aside
        className={`${
          sidebarOpen ? 'flex absolute inset-y-0 left-0 z-20 @md:static shadow-2xl @md:shadow-none' : 'hidden @md:flex'
        } w-60 border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 flex-col shrink-0`}
      >
        <div className="h-11 px-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 bg-[#D97757] text-white rounded-[2px] flex items-center justify-center shrink-0">
              <Sparkles size={13} />
            </div>
            <span className="font-bold tracking-tight truncate">Claude AI</span>
          </div>
          <button
            type="button"
            onClick={handleNewChat}
            title="New chat"
            className="gpu-120 h-8 px-2.5 bg-[#D97757] hover:bg-[#c86646] text-white font-semibold rounded-[2px] flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus size={12} />
            New
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0">
          {conversations.map((conv) => {
            const active = conv.id === activeConversation?.id;
            return (
              <div
                key={conv.id}
                onClick={() => {
                  setActiveId(conv.id);
                  setSidebarOpen(false);
                }}
                className={`gpu-120 group px-2.5 py-2 border rounded-[2px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'border-[#D97757] bg-[#D97757]/10 text-zinc-900 dark:text-white'
                    : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:border-zinc-400 dark:hover:border-zinc-700 text-zinc-600 dark:text-zinc-400'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MessageSquare size={12} className="shrink-0 text-[#D97757]" />
                  <span className="truncate font-medium">{conv.title}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteChat(conv.id);
                  }}
                  title="Delete chat"
                  aria-label="Delete chat"
                  className="opacity-75 @sm:opacity-0 @sm:group-hover:opacity-100 w-6 h-6 flex items-center justify-center rounded-[2px] text-zinc-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Header */}
        <header className="h-11 px-3 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/90 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title="Toggle chat list"
              aria-label="Toggle chat list"
              className="@md:hidden w-8 h-8 border border-zinc-300 dark:border-zinc-700 rounded-[2px] flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer shrink-0"
            >
              {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
            </button>

            <select
              value={activeConversation?.model ?? 'claude-sonnet-4-20250514'}
              onChange={(e) =>
                updateActiveConversation((c) => ({
                  ...c,
                  model: e.target.value as ClaudeModelId,
                }))
              }
              aria-label="Select Claude model"
              className="h-8 px-2.5 text-xs font-semibold border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-[#D97757] cursor-pointer min-w-0 truncate"
            >
              {CLAUDE_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.tag})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowSystemBar((v) => !v)}
              title="System prompt"
              className={`gpu-120 h-8 px-2.5 border rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                showSystemBar || activeConversation?.systemPrompt
                  ? 'border-[#D97757] bg-[#D97757]/10 text-[#D97757]'
                  : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400'
              }`}
            >
              <SlidersHorizontal size={12} />
              <span className="hidden @sm:inline">System</span>
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              title="New chat"
              aria-label="New chat"
              className="@md:hidden w-8 h-8 bg-[#D97757] text-white rounded-[2px] flex items-center justify-center font-semibold cursor-pointer shrink-0"
            >
              <Plus size={14} />
            </button>
          </div>
        </header>

        {/* Optional System Prompt Bar */}
        {showSystemBar && activeConversation && (
          <div className="p-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 shrink-0">
            <div className="max-w-3xl mx-auto">
              <label className="block text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 mb-1">
                System Instructions
              </label>
              <input
                type="text"
                value={activeConversation.systemPrompt}
                onChange={(e) =>
                  updateActiveConversation((c) => ({ ...c, systemPrompt: e.target.value }))
                }
                placeholder="Optional instructions for how Claude should respond..."
                className="w-full h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-[#D97757]"
              />
            </div>
          </div>
        )}

        {/* Messages Feed */}
        <div ref={feedRef} className="flex-1 overflow-y-auto p-3 @sm:p-5 min-h-0">
          {!activeConversation || activeConversation.messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto px-4">
              <div className="w-11 h-11 bg-[#D97757] text-white rounded-[2px] flex items-center justify-center mb-3 shadow">
                <Sparkles size={22} />
              </div>
              <h2 className="text-base font-bold tracking-tight mb-1">Claude AI</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed mb-4">
                Start a conversation with Anthropic Claude for coding, writing, analysis, or problem-solving.
              </p>
              <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2 w-full">
                {[
                  'Write a clean Python function to parse CSV lines',
                  'Explain TypeScript generics with a short example',
                  'Review pros and cons of REST vs GraphQL',
                  'Draft concise release notes for v2.0',
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void sendPrompt(suggestion)}
                    className="gpu-120 p-2.5 text-left text-[11px] border border-zinc-200 dark:border-zinc-800 hover:border-[#D97757] bg-zinc-50 dark:bg-zinc-900 rounded-[2px] text-zinc-700 dark:text-zinc-300 cursor-pointer transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto w-full space-y-4">
              {activeConversation.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] @sm:max-w-[82%] px-3.5 py-2.5 rounded-[2px] text-xs leading-relaxed select-text ${
                      msg.role === 'user'
                        ? 'bg-zinc-900 dark:bg-[#D97757] text-white font-medium'
                        : msg.isError
                          ? 'border border-red-500/50 bg-red-500/10 text-red-600 dark:text-red-400'
                          : 'border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100'
                    }`}
                  >
                    {msg.role === 'assistant' && (
                      <div className="flex items-center justify-between gap-3 mb-1.5 pb-1 border-b border-zinc-200/70 dark:border-zinc-800">
                        <span className="text-[11px] font-semibold text-[#D97757] flex items-center gap-1">
                          {msg.isError ? <AlertCircle size={11} /> : <Sparkles size={11} />}
                          {msg.isError ? 'Error' : 'Claude'}
                        </span>
                        {!msg.isError && (
                          <button
                            type="button"
                            onClick={() => void handleCopyText(msg.content, msg.id)}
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
                        )}
                      </div>
                    )}

                    <div>{renderMessageContent(msg.content, handleCopyText, copiedKey)}</div>

                    {msg.isError && msg.retryPrompt && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void sendPrompt(msg.retryPrompt!)}
                        className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-red-500/50 hover:border-[#D97757] bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 rounded-[2px] cursor-pointer"
                      >
                        <RefreshCw size={10} />
                        Retry
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {busy && (
                <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                  <Loader2 size={13} className="animate-spin text-[#D97757]" />
                  <span>Claude is thinking...</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Prompt Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(input);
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
                  void sendPrompt(input);
                }
              }}
              disabled={busy}
              rows={1}
              placeholder="Message Claude... (Enter to send, Shift+Enter for newline)"
              className="flex-1 min-h-[38px] max-h-32 px-3 py-2 text-xs border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-[#D97757] resize-none select-text"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="gpu-120 h-9 px-3.5 bg-[#D97757] hover:bg-[#c86646] disabled:opacity-50 text-white font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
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
