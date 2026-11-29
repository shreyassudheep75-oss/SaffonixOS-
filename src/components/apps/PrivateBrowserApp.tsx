import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Flame,
  Globe,
  Grid,
  Home,
  Image as ImageIcon,
  Lock,
  Mic,
  Newspaper,
  Play,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  Video,
  X,
} from 'lucide-react';

interface SearchResult {
  title: string;
  snippet: string;
  url: string;
}

interface ImageResult {
  title: string;
  imageUrl: string;
  thumbUrl: string;
  pageUrl: string;
}

interface VideoResult {
  id: string;
  title: string;
  url: string;
  embedUrl: string;
  channel: string;
  duration: string;
  thumbUrl: string;
}

interface NewsResult {
  title: string;
  url: string;
  snippet: string;
  publisher?: string;
  publishedAt?: string;
}

interface ReaderData {
  finalUrl: string;
  title: string;
  description: string;
  blocks: Array<{ kind: 'h' | 'p'; text: string }>;
}

type SearchCategory = 'all' | 'images' | 'videos' | 'news';

interface TabHistoryEntry {
  mode: 'home' | 'search' | 'web';
  title: string;
  url: string;
  query?: string;
  searchCategory?: SearchCategory;
  searchOverview?: string;
  searchResults?: SearchResult[];
  searchImages?: ImageResult[];
  searchVideos?: VideoResult[];
  searchNews?: NewsResult[];
  readerData?: ReaderData | null;
}

interface BrowserTab {
  id: string;
  title: string;
  url: string;
  mode: 'home' | 'search' | 'web';
  searchCategory: SearchCategory;
  searchPage: number;
  webViewMode: 'proxied' | 'reader';
  frameReloadKey: number;
  searchQuery?: string;
  searchOverview?: string;
  searchResults?: SearchResult[];
  searchImages?: ImageResult[];
  searchVideos?: VideoResult[];
  searchNews?: NewsResult[];
  searchError?: string;
  isLoading?: boolean;
  readerData?: ReaderData | null;
  readerLoading?: boolean;
  readerError?: string | null;
  history: TabHistoryEntry[];
  historyIndex: number;
}

interface PrivateBrowserAppProps {
  initialUrl?: string;
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

function getUrlBreadcrumbs(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const domain = u.hostname;
    const parts = u.pathname.split('/').filter(Boolean).slice(0, 3);
    if (parts.length === 0) return `https://${domain}`;
    return `https://${domain} › ${parts.join(' › ')}`;
  } catch {
    return rawUrl;
  }
}

function highlightMatch(text: string, query: string) {
  if (!query.trim()) return text;
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 1)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (terms.length === 0) return text;
  const regex = new RegExp(`(${terms.join('|')})`, 'gi');
  const parts = text.split(regex);
  return (
    <>
      {parts.map((part, i) =>
        regex.test(part) ? (
          <strong key={i} className="font-semibold text-zinc-900 dark:text-zinc-100">
            {part}
          </strong>
        ) : (
          part
        )
      )}
    </>
  );
}

function toYouTubeEmbedUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    let videoId = '';
    if (host === 'youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || '';
    } else if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      if (parsed.pathname.startsWith('/embed/')) {
        return rawUrl;
      }
      if (parsed.pathname === '/watch') {
        videoId = parsed.searchParams.get('v') || '';
      } else {
        const parts = parsed.pathname.split('/').filter(Boolean);
        if ((parts[0] === 'shorts' || parts[0] === 'live') && parts[1]) {
          videoId = parts[1];
        }
      }
    }
    if (/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      return `https://www.youtube.com/embed/${videoId}?autoplay=1`;
    }
  } catch {
    // ignore
  }
  return null;
}

function GoogleLogo({ className = 'h-16' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 272 92"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Google"
    >
      <path
        d="M115.75 47.18c0 12.77-9.99 22.18-22.25 22.18s-22.25-9.41-22.25-22.18C71.25 34.3 81.24 25 93.5 25s22.25 9.3 22.25 22.18zm-9.74 0c0-7.98-5.79-13.44-12.51-13.44S80.99 39.2 80.99 47.18c0 7.9 5.79 13.44 12.51 13.44s12.51-5.55 12.51-13.44z"
        fill="#EA4335"
      />
      <path
        d="M163.75 47.18c0 12.77-9.99 22.18-22.25 22.18s-22.25-9.41-22.25-22.18c0-12.88 9.99-22.18 22.25-22.18s22.25 9.3 22.25 22.18zm-9.74 0c0-7.98-5.79-13.44-12.51-13.44s-12.51 5.46-12.51 13.44c0 7.9 5.79 13.44 12.51 13.44s12.51-5.55 12.51-13.44z"
        fill="#FBBC05"
      />
      <path
        d="M209.75 26.34v39.82c0 16.38-9.66 23.07-21.08 23.07-10.75 0-17.22-7.19-19.66-13.07l8.48-3.53c1.51 3.61 5.21 7.87 11.17 7.87 7.31 0 11.84-4.51 11.84-13v-3.19h-.34c-2.18 2.69-6.38 5.04-11.68 5.04-11.09 0-21.25-9.66-21.25-22.09 0-12.52 10.16-22.26 21.25-22.26 5.29 0 9.49 2.35 11.68 4.96h.34v-3.62h9.25zm-8.82 20.92c0-7.81-5.21-13.52-11.84-13.52-6.72 0-12.35 5.71-12.35 13.52 0 7.73 5.63 13.36 12.35 13.36 6.63 0 11.84-5.63 11.84-13.36z"
        fill="#4285F4"
      />
      <path d="M225 3v65h-9.5V3h9.5z" fill="#34A853" />
      <path
        d="M262.02 54.48l7.56 5.04c-2.44 3.61-8.32 9.84-18.48 9.84-12.6 0-22.01-9.74-22.01-22.18 0-13.27 9.5-22.18 20.92-22.18 11.51 0 17.14 9.07 18.99 14.11l1.01 2.52-29.65 12.28c2.27 4.45 5.8 6.72 10.75 6.72 4.96 0 8.4-2.44 10.91-6.15zm-23.27-7.98l19.82-8.23c-1.09-2.77-4.37-4.7-8.23-4.7-4.95 0-11.84 4.37-11.59 12.93z"
        fill="#EA4335"
      />
      <path
        d="M35.29 41.38V50.6h24.71c-.72 4.79-2.27 8.32-4.79 10.84-3.02 3.02-7.73 6.38-19.92 6.38-19.24 0-34.28-15.54-34.28-34.87S16.05 0 35.29 0c10.42 0 17.89 4.12 23.52 9.41l6.64-6.64C56.96-.92 48.73-3 35.29-3 15.79-3-.5 13.27-.5 33.15s16.29 36.15 35.79 36.15c10.58 0 18.65-3.44 24.95-9.99 6.47-6.47 8.48-15.54 8.48-22.93 0-2.27-.17-4.45-.5-6.38H35.29z"
        fill="#4285F4"
      />
    </svg>
  );
}

function GoogleGIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
        fill="#EA4335"
      />
    </svg>
  );
}

function GoogleMicIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <path
        d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z"
        fill="#4285F4"
      />
      <path
        d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"
        fill="#34A853"
      />
    </svg>
  );
}

function GoogleLensIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
      <path d="M12 15a3 3 0 100-6 3 3 0 000 6z" fill="#4285F4" />
      <path
        d="M19 6.5h-1.8l-1.4-2h-7.6l-1.4 2H5c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2v-10c0-1.1-.9-2-2-2zm-7 12c-3.31 0-6-2.69-6-6s2.69-6 6-6 6 2.69 6 6-2.69 6-6 6z"
        fill="#FBBC05"
      />
    </svg>
  );
}

function GooglePagination({
  currentPage,
  onPageChange,
  hasMore = true,
}: {
  currentPage: number;
  onPageChange: (p: number) => void;
  hasMore?: boolean;
}) {
  const pages = [1, 2, 3, 4, 5, 6];
  const colors = ['#EA4335', '#FBBC05', '#4285F4', '#34A853', '#EA4335', '#FBBC05'];

  return (
    <div className="flex flex-col items-center justify-center pt-8 pb-14 gap-2 select-none">
      <div className="flex items-center text-3xl @sm:text-4xl font-serif font-bold tracking-tight">
        <span className="text-[#4285F4]">G</span>
        {pages.map((pageNum, i) => {
          const isSelected = pageNum === currentPage;
          return (
            <button
              key={pageNum}
              type="button"
              onClick={() => onPageChange(pageNum)}
              className="flex flex-col items-center justify-center px-1 cursor-pointer group transition-transform active:scale-95"
            >
              <span style={{ color: colors[i % colors.length] }}>o</span>
              <span
                className={`text-xs font-sans mt-0.5 ${
                  isSelected
                    ? 'text-zinc-900 dark:text-zinc-100 font-bold'
                    : 'text-[#1a0dab] dark:text-[#8ab4f8] group-hover:underline'
                }`}
              >
                {pageNum}
              </span>
            </button>
          );
        })}
        <span className="text-[#4285F4]">g</span>
        <span className="text-[#34A853]">l</span>
        <span className="text-[#EA4335]">e</span>
        {hasMore && (
          <button
            type="button"
            onClick={() => onPageChange(currentPage + 1)}
            className="ml-4 text-xs font-sans text-[#1a0dab] dark:text-[#8ab4f8] hover:underline flex items-center gap-1 cursor-pointer"
          >
            <span>Next</span>
            <ArrowRight size={12} />
          </button>
        )}
      </div>
    </div>
  );
}

function createEmptyTab(): BrowserTab {
  const initialEntry: TabHistoryEntry = {
    mode: 'home',
    title: 'Google',
    url: '',
    searchCategory: 'all',
  };
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'Google',
    url: '',
    mode: 'home',
    searchCategory: 'all',
    searchPage: 1,
    webViewMode: 'proxied',
    frameReloadKey: 0,
    history: [initialEntry],
    historyIndex: 0,
  };
}

export function PrivateBrowserApp({ initialUrl }: PrivateBrowserAppProps) {
  const [tabs, setTabs] = useState<BrowserTab[]>(() => [createEmptyTab()]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);
  const [addressInput, setAddressInput] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [sessionToast, setSessionToast] = useState<string | null>(null);
  const [showAppsMenu, setShowAppsMenu] = useState(false);

  const appliedInitialRef = useRef<string | undefined>(undefined);
  const suggestTimerRef = useRef<number | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const frameLoadSafetyRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const suggestAbortRef = useRef<AbortController | null>(null);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const homeInputRef = useRef<HTMLInputElement | null>(null);

  // Instant Chrome-like client caches
  const suggestCacheRef = useRef<Map<string, string[]>>(new Map());
  const searchCacheRef = useRef<
    Map<
      string,
      {
        overview?: string;
        results: SearchResult[];
        images: ImageResult[];
        videos: VideoResult[];
        news: NewsResult[];
      }
    >
  >(new Map());
  const prefetchedUrlsRef = useRef<Set<string>>(new Set());

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  const updateTab = useCallback((tabId: string, updater: (t: BrowserTab) => BrowserTab) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
  }, []);

  const flashToast = useCallback((msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setSessionToast(msg);
    toastTimerRef.current = window.setTimeout(() => setSessionToast(null), 2000);
  }, []);

  const prefetchUrl = useCallback((url: string) => {
    if (!/^https?:\/\//i.test(url)) return;
    if (prefetchedUrlsRef.current.has(url)) return;
    if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchedUrlsRef.current.add(url);
      void fetch(`/api/browser/page?url=${encodeURIComponent(url)}`, {
        priority: 'low',
      } as RequestInit).catch(() => {
        prefetchedUrlsRef.current.delete(url);
      });
    }, 70);
  }, []);

  const loadReaderForTab = useCallback(
    async (tabId: string, targetUrl: string) => {
      updateTab(tabId, (t) => ({
        ...t,
        readerLoading: true,
        readerError: null,
      }));
      try {
        const res = await fetch(`/api/browser/reader?url=${encodeURIComponent(targetUrl)}`, {
          signal: AbortSignal.timeout(9000),
        });
        const data = (await res.json()) as ReaderData & { error?: string };
        if (!res.ok || !Array.isArray(data.blocks)) {
          throw new Error(data.error || 'Reader view unavailable for this page.');
        }
        updateTab(tabId, (t) => {
          if (t.url !== targetUrl) return t;
          const nextHistory = t.history.map((entry, idx) =>
            idx === t.historyIndex && entry.url === targetUrl
              ? { ...entry, title: data.title || entry.title, readerData: data }
              : entry
          );
          return {
            ...t,
            title: data.title || t.title,
            readerData: data,
            readerLoading: false,
            readerError: null,
            history: nextHistory,
          };
        });
      } catch (err) {
        updateTab(tabId, (t) => {
          if (t.url !== targetUrl) return t;
          return {
            ...t,
            readerLoading: false,
            readerError: err instanceof Error ? err.message : 'Unable to parse reader view.',
          };
        });
      }
    },
    [updateTab]
  );

  const executeSearch = useCallback(
    async (
      tabId: string,
      query: string,
      recordHistory = true,
      bypassCache = false,
      initialCategory: SearchCategory = 'all'
    ) => {
      const cleanQ = query.trim();
      if (!cleanQ) return;

      searchAbortRef.current?.abort();
      suggestAbortRef.current?.abort();
      if (suggestTimerRef.current) window.clearTimeout(suggestTimerRef.current);

      setSuggestions([]);
      setShowSuggestions(false);
      setActiveSuggestionIdx(-1);
      if (tabId === activeTabId) {
        setAddressInput(cleanQ);
      }

      const cacheKey = cleanQ.toLowerCase();
      const cached = !bypassCache ? searchCacheRef.current.get(cacheKey) : undefined;
      if (cached) {
        const cachedEntry: TabHistoryEntry = {
          mode: 'search',
          title: `${cleanQ} - Google Search`,
          url: '',
          query: cleanQ,
          searchCategory: initialCategory,
          searchOverview: cached.overview,
          searchResults: cached.results,
          searchImages: cached.images,
          searchVideos: cached.videos,
          searchNews: cached.news,
        };
        updateTab(tabId, (t) => {
          const nextHistory = recordHistory
            ? [...t.history.slice(0, t.historyIndex + 1), cachedEntry]
            : t.history;
          const nextIdx = recordHistory ? nextHistory.length - 1 : t.historyIndex;
          return {
            ...t,
            title: cachedEntry.title,
            url: '',
            mode: 'search',
            searchCategory: initialCategory,
            searchPage: 1,
            searchQuery: cleanQ,
            searchOverview: cached.overview,
            searchResults: cached.results,
            searchImages: cached.images,
            searchVideos: cached.videos,
            searchNews: cached.news,
            searchError:
              cached.results.length === 0 &&
              cached.images.length === 0 &&
              cached.videos.length === 0 &&
              cached.news.length === 0
                ? 'No Google results found for this search.'
                : undefined,
            isLoading: false,
            history: nextHistory,
            historyIndex: nextIdx,
          };
        });
        return;
      }

      const controller = new AbortController();
      searchAbortRef.current = controller;

      const historyEntry: TabHistoryEntry = {
        mode: 'search',
        title: `${cleanQ} - Google Search`,
        url: '',
        query: cleanQ,
        searchCategory: initialCategory,
      };

      updateTab(tabId, (t) => {
        const nextHistory = recordHistory
          ? [...t.history.slice(0, t.historyIndex + 1), historyEntry]
          : t.history;
        const nextIdx = recordHistory ? nextHistory.length - 1 : t.historyIndex;
        return {
          ...t,
          title: historyEntry.title,
          url: '',
          mode: 'search',
          searchCategory: initialCategory,
          searchPage: 1,
          searchQuery: cleanQ,
          searchOverview: undefined,
          searchResults: undefined,
          searchImages: undefined,
          searchVideos: undefined,
          searchNews: undefined,
          searchError: undefined,
          isLoading: true,
          history: nextHistory,
          historyIndex: nextIdx,
        };
      });

      const timeoutId = window.setTimeout(() => controller.abort(), 7500);
      try {
        const res = await fetch(`/api/browser/search?q=${encodeURIComponent(cleanQ)}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          overview?: string;
          results?: SearchResult[];
          images?: ImageResult[];
          videos?: VideoResult[];
          news?: NewsResult[];
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Google search request failed.');
        }
        if (controller.signal.aborted) return;
        const results = Array.isArray(data.results) ? data.results : [];
        const images = Array.isArray(data.images) ? data.images : [];
        const videos = Array.isArray(data.videos) ? data.videos : [];
        const news = Array.isArray(data.news) ? data.news : [];
        const overview = data.overview || undefined;

        if (
          results.length > 0 ||
          images.length > 0 ||
          videos.length > 0 ||
          news.length > 0
        ) {
          if (searchCacheRef.current.size > 100) {
            const firstKey = searchCacheRef.current.keys().next().value;
            if (firstKey !== undefined) searchCacheRef.current.delete(firstKey);
          }
          searchCacheRef.current.set(cacheKey, { overview, results, images, videos, news });
        }
        updateTab(tabId, (t) => {
          const updatedHistory = t.history.map((entry, idx) =>
            idx === t.historyIndex && entry.mode === 'search' && entry.query === cleanQ
              ? {
                  ...entry,
                  searchOverview: overview,
                  searchResults: results,
                  searchImages: images,
                  searchVideos: videos,
                  searchNews: news,
                }
              : entry
          );
          return {
            ...t,
            isLoading: false,
            searchOverview: overview,
            searchResults: results,
            searchImages: images,
            searchVideos: videos,
            searchNews: news,
            searchError:
              results.length === 0 &&
              images.length === 0 &&
              videos.length === 0 &&
              news.length === 0
                ? 'No Google results found for this search.'
                : undefined,
            history: updatedHistory,
          };
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        updateTab(tabId, (t) => ({
          ...t,
          isLoading: false,
          searchResults: [],
          searchImages: [],
          searchVideos: [],
          searchNews: [],
          searchError: err instanceof Error ? err.message : 'Unable to reach Google Search.',
        }));
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [activeTabId, updateTab]
  );

  const openWebUrl = useCallback(
    (tabId: string, rawUrl: string, recordHistory = true, customTitle?: string) => {
      const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
      const title = customTitle?.trim() || getHostname(normalized);
      setSuggestions([]);
      setShowSuggestions(false);
      if (tabId === activeTabId) {
        setAddressInput(normalized);
      }

      if (frameLoadSafetyRef.current) window.clearTimeout(frameLoadSafetyRef.current);

      const historyEntry: TabHistoryEntry = {
        mode: 'web',
        title,
        url: normalized,
      };

      const targetTab = tabs.find((t) => t.id === tabId);
      const isEmbeddableVideo = Boolean(toYouTubeEmbedUrl(normalized));
      const keepReader = targetTab?.webViewMode === 'reader' && !isEmbeddableVideo;

      updateTab(tabId, (t) => {
        const nextHistory = recordHistory
          ? [...t.history.slice(0, t.historyIndex + 1), historyEntry]
          : t.history;
        const nextIdx = recordHistory ? nextHistory.length - 1 : t.historyIndex;
        return {
          ...t,
          title,
          url: normalized,
          mode: 'web',
          webViewMode: keepReader ? 'reader' : 'proxied',
          frameReloadKey: t.frameReloadKey + 1,
          isLoading: !keepReader,
          readerData: null,
          readerError: null,
          history: nextHistory,
          historyIndex: nextIdx,
        };
      });

      if (keepReader) {
        void loadReaderForTab(tabId, normalized);
      } else {
        frameLoadSafetyRef.current = window.setTimeout(() => {
          updateTab(tabId, (t) => (t.url === normalized ? { ...t, isLoading: false } : t));
        }, 12500);
      }
    },
    [activeTabId, loadReaderForTab, tabs, updateTab]
  );

  const navigateToInput = useCallback(
    (raw: string, tabId = activeTab.id) => {
      const trimmed = raw.trim();
      setSuggestions([]);
      setShowSuggestions(false);

      if (!trimmed) {
        const entry: TabHistoryEntry = {
          mode: 'home',
          title: 'Google',
          url: '',
          searchCategory: 'all',
        };
        updateTab(tabId, (t) => ({
          ...t,
          title: 'Google',
          url: '',
          mode: 'home',
          searchCategory: 'all',
          searchQuery: undefined,
          searchOverview: undefined,
          searchResults: undefined,
          searchImages: undefined,
          searchVideos: undefined,
          searchNews: undefined,
          searchError: undefined,
          isLoading: false,
          history: [...t.history.slice(0, t.historyIndex + 1), entry],
          historyIndex: t.historyIndex + 1,
        }));
        if (tabId === activeTabId) {
          setAddressInput('');
          window.requestAnimationFrame(() => homeInputRef.current?.focus());
        }
        return;
      }

      const looksLikeUrl =
        /^https?:\/\//i.test(trimmed) ||
        (!trimmed.includes(' ') && /\.[a-z]{2,}(?:\/|$|\?)/i.test(trimmed));

      if (looksLikeUrl) {
        openWebUrl(tabId, trimmed, true);
      } else {
        void executeSearch(tabId, trimmed, true);
      }
    },
    [activeTab.id, activeTabId, executeSearch, openWebUrl, updateTab]
  );

  const handleImFeelingLucky = useCallback(
    async (query?: string) => {
      const cleanQ = (query || addressInput).trim();
      if (!cleanQ) {
        openWebUrl(activeTab.id, 'https://doodles.google/', true, 'Google Doodles');
        return;
      }
      try {
        const res = await fetch(`/api/browser/search?q=${encodeURIComponent(cleanQ)}`);
        const data = (await res.json()) as { results?: SearchResult[] };
        if (data.results && data.results.length > 0 && data.results[0].url) {
          openWebUrl(activeTab.id, data.results[0].url, true, data.results[0].title);
          return;
        }
      } catch {
        // fallback
      }
      void executeSearch(activeTab.id, cleanQ, true);
    },
    [activeTab.id, addressInput, executeSearch, openWebUrl]
  );

  // Initial URL / query passed by OS launcher or external trigger
  useEffect(() => {
    if (initialUrl && appliedInitialRef.current !== initialUrl) {
      appliedInitialRef.current = initialUrl;
      navigateToInput(initialUrl, tabs[0].id);
    }
  }, [initialUrl, navigateToInput, tabs]);

  // Listen for link navigation & metadata from sandboxed proxied pages
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const payload = event.data as
        | { type?: string; url?: string; title?: string }
        | null
        | undefined;
      if (!payload || typeof payload !== 'object') return;
      if (
        payload.type === 'saffonixos-browser-nav' &&
        typeof payload.url === 'string' &&
        /^https?:\/\//i.test(payload.url)
      ) {
        openWebUrl(activeTab.id, payload.url, true);
      } else if (
        payload.type === 'saffonixos-browser-reader' &&
        typeof payload.url === 'string' &&
        /^https?:\/\//i.test(payload.url)
      ) {
        updateTab(activeTab.id, (t) => ({ ...t, webViewMode: 'reader', isLoading: false }));
        void loadReaderForTab(activeTab.id, payload.url);
      } else if (
        payload.type === 'saffonixos-browser-meta' &&
        typeof payload.url === 'string'
      ) {
        const cleanTitle =
          typeof payload.title === 'string' ? payload.title.trim().slice(0, 48) : '';
        const normPayload = payload.url.replace(/\/+$/, '');
        updateTab(activeTab.id, (t) =>
          t.mode === 'web' && t.url.replace(/\/+$/, '') === normPayload
            ? {
                ...t,
                title: cleanTitle || t.title,
                isLoading: false,
                history: cleanTitle
                  ? t.history.map((h, i) =>
                      i === t.historyIndex && h.url.replace(/\/+$/, '') === normPayload
                        ? { ...h, title: cleanTitle }
                        : h
                    )
                  : t.history,
              }
            : t
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeTab.id, loadReaderForTab, openWebUrl, updateTab]);

  useEffect(() => {
    return () => {
      if (suggestTimerRef.current) window.clearTimeout(suggestTimerRef.current);
      if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current);
      if (frameLoadSafetyRef.current) window.clearTimeout(frameLoadSafetyRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      searchAbortRef.current?.abort();
      suggestAbortRef.current?.abort();
    };
  }, []);

  const fetchSuggestions = (val: string) => {
    if (suggestTimerRef.current) window.clearTimeout(suggestTimerRef.current);
    suggestAbortRef.current?.abort();

    const trimmed = val.trim();
    if (
      !trimmed ||
      /^https?:\/\//i.test(trimmed) ||
      (!trimmed.includes(' ') && /\.[a-z]{2,}/i.test(trimmed))
    ) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }

    const cacheKey = trimmed.toLowerCase();
    const cached = suggestCacheRef.current.get(cacheKey);
    if (cached) {
      setSuggestions(cached);
      setActiveSuggestionIdx(-1);
      setShowSuggestions(cached.length > 0);
      return;
    }

    suggestTimerRef.current = window.setTimeout(async () => {
      const controller = new AbortController();
      suggestAbortRef.current = controller;
      try {
        const res = await fetch(`/api/browser/suggest?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as { suggestions?: string[] };
        if (controller.signal.aborted) return;
        const list = Array.isArray(data.suggestions) ? data.suggestions : [];
        if (suggestCacheRef.current.size > 150) {
          const firstKey = suggestCacheRef.current.keys().next().value;
          if (firstKey !== undefined) suggestCacheRef.current.delete(firstKey);
        }
        suggestCacheRef.current.set(cacheKey, list);
        if (list.length > 0) {
          setSuggestions(list);
          setActiveSuggestionIdx(-1);
          setShowSuggestions(true);
        } else {
          setSuggestions([]);
          setShowSuggestions(false);
        }
      } catch {
        // Aborted or network
      }
    }, 65);
  };

  const canGoBack = activeTab.historyIndex > 0;
  const canGoForward = activeTab.historyIndex < activeTab.history.length - 1;

  const restoreHistoryEntry = (tab: BrowserTab, nextIndex: number) => {
    const entry = tab.history[nextIndex];
    if (!entry) return;
    setSuggestions([]);
    setShowSuggestions(false);

    if (entry.mode === 'home') {
      updateTab(tab.id, (t) => ({
        ...t,
        mode: 'home',
        title: 'Google',
        url: '',
        searchCategory: 'all',
        searchQuery: undefined,
        searchOverview: undefined,
        searchResults: undefined,
        searchImages: undefined,
        searchVideos: undefined,
        searchNews: undefined,
        searchError: undefined,
        isLoading: false,
        historyIndex: nextIndex,
      }));
      setAddressInput('');
      return;
    }

    if (entry.mode === 'search' && entry.query) {
      setAddressInput(entry.query);
      if (entry.searchResults) {
        updateTab(tab.id, (t) => ({
          ...t,
          mode: 'search',
          title: entry.title,
          url: '',
          searchCategory: entry.searchCategory || 'all',
          searchQuery: entry.query,
          searchOverview: entry.searchOverview,
          searchResults: entry.searchResults,
          searchImages: entry.searchImages,
          searchVideos: entry.searchVideos,
          searchNews: entry.searchNews,
          searchError:
            entry.searchResults?.length === 0 &&
            (entry.searchImages?.length ?? 0) === 0 &&
            (entry.searchVideos?.length ?? 0) === 0 &&
            (entry.searchNews?.length ?? 0) === 0
              ? 'No Google results found.'
              : undefined,
          isLoading: false,
          historyIndex: nextIndex,
        }));
      } else {
        updateTab(tab.id, (t) => ({
          ...t,
          historyIndex: nextIndex,
        }));
        void executeSearch(tab.id, entry.query, false, false, entry.searchCategory || 'all');
      }
      return;
    }

    if (entry.mode === 'web' && entry.url) {
      setAddressInput(entry.url);
      updateTab(tab.id, (t) => ({
        ...t,
        mode: 'web',
        title: entry.title,
        url: entry.url,
        frameReloadKey: t.frameReloadKey + 1,
        isLoading: tab.webViewMode !== 'reader',
        readerData: entry.readerData ?? null,
        readerError: null,
        historyIndex: nextIndex,
      }));
      if (tab.webViewMode === 'reader' && !entry.readerData) {
        void loadReaderForTab(tab.id, entry.url);
      }
    }
  };

  const handleBack = () => {
    if (!canGoBack) return;
    restoreHistoryEntry(activeTab, activeTab.historyIndex - 1);
  };

  const handleForward = () => {
    if (!canGoForward) return;
    restoreHistoryEntry(activeTab, activeTab.historyIndex + 1);
  };

  const handleReload = () => {
    if (activeTab.mode === 'search' && activeTab.searchQuery) {
      void executeSearch(
        activeTab.id,
        activeTab.searchQuery,
        false,
        true,
        activeTab.searchCategory
      );
    } else if (activeTab.mode === 'web' && activeTab.url) {
      if (activeTab.webViewMode === 'reader') {
        void loadReaderForTab(activeTab.id, activeTab.url);
      } else {
        updateTab(activeTab.id, (t) => ({
          ...t,
          isLoading: true,
          frameReloadKey: t.frameReloadKey + 1,
        }));
      }
    }
  };

  const handleAddTab = () => {
    const next = createEmptyTab();
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
    setAddressInput('');
    setSuggestions([]);
    setShowSuggestions(false);
    window.requestAnimationFrame(() => homeInputRef.current?.focus());
  };

  const handleCloseTab = (id: string) => {
    if (tabs.length === 1) {
      const fresh = createEmptyTab();
      setTabs([fresh]);
      setActiveTabId(fresh.id);
      setAddressInput('');
      setSuggestions([]);
      setShowSuggestions(false);
      window.requestAnimationFrame(() => homeInputRef.current?.focus());
      return;
    }
    const idx = tabs.findIndex((t) => t.id === id);
    const filtered = tabs.filter((t) => t.id !== id);
    setTabs(filtered);
    if (activeTabId === id) {
      const nextTab = filtered[Math.max(0, idx - 1)];
      setActiveTabId(nextTab.id);
      setAddressInput(
        nextTab.mode === 'home'
          ? ''
          : nextTab.mode === 'search'
            ? nextTab.searchQuery ?? ''
            : nextTab.url
      );
    }
  };

  const handleClearSession = () => {
    const fresh = createEmptyTab();
    setTabs([fresh]);
    setActiveTabId(fresh.id);
    setAddressInput('');
    setSuggestions([]);
    setShowSuggestions(false);
    flashToast('Session cleared');
    window.requestAnimationFrame(() => homeInputRef.current?.focus());
  };

  const handleCopyAddress = async () => {
    const textToCopy =
      activeTab.mode === 'web'
        ? activeTab.url
        : activeTab.mode === 'search' && activeTab.searchQuery
          ? activeTab.searchQuery
          : '';
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1600);
    } catch {
      flashToast('Clipboard unavailable');
    }
  };

  const handleSwitchWebViewMode = (nextMode: 'proxied' | 'reader') => {
    updateTab(activeTab.id, (t) => ({ ...t, webViewMode: nextMode }));
    if (
      nextMode === 'reader' &&
      activeTab.mode === 'web' &&
      activeTab.url &&
      !activeTab.readerData &&
      !activeTab.readerLoading
    ) {
      void loadReaderForTab(activeTab.id, activeTab.url);
    }
  };

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (showSuggestions && activeSuggestionIdx >= 0 && suggestions[activeSuggestionIdx]) {
      void executeSearch(activeTab.id, suggestions[activeSuggestionIdx], true);
      return;
    }
    navigateToInput(addressInput);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestions || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      setShowSuggestions(false);
    }
  };

  const handleContainerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      addressInputRef.current?.focus();
      addressInputRef.current?.select();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 't') {
      e.preventDefault();
      handleAddTab();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      handleCloseTab(activeTab.id);
    } else if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      handleBack();
    } else if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      handleForward();
    }
  };

  const setCategory = (cat: SearchCategory) => {
    updateTab(activeTab.id, (t) => ({ ...t, searchCategory: cat }));
  };

  const setPage = (p: number) => {
    updateTab(activeTab.id, (t) => ({ ...t, searchPage: p }));
    const container = document.getElementById('google-results-scroll-container');
    if (container) container.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const googleAppsList = [
    { name: 'Search', icon: '🔍', url: 'https://www.google.com' },
    { name: 'Maps', icon: '📍', url: 'https://maps.google.com' },
    { name: 'YouTube', icon: '▶️', url: 'https://www.youtube.com' },
    { name: 'News', icon: '📰', url: 'https://news.google.com' },
    { name: 'Gmail', icon: '✉️', url: 'https://mail.google.com' },
    { name: 'Drive', icon: '📁', url: 'https://drive.google.com' },
    { name: 'Translate', icon: '🌐', url: 'https://translate.google.com' },
    { name: 'Photos', icon: '🖼️', url: 'https://photos.google.com' },
    { name: 'Wikipedia', icon: '📚', url: 'https://www.wikipedia.org' },
  ];

  const quickShortcuts = [
    { title: 'Google', icon: <GoogleGIcon className="w-5 h-5" />, url: '' },
    {
      title: 'YouTube',
      icon: (
        <span className="w-7 h-7 rounded-full bg-red-600 flex items-center justify-center text-white">
          <Play size={14} className="fill-current ml-0.5" />
        </span>
      ),
      url: 'https://www.youtube.com',
    },
    {
      title: 'Wikipedia',
      icon: (
        <span className="w-7 h-7 rounded-full bg-zinc-200 dark:bg-zinc-700 flex items-center justify-center text-zinc-800 dark:text-zinc-100 font-serif font-bold text-sm">
          W
        </span>
      ),
      url: 'https://www.wikipedia.org',
    },
    {
      title: 'GitHub',
      icon: (
        <span className="w-7 h-7 rounded-full bg-zinc-900 text-white flex items-center justify-center font-bold text-xs">
          GH
        </span>
      ),
      url: 'https://github.com',
    },
    {
      title: 'Reddit',
      icon: (
        <span className="w-7 h-7 rounded-full bg-[#FF4500] text-white flex items-center justify-center font-bold text-xs">
          r/
        </span>
      ),
      url: 'https://www.reddit.com',
    },
    {
      title: 'News',
      icon: (
        <span className="w-7 h-7 rounded-full bg-[#1a73e8] text-white flex items-center justify-center">
          <Newspaper size={14} />
        </span>
      ),
      url: 'https://news.google.com',
    },
  ];

  const relatedSearches = useMemo(() => {
    if (!activeTab.searchQuery) return [];
    const q = activeTab.searchQuery;
    return [
      `${q} official website`,
      `${q} latest updates`,
      `${q} wikipedia`,
      `${q} overview`,
      `${q} download`,
      `${q} news today`,
    ];
  }, [activeTab.searchQuery]);

  const boxyBtnBase =
    'rounded-[2px] border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:border-amber-500/80 dark:hover:border-amber-400/80 text-zinc-800 dark:text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] active:translate-y-[0.5px] transition-all duration-100 cursor-pointer shrink-0 flex items-center justify-center whitespace-nowrap';

  return (
    <div
      onKeyDown={handleContainerKeyDown}
      className="h-full flex flex-col bg-[#ffffff] dark:bg-[#202124] text-[#202124] dark:text-[#e8eaed] overflow-hidden select-none font-sans"
    >
      {/* Row 1: Sharp Boxy Tab Strip (32px) */}
      <div className="h-8 px-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 flex items-center justify-between gap-1 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto min-w-0 flex-1 py-0.5">
          {tabs.map((tab) => {
            const isCurrent = tab.id === activeTab.id;
            return (
              <div
                key={tab.id}
                onClick={() => {
                  setActiveTabId(tab.id);
                  setAddressInput(
                    tab.mode === 'home'
                      ? ''
                      : tab.mode === 'search'
                        ? tab.searchQuery ?? ''
                        : tab.url
                  );
                  setShowSuggestions(false);
                }}
                className={`h-6 px-2 min-w-[92px] max-w-[172px] flex items-center justify-between gap-1.5 border rounded-[2px] text-[11px] cursor-pointer transition-colors duration-100 shrink-0 ${
                  isCurrent
                    ? 'bg-white dark:bg-[#202124] border-zinc-300 dark:border-zinc-700 border-t-2 border-t-[#4285F4] text-zinc-900 dark:text-zinc-100 font-semibold shadow-xs'
                    : 'bg-zinc-200/70 dark:bg-zinc-900/60 border-zinc-300/80 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate min-w-0">
                  {tab.mode === 'web' ? (
                    <Lock size={10} className="text-emerald-500 shrink-0" />
                  ) : tab.mode === 'search' ? (
                    <GoogleGIcon className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <GoogleGIcon className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{tab.title}</span>
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseTab(tab.id);
                  }}
                  aria-label="Close tab"
                  className="w-4 h-4 flex items-center justify-center rounded-[1px] hover:text-red-500 hover:bg-red-500/10 shrink-0 cursor-pointer"
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={handleAddTab}
            title="New Tab"
            aria-label="New Tab"
            className={`${boxyBtnBase} w-6 h-6 text-zinc-600 dark:text-zinc-300`}
          >
            <Plus size={12} />
          </button>
        </div>

        <button
          type="button"
          onClick={handleClearSession}
          title="Clear All Tabs"
          aria-label="Clear All Tabs"
          className="h-6 px-2 rounded-[2px] border border-zinc-300 dark:border-zinc-700 bg-zinc-900 dark:bg-zinc-800 hover:bg-red-600 hover:border-red-500 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
        >
          <Flame size={11} className="text-amber-400" />
          <span className="hidden @sm:inline">Clear</span>
        </button>
      </div>

      {/* Row 2: Omnibox Navigation Strip (38px) */}
      <div className="h-[38px] px-1.5 @sm:px-2 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#202124] flex items-center gap-1.5 shrink-0 relative z-30">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleBack}
            disabled={!canGoBack}
            aria-label="Back"
            title="Back"
            className={`${boxyBtnBase} w-7 h-7 disabled:opacity-35 disabled:pointer-events-none`}
          >
            <ArrowLeft size={13} />
          </button>
          <button
            type="button"
            onClick={handleForward}
            disabled={!canGoForward}
            aria-label="Forward"
            title="Forward"
            className={`${boxyBtnBase} w-7 h-7 disabled:opacity-35 disabled:pointer-events-none`}
          >
            <ArrowRight size={13} />
          </button>
          <button
            type="button"
            onClick={handleReload}
            disabled={activeTab.mode === 'home'}
            aria-label="Reload"
            title="Reload"
            className={`${boxyBtnBase} w-7 h-7 disabled:opacity-35 disabled:pointer-events-none`}
          >
            <RotateCw
              size={12}
              className={activeTab.isLoading ? 'animate-spin text-[#4285F4]' : ''}
            />
          </button>
          <button
            type="button"
            onClick={() => navigateToInput('')}
            aria-label="Google Home"
            title="Google Home"
            className={`${boxyBtnBase} w-7 h-7`}
          >
            <Home size={12} />
          </button>
        </div>

        {/* Omnibox input */}
        <form
          onSubmit={handleAddressSubmit}
          className="flex-1 flex items-center gap-1 min-w-0 relative"
        >
          <div className="flex-1 h-7 flex items-center border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 rounded-full px-2.5 focus-within:border-[#4285F4] focus-within:ring-1 focus-within:ring-[#4285F4]/40 min-w-0 transition-all">
            {activeTab.mode === 'web' ? (
              <Lock size={11} className="text-emerald-500 mr-2 shrink-0" />
            ) : (
              <GoogleGIcon className="w-3.5 h-3.5 mr-2 shrink-0" />
            )}
            <input
              ref={addressInputRef}
              type="text"
              value={addressInput}
              onChange={(e) => {
                setAddressInput(e.target.value);
                fetchSuggestions(e.target.value);
              }}
              onKeyDown={handleInputKeyDown}
              onFocus={(e) => {
                e.currentTarget.select();
                if (suggestions.length > 0) setShowSuggestions(true);
              }}
              onBlur={() => {
                window.setTimeout(() => setShowSuggestions(false), 140);
              }}
              placeholder="Search Google or type a URL"
              className="flex-1 text-xs bg-transparent focus:outline-none min-w-0 select-text"
            />
            {addressInput && (
              <button
                type="button"
                onClick={() => {
                  setAddressInput('');
                  setSuggestions([]);
                  setShowSuggestions(false);
                  addressInputRef.current?.focus();
                }}
                aria-label="Clear input"
                className="w-4 h-4 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
              >
                <X size={11} />
              </button>
            )}
          </div>

          <button
            type="submit"
            title="Google Search"
            className="h-7 px-3 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 shadow-xs active:scale-95 transition-all"
          >
            <Search size={11} />
            <span className="hidden @sm:inline">Search</span>
          </button>

          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-8 bg-white dark:bg-[#303134] border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-xl z-50 overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800">
              {suggestions.map((s, idx) => (
                <button
                  key={s}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    void executeSearch(activeTab.id, s, true);
                  }}
                  className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2 cursor-pointer ${
                    idx === activeSuggestionIdx
                      ? 'bg-zinc-100 dark:bg-zinc-700 text-[#1a73e8] dark:text-[#8ab4f8]'
                      : 'hover:bg-zinc-50 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Search size={11} className="text-zinc-400 shrink-0" />
                  <span className="truncate">{s}</span>
                </button>
              ))}
            </div>
          )}
        </form>

        {/* Right utility buttons */}
        <div className="flex items-center gap-1 shrink-0">
          {activeTab.mode === 'web' && (
            <>
              <button
                type="button"
                onClick={() => handleSwitchWebViewMode('proxied')}
                title="Live Web Page View"
                className={`h-7 px-2 rounded-[2px] border text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  activeTab.webViewMode === 'proxied'
                    ? 'bg-[#1a73e8] text-white border-[#1a73e8]'
                    : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700 hover:border-[#1a73e8]'
                }`}
              >
                Web
              </button>
              <button
                type="button"
                onClick={() => handleSwitchWebViewMode('reader')}
                title="Clean Reader View"
                className={`h-7 px-2 rounded-[2px] border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  activeTab.webViewMode === 'reader'
                    ? 'bg-[#1a73e8] text-white border-[#1a73e8]'
                    : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700 hover:border-[#1a73e8]'
                }`}
              >
                <BookOpen size={11} />
                <span className="hidden @md:inline">Reader</span>
              </button>
            </>
          )}

          {(activeTab.mode === 'web' || activeTab.mode === 'search') && (
            <button
              type="button"
              onClick={() => void handleCopyAddress()}
              title={copiedUrl ? 'Copied' : 'Copy URL or Query'}
              aria-label="Copy URL or Query"
              className={`${boxyBtnBase} w-7 h-7`}
            >
              {copiedUrl ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
            </button>
          )}

          {activeTab.mode === 'web' && activeTab.url && (
            <a
              href={activeTab.url}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in External Browser"
              aria-label="Open in External Browser"
              className={`${boxyBtnBase} w-7 h-7`}
            >
              <ExternalLink size={12} />
            </a>
          )}
        </div>
      </div>

      {/* Main Viewport */}
      <div
        className={`flex-1 min-h-0 relative flex flex-col bg-white dark:bg-[#202124] ${
          activeTab.mode === 'web' && activeTab.webViewMode === 'proxied'
            ? 'overflow-hidden'
            : 'overflow-y-auto'
        }`}
      >
        {sessionToast && (
          <div className="anim-120-pop absolute top-2.5 right-2.5 z-40 px-3 py-1.5 bg-zinc-900 text-amber-400 border border-amber-500/70 text-[11px] font-semibold rounded-[2px] shadow-lg">
            {sessionToast}
          </div>
        )}

        {/* 1. ORIGINAL GOOGLE HOME / NEW TAB FRAMEWORK */}
        {activeTab.mode === 'home' && (
          <div className="flex-1 flex flex-col justify-between min-h-full">
            {/* Top Google Header bar */}
            <div className="h-14 px-4 @sm:px-6 flex items-center justify-end gap-3 text-[13px] text-zinc-700 dark:text-zinc-300 shrink-0 relative">
              <button
                type="button"
                onClick={() => openWebUrl(activeTab.id, 'https://mail.google.com', true, 'Gmail')}
                className="hover:underline cursor-pointer"
              >
                Gmail
              </button>
              <button
                type="button"
                onClick={() =>
                  openWebUrl(activeTab.id, 'https://images.google.com', true, 'Google Images')
                }
                className="hover:underline cursor-pointer"
              >
                Images
              </button>

              {/* Google 9-dots App Grid button */}
              <button
                type="button"
                onClick={() => setShowAppsMenu((prev) => !prev)}
                title="Google apps"
                aria-label="Google apps"
                className="w-8 h-8 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Grid size={16} />
              </button>

              {showAppsMenu && (
                <div className="absolute right-4 top-12 w-64 p-3 bg-white dark:bg-[#303134] border border-zinc-200 dark:border-zinc-700 rounded-2xl shadow-2xl z-50 grid grid-cols-3 gap-2">
                  {googleAppsList.map((app) => (
                    <button
                      key={app.name}
                      type="button"
                      onClick={() => {
                        setShowAppsMenu(false);
                        openWebUrl(activeTab.id, app.url, true, app.name);
                      }}
                      className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-700/60 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors"
                    >
                      <span className="text-xl">{app.icon}</span>
                      <span className="text-[11px] font-medium text-zinc-700 dark:text-zinc-200">
                        {app.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Sign in button */}
              <button
                type="button"
                onClick={() =>
                  openWebUrl(
                    activeTab.id,
                    'https://accounts.google.com',
                    true,
                    'Google Accounts'
                  )
                }
                className="h-8 px-4 rounded-full bg-[#1a73e8] hover:bg-[#1557b0] text-white font-medium text-xs shadow-xs cursor-pointer transition-all"
              >
                Sign in
              </button>
            </div>

            {/* Centered Google Search Hero */}
            <div className="flex-1 flex flex-col items-center justify-center px-4 -mt-10">
              <div className="w-full max-w-[584px] flex flex-col items-center space-y-7">
                {/* Authentic Google Logo */}
                <div className="cursor-pointer" onClick={() => navigateToInput('')}>
                  <GoogleLogo className="h-16 @sm:h-20 drop-shadow-xs" />
                </div>

                {/* Google Search pill box */}
                <div className="w-full relative">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      navigateToInput(addressInput);
                    }}
                    className="w-full h-11 @sm:h-12 px-4 rounded-full border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#202124] shadow-[0_1px_6px_rgba(32,33,36,0.28)] dark:shadow-[0_1px_6px_rgba(0,0,0,0.6)] hover:shadow-[0_1px_8px_rgba(32,33,36,0.36)] focus-within:shadow-[0_1px_8px_rgba(32,33,36,0.36)] flex items-center gap-3 transition-shadow"
                  >
                    <Search size={16} className="text-zinc-400 shrink-0" />
                    <input
                      ref={homeInputRef}
                      autoFocus
                      type="text"
                      value={addressInput}
                      onChange={(e) => {
                        setAddressInput(e.target.value);
                        fetchSuggestions(e.target.value);
                      }}
                      placeholder="Search Google or type a URL"
                      className="flex-1 text-sm bg-transparent focus:outline-none min-w-0 select-text text-zinc-900 dark:text-zinc-100"
                    />
                    {addressInput && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddressInput('');
                          setSuggestions([]);
                          setShowSuggestions(false);
                          homeInputRef.current?.focus();
                        }}
                        aria-label="Clear search"
                        className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      title="Search by voice"
                      onClick={() => flashToast('Voice search ready')}
                      className="p-1 cursor-pointer hover:opacity-80"
                    >
                      <GoogleMicIcon className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      title="Search by image"
                      onClick={() => flashToast('Google Lens ready')}
                      className="p-1 cursor-pointer hover:opacity-80"
                    >
                      <GoogleLensIcon className="w-4 h-4" />
                    </button>
                  </form>

                  {/* Suggestions dropdown on Home */}
                  {showSuggestions && suggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-14 bg-white dark:bg-[#303134] border border-zinc-200 dark:border-zinc-700 rounded-2xl shadow-2xl z-50 overflow-hidden divide-y divide-zinc-100 dark:divide-zinc-800">
                      {suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            void executeSearch(activeTab.id, s, true);
                          }}
                          className="w-full px-4 py-2.5 text-left text-xs flex items-center gap-3 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Search size={13} className="text-zinc-400 shrink-0" />
                          <span className="truncate">{s}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Classic Google Action Buttons */}
                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => navigateToInput(addressInput)}
                    className="h-9 px-4 rounded-[4px] bg-[#f8f9fa] dark:bg-[#303134] hover:border-zinc-300 dark:hover:border-zinc-600 border border-transparent text-[13px] text-zinc-800 dark:text-zinc-200 cursor-pointer transition-all"
                  >
                    Google Search
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleImFeelingLucky()}
                    className="h-9 px-4 rounded-[4px] bg-[#f8f9fa] dark:bg-[#303134] hover:border-zinc-300 dark:hover:border-zinc-600 border border-transparent text-[13px] text-zinc-800 dark:text-zinc-200 cursor-pointer transition-all"
                  >
                    I&apos;m Feeling Lucky
                  </button>
                </div>

                {/* Google offered in language bar */}
                <div className="text-xs text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5 flex-wrap justify-center pt-2">
                  <span>Google offered in:</span>
                  <button
                    type="button"
                    onClick={() => setAddressInput('Google en Español')}
                    className="text-[#1a0dab] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                  >
                    Español
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddressInput('Google en Français')}
                    className="text-[#1a0dab] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                  >
                    Français
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddressInput('Google auf Deutsch')}
                    className="text-[#1a0dab] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                  >
                    Deutsch
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddressInput('Google 日本語')}
                    className="text-[#1a0dab] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                  >
                    日本語
                  </button>
                </div>

                {/* Quick Shortcut Tiles */}
                <div className="grid grid-cols-3 @sm:grid-cols-6 gap-3 pt-4 w-full">
                  {quickShortcuts.map((sc) => (
                    <button
                      key={sc.title}
                      type="button"
                      onClick={() => {
                        if (sc.url) openWebUrl(activeTab.id, sc.url, true, sc.title);
                        else navigateToInput('');
                      }}
                      className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800/80 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all group"
                    >
                      <div className="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-800 group-hover:scale-105 flex items-center justify-center transition-transform">
                        {sc.icon}
                      </div>
                      <span className="text-[11px] text-zinc-700 dark:text-zinc-300 font-medium truncate max-w-full">
                        {sc.title}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Authentic Google Footer */}
            <div className="border-t border-zinc-200 dark:border-zinc-800 bg-[#f2f2f2] dark:bg-[#171717] text-xs text-zinc-600 dark:text-zinc-400 shrink-0">
              <div className="px-6 py-2.5 border-b border-zinc-200 dark:border-zinc-800 text-[13px]">
                United States · From your IP address · Update location
              </div>
              <div className="px-6 py-2.5 flex flex-wrap items-center justify-between gap-4 text-[12px]">
                <div className="flex items-center gap-4">
                  <span className="hover:underline cursor-pointer">About</span>
                  <span className="hover:underline cursor-pointer">Advertising</span>
                  <span className="hover:underline cursor-pointer">Business</span>
                  <span className="hover:underline cursor-pointer">How Search works</span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="hover:underline cursor-pointer">Privacy</span>
                  <span className="hover:underline cursor-pointer">Terms</span>
                  <span className="hover:underline cursor-pointer">Settings</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. ORIGINAL GOOGLE SEARCH RESULTS FRAMEWORK */}
        {activeTab.mode === 'search' && (
          <div
            id="google-results-scroll-container"
            className="flex-1 overflow-y-auto min-h-0 flex flex-col justify-between"
          >
            <div>
              {/* Sticky Google Header & Category Navigation */}
              <div className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#202124] px-4 @sm:px-8 pt-3 shrink-0">
                <div className="max-w-5xl flex flex-col space-y-3">
                  {/* Top line: Google Logo + Search Pill */}
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => navigateToInput('')}
                      className="cursor-pointer shrink-0 hidden @sm:block"
                    >
                      <GoogleLogo className="h-8" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateToInput('')}
                      className="cursor-pointer shrink-0 @sm:hidden"
                    >
                      <GoogleGIcon className="w-6 h-6" />
                    </button>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        navigateToInput(addressInput);
                      }}
                      className="flex-1 max-w-2xl h-10 px-4 rounded-full border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#202124] shadow-[0_1px_4px_rgba(32,33,36,0.18)] dark:shadow-[0_1px_4px_rgba(0,0,0,0.5)] flex items-center gap-2.5"
                    >
                      <input
                        type="text"
                        value={addressInput}
                        onChange={(e) => setAddressInput(e.target.value)}
                        placeholder="Search Google"
                        className="flex-1 text-xs @sm:text-sm bg-transparent focus:outline-none min-w-0 select-text text-zinc-900 dark:text-zinc-100"
                      />
                      {addressInput && (
                        <button
                          type="button"
                          onClick={() => setAddressInput('')}
                          className="text-zinc-400 hover:text-zinc-700 cursor-pointer"
                        >
                          <X size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => flashToast('Voice search')}
                        className="cursor-pointer"
                      >
                        <GoogleMicIcon className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => flashToast('Google Lens')}
                        className="cursor-pointer"
                      >
                        <GoogleLensIcon className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="submit"
                        className="p-1 text-[#1a73e8] hover:opacity-80 cursor-pointer shrink-0"
                      >
                        <Search size={14} />
                      </button>
                    </form>
                  </div>

                  {/* Category Navigation Tabs */}
                  <div className="flex items-center gap-5 text-xs font-medium overflow-x-auto text-zinc-600 dark:text-zinc-400 pt-1">
                    <button
                      type="button"
                      onClick={() => setCategory('all')}
                      className={`pb-2.5 flex items-center gap-1.5 border-b-2 cursor-pointer transition-colors shrink-0 ${
                        activeTab.searchCategory === 'all'
                          ? 'border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-semibold'
                          : 'border-transparent hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <Search size={13} />
                      <span>All</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCategory('images')}
                      className={`pb-2.5 flex items-center gap-1.5 border-b-2 cursor-pointer transition-colors shrink-0 ${
                        activeTab.searchCategory === 'images'
                          ? 'border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-semibold'
                          : 'border-transparent hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <ImageIcon size={13} />
                      <span>Images</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCategory('videos')}
                      className={`pb-2.5 flex items-center gap-1.5 border-b-2 cursor-pointer transition-colors shrink-0 ${
                        activeTab.searchCategory === 'videos'
                          ? 'border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-semibold'
                          : 'border-transparent hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <Video size={13} />
                      <span>Videos</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCategory('news')}
                      className={`pb-2.5 flex items-center gap-1.5 border-b-2 cursor-pointer transition-colors shrink-0 ${
                        activeTab.searchCategory === 'news'
                          ? 'border-[#1a73e8] text-[#1a73e8] dark:text-[#8ab4f8] font-semibold'
                          : 'border-transparent hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      <Newspaper size={13} />
                      <span>News</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCategory('all')}
                      className="pb-2.5 flex items-center gap-1.5 border-b-2 border-transparent hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer shrink-0"
                    >
                      <Globe size={13} />
                      <span>Web</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Main Results Body */}
              <div className="max-w-4xl px-4 @sm:px-8 py-3 space-y-5">
                {/* Results Stat Line */}
                <div className="text-[12px] text-zinc-500 dark:text-zinc-400">
                  {activeTab.isLoading ? (
                    <div className="flex items-center gap-2">
                      <div className="w-3.5 h-3.5 border-2 border-[#1a73e8] border-t-transparent rounded-full animate-spin" />
                      <span>Searching Google...</span>
                    </div>
                  ) : (
                    <span>
                      About{' '}
                      {(
                        (activeTab.searchResults?.length ?? 0) * 142000 +
                        38200
                      ).toLocaleString()}{' '}
                      results (0.31 seconds)
                    </span>
                  )}
                </div>

                {/* Skeletons on loading */}
                {activeTab.isLoading ? (
                  <div className="space-y-6 pt-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="w-5 h-5 rounded-full bg-zinc-200 dark:bg-zinc-800 animate-pulse" />
                          <div className="h-3 w-40 bg-zinc-200 dark:bg-zinc-800 rounded animate-pulse" />
                        </div>
                        <div className="h-5 w-3/4 bg-zinc-200 dark:bg-zinc-800 rounded animate-pulse" />
                        <div className="h-3.5 w-full bg-zinc-100 dark:bg-zinc-800/60 rounded animate-pulse" />
                        <div className="h-3.5 w-5/6 bg-zinc-100 dark:bg-zinc-800/60 rounded animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : activeTab.searchError &&
                  (activeTab.searchResults?.length ?? 0) === 0 &&
                  (activeTab.searchImages?.length ?? 0) === 0 &&
                  (activeTab.searchVideos?.length ?? 0) === 0 &&
                  (activeTab.searchNews?.length ?? 0) === 0 ? (
                  <div className="p-8 border border-zinc-200 dark:border-zinc-800 rounded-lg text-center space-y-3">
                    <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                      {activeTab.searchError}
                    </p>
                    <p className="text-xs text-zinc-500">
                      Suggestions: Make sure all words are spelled correctly, or try different
                      keywords.
                    </p>
                    <button
                      type="button"
                      onClick={handleReload}
                      className="h-8 px-4 rounded-[4px] bg-[#1a73e8] text-white text-xs font-semibold cursor-pointer"
                    >
                      Retry Google Search
                    </button>
                  </div>
                ) : (
                  <>
                    {/* 2A. TAB: ALL (Google Web Results + Overview + Strips) */}
                    {activeTab.searchCategory === 'all' && (
                      <div className="space-y-6">
                        {/* Knowledge Card / Overview */}
                        {activeTab.searchOverview && (
                          <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50/70 dark:bg-zinc-900/60 space-y-2 shadow-xs">
                            <div className="flex items-center justify-between text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                              <span className="flex items-center gap-1.5">
                                <Sparkles size={13} className="text-[#4285F4]" />
                                <span>Overview</span>
                              </span>
                              <span className="text-[11px] text-zinc-500 font-normal">
                                From web sources
                              </span>
                            </div>
                            <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed select-text">
                              {activeTab.searchOverview}
                            </p>
                          </div>
                        )}

                        {/* Inline Google Images Strip */}
                        {(activeTab.searchImages?.length ?? 0) > 0 && (
                          <div className="space-y-2 pt-1">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                                <ImageIcon size={14} className="text-[#4285F4]" />
                                <span>Images for {activeTab.searchQuery}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setCategory('images')}
                                className="text-xs text-[#1a0dab] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                              >
                                View all images ›
                              </button>
                            </div>
                            <div className="flex gap-2.5 overflow-x-auto pb-1.5">
                              {(activeTab.searchImages ?? []).slice(0, 7).map((img, idx) => (
                                <button
                                  key={`${img.imageUrl}-${idx}`}
                                  type="button"
                                  onClick={() =>
                                    openWebUrl(activeTab.id, img.imageUrl, true, img.title)
                                  }
                                  className="w-36 h-28 rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-800 hover:border-[#1a73e8] bg-zinc-100 dark:bg-zinc-800 shrink-0 relative group cursor-pointer transition-all"
                                >
                                  <img
                                    src={img.thumbUrl}
                                    alt={img.title}
                                    loading="lazy"
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                  />
                                  <span className="absolute bottom-0 inset-x-0 p-1 bg-gradient-to-t from-black/80 to-transparent text-[10px] text-white truncate text-left">
                                    {getHostname(img.pageUrl)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Authentic Google Web Results */}
                        <div className="space-y-7">
                          {(activeTab.searchResults ?? []).map((res, idx) => {
                            const domain = getHostname(res.url);
                            const breadcrumbs = getUrlBreadcrumbs(res.url);
                            return (
                              <div
                                key={`${res.url}-${idx}`}
                                onMouseEnter={() => prefetchUrl(res.url)}
                                className="space-y-1 group"
                              >
                                {/* Favicon + Site Info */}
                                <div className="flex items-center gap-2">
                                  <div className="w-6 h-6 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center overflow-hidden shrink-0 border border-zinc-200 dark:border-zinc-700">
                                    <img
                                      src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`}
                                      alt=""
                                      onError={(e) => {
                                        e.currentTarget.style.display = 'none';
                                      }}
                                      className="w-4 h-4 object-contain"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-[12px] font-medium text-zinc-900 dark:text-zinc-100 truncate leading-none">
                                      {domain}
                                    </div>
                                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate leading-none mt-0.5">
                                      {breadcrumbs}
                                    </div>
                                  </div>
                                </div>

                                {/* Blue Clickable Title */}
                                <div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openWebUrl(activeTab.id, res.url, true, res.title)
                                    }
                                    className="text-[18px] @sm:text-[20px] text-[#1a0dab] dark:text-[#8ab4f8] font-normal hover:underline text-left cursor-pointer leading-snug select-text"
                                  >
                                    {res.title}
                                  </button>
                                </div>

                                {/* Snippet */}
                                <p className="text-[13px] @sm:text-[14px] text-[#4d5156] dark:text-[#bdc1c6] leading-relaxed select-text">
                                  {highlightMatch(res.snippet, activeTab.searchQuery || '')}
                                </p>

                                {/* Action bar */}
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openWebUrl(activeTab.id, res.url, true, res.title)
                                    }
                                    className="text-[11px] font-medium text-[#1a73e8] dark:text-[#8ab4f8] hover:underline cursor-pointer flex items-center gap-1"
                                  >
                                    <span>Visit site</span>
                                    <ArrowRight size={10} />
                                  </button>
                                  <a
                                    href={res.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Open externally"
                                    className="text-[11px] text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 flex items-center gap-0.5"
                                  >
                                    <ExternalLink size={10} />
                                  </a>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* Inline Google Videos strip */}
                        {(activeTab.searchVideos?.length ?? 0) > 0 && (
                          <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                                <Video size={14} className="text-[#4285F4]" />
                                <span>Videos</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setCategory('videos')}
                                className="text-xs text-[#1a0dab] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                              >
                                View all videos ›
                              </button>
                            </div>
                            <div className="grid grid-cols-1 @sm:grid-cols-3 gap-3">
                              {(activeTab.searchVideos ?? []).slice(0, 3).map((vid) => (
                                <button
                                  key={vid.id}
                                  type="button"
                                  onClick={() =>
                                    openWebUrl(activeTab.id, vid.embedUrl, true, vid.title)
                                  }
                                  className="rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-[#1a73e8] bg-zinc-50 dark:bg-zinc-900 overflow-hidden text-left cursor-pointer group transition-all"
                                >
                                  <div className="relative h-28 bg-zinc-900 overflow-hidden">
                                    <img
                                      src={vid.thumbUrl}
                                      alt={vid.title}
                                      loading="lazy"
                                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                    />
                                    <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                                      <span className="w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center">
                                        <Play size={13} className="fill-current ml-0.5" />
                                      </span>
                                    </span>
                                    {vid.duration && (
                                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/80 text-white text-[10px] font-mono rounded">
                                        {vid.duration}
                                      </span>
                                    )}
                                  </div>
                                  <div className="p-2 space-y-0.5">
                                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2">
                                      {vid.title}
                                    </div>
                                    <div className="text-[11px] text-zinc-500">{vid.channel}</div>
                                  </div>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Related Searches Section */}
                        {relatedSearches.length > 0 && (
                          <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
                            <div className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                              Related searches
                            </div>
                            <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2">
                              {relatedSearches.map((rel) => (
                                <button
                                  key={rel}
                                  type="button"
                                  onClick={() => void executeSearch(activeTab.id, rel, true)}
                                  className="h-10 px-3.5 rounded-full bg-zinc-100 dark:bg-zinc-800/80 hover:bg-zinc-200 dark:hover:bg-zinc-700/80 text-xs text-zinc-800 dark:text-zinc-200 flex items-center gap-2.5 cursor-pointer transition-colors"
                                >
                                  <Search size={13} className="text-zinc-400 shrink-0" />
                                  <span className="truncate">{rel}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Classic Gooooooogle Pagination */}
                        <GooglePagination
                          currentPage={activeTab.searchPage}
                          onPageChange={(p) => setPage(p)}
                        />
                      </div>
                    )}

                    {/* 2B. TAB: IMAGES (Full Google Images Grid) */}
                    {activeTab.searchCategory === 'images' && (
                      <div className="space-y-4">
                        <div className="grid grid-cols-2 @sm:grid-cols-3 @md:grid-cols-4 gap-3">
                          {(activeTab.searchImages ?? []).map((img, idx) => (
                            <div
                              key={`${img.imageUrl}-${idx}`}
                              className="rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-[#1a73e8] bg-white dark:bg-zinc-900 overflow-hidden shadow-xs transition-all flex flex-col group"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  openWebUrl(activeTab.id, img.imageUrl, true, img.title)
                                }
                                className="w-full h-36 bg-zinc-100 dark:bg-zinc-800 overflow-hidden cursor-pointer"
                              >
                                <img
                                  src={img.thumbUrl}
                                  alt={img.title}
                                  loading="lazy"
                                  onError={(e) => {
                                    const el = e.currentTarget;
                                    if (el.src !== img.imageUrl) el.src = img.imageUrl;
                                  }}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                />
                              </button>
                              <div className="p-2 space-y-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openWebUrl(activeTab.id, img.pageUrl, true, img.title)
                                  }
                                  className="text-xs text-zinc-800 dark:text-zinc-200 hover:underline line-clamp-2 text-left cursor-pointer"
                                >
                                  {img.title}
                                </button>
                                <div className="text-[11px] text-zinc-500 truncate">
                                  {getHostname(img.pageUrl)}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                        {(activeTab.searchImages?.length ?? 0) === 0 && (
                          <div className="py-12 text-center text-sm text-zinc-500">
                            No images found for this query.
                          </div>
                        )}
                      </div>
                    )}

                    {/* 2C. TAB: VIDEOS (Full Google Videos View) */}
                    {activeTab.searchCategory === 'videos' && (
                      <div className="space-y-4">
                        {(activeTab.searchVideos ?? []).map((vid) => (
                          <div
                            key={vid.id}
                            className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-[#1a73e8] bg-white dark:bg-zinc-900 flex flex-col @sm:flex-row gap-3 transition-all"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                openWebUrl(activeTab.id, vid.embedUrl, true, vid.title)
                              }
                              className="relative w-full @sm:w-52 h-32 bg-zinc-900 rounded-md overflow-hidden shrink-0 group cursor-pointer"
                            >
                              <img
                                src={vid.thumbUrl}
                                alt={vid.title}
                                loading="lazy"
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                              />
                              <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                                <span className="w-10 h-10 rounded-full bg-black/75 text-white flex items-center justify-center">
                                  <Play size={16} className="fill-current ml-0.5" />
                                </span>
                              </span>
                              {vid.duration && (
                                <span className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/85 text-white text-[10px] font-mono rounded">
                                  {vid.duration}
                                </span>
                              )}
                            </button>
                            <div className="flex-1 space-y-1.5 py-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  openWebUrl(activeTab.id, vid.embedUrl, true, vid.title)
                                }
                                className="text-base font-normal text-[#1a0dab] dark:text-[#8ab4f8] hover:underline text-left cursor-pointer leading-snug line-clamp-2"
                              >
                                {vid.title}
                              </button>
                              <div className="text-xs text-zinc-600 dark:text-zinc-400 font-medium">
                                {vid.channel} · YouTube
                              </div>
                              <p className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2">
                                Watch video on YouTube or directly within the browser tab.
                              </p>
                            </div>
                          </div>
                        ))}
                        {(activeTab.searchVideos?.length ?? 0) === 0 && (
                          <div className="py-12 text-center text-sm text-zinc-500">
                            No videos found for this query.
                          </div>
                        )}
                      </div>
                    )}

                    {/* 2D. TAB: NEWS (Authentic Google News Feed) */}
                    {activeTab.searchCategory === 'news' && (
                      <div className="space-y-4">
                        {(activeTab.searchNews ?? []).map((art, idx) => (
                          <div
                            key={`${art.url}-${idx}`}
                            className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-[#1a73e8] bg-white dark:bg-zinc-900 space-y-1.5 transition-all"
                          >
                            <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                              <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                                {art.publisher || getHostname(art.url)}
                              </span>
                              {art.publishedAt && (
                                <>
                                  <span>·</span>
                                  <span className="flex items-center gap-1">
                                    <Clock size={11} />
                                    <span>{art.publishedAt}</span>
                                  </span>
                                </>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => openWebUrl(activeTab.id, art.url, true, art.title)}
                              className="text-base text-[#1a0dab] dark:text-[#8ab4f8] font-medium hover:underline text-left cursor-pointer leading-snug block"
                            >
                              {art.title}
                            </button>
                            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed select-text">
                              {art.snippet}
                            </p>
                          </div>
                        ))}
                        {(activeTab.searchNews?.length ?? 0) === 0 && (
                          <div className="py-12 text-center text-sm text-zinc-500">
                            No news articles found for this query.
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Results Bottom Google Bar */}
            <div className="border-t border-zinc-200 dark:border-zinc-800 bg-[#f2f2f2] dark:bg-[#171717] px-6 py-3 text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-2">
                <GoogleGIcon className="w-4 h-4" />
                <span>Google Search · SafeSearch on</span>
              </div>
              <div className="flex items-center gap-4 text-[12px]">
                <span className="hover:underline cursor-pointer">Help</span>
                <span className="hover:underline cursor-pointer">Send feedback</span>
                <span className="hover:underline cursor-pointer">Privacy</span>
                <span className="hover:underline cursor-pointer">Terms</span>
              </div>
            </div>
          </div>
        )}

        {/* 3. LIVE PROXIED WEB PAGE OR DIRECT VIDEO EMBED */}
        {activeTab.mode === 'web' &&
          activeTab.webViewMode === 'proxied' &&
          (() => {
            const ytEmbedUrl = toYouTubeEmbedUrl(activeTab.url);
            return (
              <div className="relative flex-1 min-h-0 w-full flex flex-col bg-white">
                {activeTab.isLoading && (
                  <div className="absolute top-0 left-0 right-0 h-0.5 z-20 bg-zinc-200 dark:bg-zinc-800 overflow-hidden pointer-events-none">
                    <div className="h-full w-1/2 bg-[#1a73e8] animate-pulse" />
                  </div>
                )}
                <iframe
                  key={`${activeTab.id}-${activeTab.frameReloadKey}-${activeTab.url}`}
                  title={activeTab.title}
                  src={
                    ytEmbedUrl
                      ? ytEmbedUrl
                      : `/api/browser/page?url=${encodeURIComponent(activeTab.url)}`
                  }
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
                  allow="autoplay; encrypted-media; picture-in-picture; clipboard-write; fullscreen"
                  allowFullScreen
                  onLoad={() => {
                    if (frameLoadSafetyRef.current)
                      window.clearTimeout(frameLoadSafetyRef.current);
                    updateTab(activeTab.id, (t) => ({ ...t, isLoading: false }));
                  }}
                  className="flex-1 w-full h-full min-h-0 bg-white border-0"
                />
              </div>
            );
          })()}

        {/* 4. CLEAN READER MODE */}
        {activeTab.mode === 'web' && activeTab.webViewMode === 'reader' && (
          <div className="flex-1 overflow-y-auto p-4 @sm:p-8 bg-white dark:bg-[#202124]">
            <div className="max-w-2xl mx-auto space-y-4">
              {activeTab.readerLoading ? (
                <div className="py-12 text-center text-xs text-zinc-500">
                  Formatting clean reader view...
                </div>
              ) : activeTab.readerError ? (
                <div className="p-4 border border-zinc-200 dark:border-zinc-800 rounded-lg space-y-3 text-center">
                  <div className="text-xs text-red-500">{activeTab.readerError}</div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSwitchWebViewMode('proxied')}
                      className="h-8 px-3 rounded-[4px] bg-[#1a73e8] text-white text-xs font-semibold cursor-pointer"
                    >
                      Switch to Web View
                    </button>
                    <a
                      href={activeTab.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-3 rounded-[4px] border border-zinc-300 dark:border-zinc-700 text-xs font-semibold flex items-center gap-1"
                    >
                      External <ExternalLink size={11} />
                    </a>
                  </div>
                </div>
              ) : activeTab.readerData ? (
                <>
                  <div className="border-b border-zinc-200 dark:border-zinc-800 pb-3 space-y-1">
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      {activeTab.readerData.finalUrl}
                    </div>
                    <h1 className="text-lg @sm:text-xl font-bold tracking-tight select-text text-zinc-900 dark:text-zinc-100">
                      {activeTab.readerData.title}
                    </h1>
                    {activeTab.readerData.description && (
                      <p className="text-xs text-zinc-500 leading-relaxed select-text">
                        {activeTab.readerData.description}
                      </p>
                    )}
                  </div>

                  {activeTab.readerData.blocks.length === 0 ? (
                    <div className="py-6 text-xs text-zinc-500 space-y-2">
                      <p>
                        This page relies on interactive content. Use Web view to render it
                        directly.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleSwitchWebViewMode('proxied')}
                        className="h-8 px-3 rounded-[4px] bg-[#1a73e8] text-white text-xs font-semibold cursor-pointer"
                      >
                        Open Web View
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3 select-text">
                      {activeTab.readerData.blocks.map((block, idx) =>
                        block.kind === 'h' ? (
                          <h2
                            key={idx}
                            className="text-sm @sm:text-base font-bold pt-2 text-zinc-900 dark:text-zinc-100"
                          >
                            {block.text}
                          </h2>
                        ) : (
                          <p
                            key={idx}
                            className="text-xs @sm:text-sm leading-relaxed text-zinc-700 dark:text-zinc-300"
                          >
                            {block.text}
                          </p>
                        )
                      )}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
