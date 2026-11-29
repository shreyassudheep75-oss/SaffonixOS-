import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  Download,
  FileText,
  Globe,
  Loader2,
  Minus,
  Plus,
  Search,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteMediaBlobIDB,
  getMediaBlobIDB,
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  saveMediaBlobIDB,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

type ReaderTheme = 'paper' | 'sepia' | 'slate' | 'night';
type ReaderFont = 'serif' | 'sans' | 'mono';

interface BookEntry {
  id: string;
  title: string;
  author: string;
  format: 'text' | 'pdf';
  content?: string;
  mediaId?: string;
  addedAt: string;
  progressPct: number;
  scrollOffset: number;
  bookmarkedOffsets: number[];
  sourceLabel?: string;
}

interface ReaderPrefs {
  theme: ReaderTheme;
  font: ReaderFont;
  fontSize: number;
  lineHeight: number;
}

interface GutendexResult {
  id: number;
  title: string;
  author: string;
  languages: string[];
  downloadCount: number;
  textUrl: string | null;
  coverUrl: string | null;
}

const BOOKS_LIBRARY_KEY = 'saffonixos_books_library_v1';
const BOOKS_PREFS_KEY = 'saffonixos_books_prefs_v1';

const DEFAULT_PREFS: ReaderPrefs = {
  theme: 'paper',
  font: 'serif',
  fontSize: 17,
  lineHeight: 1.75,
};

function isValidBookList(raw: unknown): raw is BookEntry[] {
  if (!Array.isArray(raw)) return false;
  return raw.every(
    (b) =>
      Boolean(b) &&
      typeof b === 'object' &&
      typeof b.id === 'string' &&
      typeof b.title === 'string' &&
      (b.format === 'text' || b.format === 'pdf')
  );
}

const THEME_STYLES: Record<
  ReaderTheme,
  { bg: string; surface: string; text: string; muted: string; border: string }
> = {
  paper: {
    bg: 'bg-[#FAF6EE]',
    surface: 'bg-[#F2ECE0]',
    text: 'text-[#201E1A]',
    muted: 'text-[#6A6356]',
    border: 'border-[#E2D9C8]',
  },
  sepia: {
    bg: 'bg-[#F1E3C6]',
    surface: 'bg-[#E7D5B0]',
    text: 'text-[#3A2B18]',
    muted: 'text-[#775D3B]',
    border: 'border-[#D5BE95]',
  },
  slate: {
    bg: 'bg-zinc-900',
    surface: 'bg-zinc-950',
    text: 'text-zinc-100',
    muted: 'text-zinc-400',
    border: 'border-zinc-800',
  },
  night: {
    bg: 'bg-black',
    surface: 'bg-zinc-950',
    text: 'text-zinc-200',
    muted: 'text-zinc-500',
    border: 'border-zinc-900',
  },
};

export function BooksApp() {
  const [books, setBooks] = useState<BookEntry[]>(() => {
    const stored = safeLocalStorageGet<BookEntry[]>(BOOKS_LIBRARY_KEY);
    return isValidBookList(stored) ? stored : [];
  });
  const [prefs, setPrefs] = useState<ReaderPrefs>(() => {
    const stored = safeLocalStorageGet<ReaderPrefs>(BOOKS_PREFS_KEY);
    return stored && typeof stored.fontSize === 'number' ? { ...DEFAULT_PREFS, ...stored } : DEFAULT_PREFS;
  });

  const [tab, setTab] = useState<'library' | 'discover'>('library');
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [activePdfUrl, setActivePdfUrl] = useState<string | null>(null);
  const [loadingBook, setLoadingBook] = useState(false);

  // Add/paste custom book modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newAuthor, setNewAuthor] = useState('');
  const [newContent, setNewContent] = useState('');

  // Reader controls
  const [showTypography, setShowTypography] = useState(false);
  const [findQuery, setFindQuery] = useState('');

  // Discover Classics (Project Gutenberg / Gutendex)
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<GutendexResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const initialLocalBooksRef = useRef<boolean>(
    isValidBookList(safeLocalStorageGet(BOOKS_LIBRARY_KEY))
  );
  const initialLocalPrefsRef = useRef<boolean>(
    Boolean(safeLocalStorageGet(BOOKS_PREFS_KEY))
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readerScrollRef = useRef<HTMLDivElement>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      readCustomizationIDB<BookEntry[]>(BOOKS_LIBRARY_KEY),
      readCustomizationIDB<ReaderPrefs>(BOOKS_PREFS_KEY),
    ]).then(([idbBooks, idbPrefs]) => {
      if (cancelled) return;
      hydratedRef.current = true;
      if (isValidBookList(idbBooks) && !initialLocalBooksRef.current) {
        setBooks(idbBooks);
        safeLocalStorageSet(BOOKS_LIBRARY_KEY, idbBooks);
      }
      if (idbPrefs && typeof idbPrefs.fontSize === 'number' && !initialLocalPrefsRef.current) {
        setPrefs({ ...DEFAULT_PREFS, ...idbPrefs });
        safeLocalStorageSet(BOOKS_PREFS_KEY, idbPrefs);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const compactForLocal = books.map((b) =>
      b.content && b.content.length > 200000
        ? { ...b, content: b.content.slice(0, 200000) }
        : b
    );
    safeLocalStorageSet(BOOKS_LIBRARY_KEY, compactForLocal);
    void writeCustomizationIDB(BOOKS_LIBRARY_KEY, books);
  }, [books]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(BOOKS_PREFS_KEY, prefs);
    void writeCustomizationIDB(BOOKS_PREFS_KEY, prefs);
  }, [prefs]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === activeBookId) ?? null,
    [books, activeBookId]
  );

  // Load PDF object URL or restore scroll offset when opening a book
  useEffect(() => {
    let revokedUrl: string | null = null;
    if (!activeBook) {
      setActivePdfUrl(null);
      return;
    }

    if (activeBook.format === 'pdf' && activeBook.mediaId) {
      setLoadingBook(true);
      void getMediaBlobIDB(activeBook.mediaId)
        .then((blob: Blob | null) => {
          if (!blob) {
            setActivePdfUrl(null);
            return;
          }
          const url = URL.createObjectURL(blob);
          revokedUrl = url;
          setActivePdfUrl(url);
        })
        .finally(() => setLoadingBook(false));
    } else {
      setActivePdfUrl(null);
      window.requestAnimationFrame(() => {
        if (readerScrollRef.current && activeBook.scrollOffset > 0) {
          readerScrollRef.current.scrollTop = activeBook.scrollOffset;
        }
      });
    }

    return () => {
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [activeBook?.id]);

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    const imported: BookEntry[] = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        const mediaId = `book-pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        await saveMediaBlobIDB(mediaId, file);
        imported.push({
          id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: baseTitle,
          author: 'Imported PDF',
          format: 'pdf',
          mediaId,
          addedAt: new Date().toISOString(),
          progressPct: 0,
          scrollOffset: 0,
          bookmarkedOffsets: [],
          sourceLabel: 'Local PDF',
        });
      } else {
        const rawText = await file.text();
        imported.push({
          id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: baseTitle,
          author: 'Imported Document',
          format: 'text',
          content: rawText,
          addedAt: new Date().toISOString(),
          progressPct: 0,
          scrollOffset: 0,
          bookmarkedOffsets: [],
          sourceLabel: lower.endsWith('.md') ? 'Markdown' : 'Text',
        });
      }
    }

    if (imported.length > 0) {
      setBooks((prev) => [...imported, ...prev]);
      setActiveBookId(imported[0].id);
    }
  };

  const handleCreateCustomBook = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim()) return;
    const entry: BookEntry = {
      id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: newTitle.trim(),
      author: newAuthor.trim() || 'Personal Note',
      format: 'text',
      content: newContent.trim(),
      addedAt: new Date().toISOString(),
      progressPct: 0,
      scrollOffset: 0,
      bookmarkedOffsets: [],
      sourceLabel: 'Custom',
    };
    setBooks((prev) => [entry, ...prev]);
    setNewTitle('');
    setNewAuthor('');
    setNewContent('');
    setShowCreateModal(false);
    setActiveBookId(entry.id);
  };

  const handleSearchCatalog = async (e?: React.FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const q = (overrideQuery ?? searchQuery).trim();
    if (!q || searching) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/books/search?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { results?: GutendexResult[]; error?: string };
      if (!res.ok || data.error) {
        setSearchError(data.error || `Search failed (HTTP ${res.status}).`);
        return;
      }
      setSearchResults(data.results ?? []);
    } catch {
      setSearchError('Unable to reach catalog search service.');
    } finally {
      setSearching(false);
    }
  };

  const handleDownloadBook = async (item: GutendexResult) => {
    if (!item.textUrl || downloadingId !== null) return;
    setDownloadingId(item.id);
    setSearchError(null);
    try {
      const res = await fetch(`/api/books/text?url=${encodeURIComponent(item.textUrl)}`);
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || data.error || !data.text) {
        setSearchError(data.error || 'Could not download book text.');
        return;
      }
      const newBook: BookEntry = {
        id: `gutenberg-${item.id}-${Date.now()}`,
        title: item.title,
        author: item.author,
        format: 'text',
        content: data.text,
        addedAt: new Date().toISOString(),
        progressPct: 0,
        scrollOffset: 0,
        bookmarkedOffsets: [],
        sourceLabel: 'Project Gutenberg',
      };
      setBooks((prev) => [newBook, ...prev]);
      setActiveBookId(newBook.id);
      setTab('library');
    } catch {
      setSearchError('Download failed. Please try another edition.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleReaderScroll = () => {
    const el = readerScrollRef.current;
    if (!el || !activeBook) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const pct = Math.min(100, Math.max(0, Math.round((el.scrollTop / maxScroll) * 100)));
    const offset = Math.round(el.scrollTop);
    setBooks((prev) =>
      prev.map((b) =>
        b.id === activeBook.id ? { ...b, scrollOffset: offset, progressPct: pct } : b
      )
    );
  };

  const toggleCurrentBookmark = () => {
    const el = readerScrollRef.current;
    if (!el || !activeBook) return;
    const offset = Math.round(el.scrollTop);
    setBooks((prev) =>
      prev.map((b) => {
        if (b.id !== activeBook.id) return b;
        const near = b.bookmarkedOffsets.find((o) => Math.abs(o - offset) < 120);
        const nextOffsets =
          near !== undefined
            ? b.bookmarkedOffsets.filter((o) => o !== near)
            : [...b.bookmarkedOffsets, offset].sort((a, c) => a - c);
        return { ...b, bookmarkedOffsets: nextOffsets };
      })
    );
  };

  const deleteBook = (id: string) => {
    const target = books.find((b) => b.id === id);
    if (target?.mediaId) {
      void deleteMediaBlobIDB(target.mediaId);
    }
    setBooks((prev) => prev.filter((b) => b.id !== id));
    if (activeBookId === id) {
      setActiveBookId(null);
    }
  };

  const paragraphs = useMemo(() => {
    if (!activeBook || activeBook.format !== 'text' || !activeBook.content) return [];
    const chunks = activeBook.content.split(/\r?\n\r?\n/);
    if (!findQuery.trim()) return chunks;
    const q = findQuery.trim().toLowerCase();
    return chunks.filter((c) => c.toLowerCase().includes(q));
  }, [activeBook, findQuery]);

  // Reader View when a book is open
  if (activeBook) {
    const themeStyle = THEME_STYLES[prefs.theme];
    const fontClass =
      prefs.font === 'serif'
        ? 'font-serif'
        : prefs.font === 'mono'
          ? 'font-mono'
          : 'font-sans';
    const currentOffset = readerScrollRef.current?.scrollTop ?? activeBook.scrollOffset;
    const isBookmarkedHere = activeBook.bookmarkedOffsets.some(
      (o) => Math.abs(o - currentOffset) < 120
    );

    return (
      <div className={`h-full flex flex-col ${themeStyle.bg} ${themeStyle.text} overflow-hidden anim-120-fade`}>
        {/* Reader Top Bar */}
        <header
          className={`h-12 px-3 @sm:px-4 border-b ${themeStyle.border} ${themeStyle.surface} flex items-center justify-between gap-2 shrink-0`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setActiveBookId(null)}
              className={`h-8 px-2.5 border ${themeStyle.border} hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 whitespace-nowrap transition-colors duration-100`}
            >
              <ArrowLeft size={13} />
              <span>Library</span>
            </button>
            <div className="min-w-0">
              <div className="text-xs @sm:text-sm font-bold truncate leading-tight">{activeBook.title}</div>
              <div className={`text-[11px] ${themeStyle.muted} truncate`}>
                {activeBook.author}
                {activeBook.format === 'text' ? ` · ${activeBook.progressPct}% read` : ' · PDF'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeBook.format === 'text' && (
              <>
                <div className={`hidden @md:flex items-center border ${themeStyle.border} rounded-[2px] px-2.5 h-8`}>
                  <Search size={12} className={themeStyle.muted} />
                  <input
                    type="text"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Find in book..."
                    className="w-32 pl-1.5 text-xs bg-transparent focus:outline-none select-text"
                  />
                </div>
                <button
                  type="button"
                  onClick={toggleCurrentBookmark}
                  title="Bookmark position"
                  aria-label="Bookmark position"
                  className={`h-8 px-2.5 border ${themeStyle.border} hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 text-xs cursor-pointer transition-colors duration-100`}
                >
                  {isBookmarkedHere ? (
                    <BookmarkCheck size={13} className="text-amber-500" />
                  ) : (
                    <Bookmark size={13} />
                  )}
                  <span className="hidden @sm:inline tabular-nums">
                    {activeBook.bookmarkedOffsets.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowTypography((v) => !v)}
                  title="Appearance & Typography"
                  aria-label="Appearance and Typography"
                  className={`h-8 px-2.5 border ${
                    showTypography ? 'border-amber-500 text-amber-500' : themeStyle.border
                  } rounded-[2px] flex items-center gap-1.5 text-xs font-medium cursor-pointer transition-colors duration-100`}
                >
                  <Settings2 size={13} />
                  <span className="hidden @sm:inline">Aa</span>
                </button>
              </>
            )}
          </div>
        </header>

        {/* Typography Settings Popover Bar */}
        {showTypography && activeBook.format === 'text' && (
          <div
            className={`anim-120-pop px-3 py-2.5 border-b ${themeStyle.border} ${themeStyle.surface} flex flex-wrap items-center justify-between gap-3 text-xs shrink-0`}
          >
            <div className="flex items-center gap-1.5">
              <span className={`text-[11px] ${themeStyle.muted} mr-1`}>Theme:</span>
              {(['paper', 'sepia', 'slate', 'night'] as ReaderTheme[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, theme: t }))}
                  className={`px-2 py-1 rounded-[2px] border text-[11px] capitalize cursor-pointer ${
                    prefs.theme === t ? 'border-amber-500 font-bold' : themeStyle.border
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <span className={`text-[11px] ${themeStyle.muted} mr-1`}>Font:</span>
              {(['serif', 'sans', 'mono'] as ReaderFont[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setPrefs((p) => ({ ...p, font: f }))}
                  className={`px-2 py-1 rounded-[2px] border text-[11px] capitalize cursor-pointer ${
                    prefs.font === f ? 'border-amber-500 font-bold' : themeStyle.border
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <span className={`text-[11px] ${themeStyle.muted}`}>Size:</span>
              <button
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.max(13, p.fontSize - 1) }))}
                className={`w-6 h-6 border ${themeStyle.border} rounded-[2px] flex items-center justify-center cursor-pointer`}
              >
                <Minus size={11} />
              </button>
              <span className="w-7 text-center font-mono tabular-nums text-[11px]">
                {prefs.fontSize}
              </span>
              <button
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, fontSize: Math.min(28, p.fontSize + 1) }))}
                className={`w-6 h-6 border ${themeStyle.border} rounded-[2px] flex items-center justify-center cursor-pointer`}
              >
                <Plus size={11} />
              </button>
            </div>
          </div>
        )}

        {/* Book Content Viewport */}
        {activeBook.format === 'pdf' ? (
          <div className="flex-1 min-h-0 relative bg-zinc-900 flex items-center justify-center">
            {loadingBook ? (
              <div className="flex items-center gap-2 text-xs text-zinc-300">
                <Loader2 size={14} className="animate-spin text-amber-500" />
                Loading PDF...
              </div>
            ) : activePdfUrl ? (
              <iframe
                src={activePdfUrl}
                title={activeBook.title}
                className="w-full h-full border-0"
              />
            ) : (
              <div className="text-xs text-zinc-400">Unable to load stored PDF file.</div>
            )}
          </div>
        ) : (
          <div
            ref={readerScrollRef}
            onScroll={handleReaderScroll}
            className="flex-1 overflow-y-auto px-4 @sm:px-10 py-6 @sm:py-8"
          >
            <article
              style={{
                fontSize: `${prefs.fontSize}px`,
                lineHeight: prefs.lineHeight,
              }}
              className={`max-w-[68ch] mx-auto ${fontClass} select-text space-y-5`}
            >
              <header className={`pb-6 border-b ${themeStyle.border}`}>
                <h1 className="text-xl @sm:text-3xl font-bold tracking-tight mb-1">
                  {activeBook.title}
                </h1>
                <p className={`text-sm ${themeStyle.muted}`}>{activeBook.author}</p>
              </header>

              {paragraphs.length === 0 ? (
                <p className={`text-sm ${themeStyle.muted}`}>
                  No passages matched &ldquo;{findQuery}&rdquo;.
                </p>
              ) : (
                paragraphs.map((para, idx) => (
                  <p key={idx} className="whitespace-pre-wrap break-words">
                    {para}
                  </p>
                ))
              )}
            </article>
          </div>
        )}

        {/* Bookmarks Quick-Jump Bar */}
        {activeBook.format === 'text' && activeBook.bookmarkedOffsets.length > 0 && (
          <footer
            className={`px-3 py-1.5 border-t ${themeStyle.border} ${themeStyle.surface} flex items-center gap-2 overflow-x-auto text-[11px] shrink-0`}
          >
            <span className={`${themeStyle.muted} shrink-0`}>Bookmarks:</span>
            {activeBook.bookmarkedOffsets.map((offset, idx) => (
              <button
                key={offset}
                type="button"
                onClick={() => {
                  if (readerScrollRef.current) {
                    readerScrollRef.current.scrollTo({ top: offset, behavior: 'smooth' });
                  }
                }}
                className={`px-2 py-0.5 border ${themeStyle.border} hover:border-amber-500 rounded-[2px] font-mono tabular-nums cursor-pointer shrink-0`}
              >
                #{idx + 1}
              </button>
            ))}
          </footer>
        )}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 text-xs overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
        multiple
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Library Header */}
      <header className="px-3 @sm:px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-7 h-7 bg-amber-600 text-white rounded-[2px] flex items-center justify-center shrink-0">
              <BookOpen size={14} />
            </div>
            <span className="text-sm font-bold tracking-tight">Books</span>
          </div>

          <div className="flex items-center border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 p-0.5 rounded-[2px]">
            <button
              type="button"
              onClick={() => setTab('library')}
              className={`h-7 px-2.5 text-xs font-medium rounded-[1px] cursor-pointer whitespace-nowrap transition-colors duration-100 ${
                tab === 'library'
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              Library ({books.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('discover')}
              className={`h-7 px-2.5 text-xs font-medium rounded-[1px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors duration-100 ${
                tab === 'discover'
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Globe size={12} />
              <span>Discover</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="h-8 px-2.5 border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 bg-white dark:bg-zinc-950 rounded-[2px] flex items-center gap-1.5 font-medium cursor-pointer whitespace-nowrap transition-colors duration-100"
          >
            <Plus size={13} />
            <span className="hidden @sm:inline">Add Text</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-8 px-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors duration-100"
          >
            <Upload size={13} />
            <span>Import</span>
          </button>
        </div>
      </header>

      {/* Main View */}
      {tab === 'library' ? (
        <div className="flex-1 overflow-y-auto p-3 @sm:p-6 min-h-0">
          {books.length === 0 ? (
            <div className="min-h-full py-4 flex flex-col items-center justify-center text-center max-w-md mx-auto">
              <div className="w-12 h-12 bg-amber-500/15 text-amber-500 border border-amber-500/40 rounded-[2px] flex items-center justify-center mb-3.5">
                <BookOpen size={22} />
              </div>
              <h2 className="text-base font-bold tracking-tight mb-1.5">Your library is empty</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed mb-5">
                Import `.txt`, `.md`, or `.pdf` books from your device, paste your own text, or browse free public-domain classics in Discover.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-3.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Upload size={13} />
                  <span>Import File</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('discover');
                    if (searchResults.length === 0) {
                      setSearchQuery('Sherlock Holmes');
                      void handleSearchCatalog(undefined, 'Sherlock Holmes');
                    }
                  }}
                  className="h-9 px-3.5 border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Globe size={13} />
                  <span>Browse Classics</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3.5 max-w-5xl mx-auto">
              {books.map((book) => (
                <div
                  key={book.id}
                  onClick={() => setActiveBookId(book.id)}
                  className="gpu-interactive group p-4 border border-zinc-200 dark:border-zinc-800 border-l-2 border-l-amber-500 hover:border-amber-500 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex flex-col justify-between gap-3.5 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold tracking-tight line-clamp-2 mb-1">
                        {book.title}
                      </h3>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {book.author}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteBook(book.id);
                      }}
                      title="Remove from library"
                      aria-label="Remove from library"
                      className="opacity-75 @sm:opacity-0 @sm:group-hover:opacity-100 w-7 h-7 -mr-1 -mt-1 flex items-center justify-center rounded-[2px] text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-opacity cursor-pointer shrink-0"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                      <span>{book.sourceLabel ?? (book.format === 'pdf' ? 'PDF' : 'Text')}</span>
                      <span className="tabular-nums">
                        {book.format === 'pdf' ? 'PDF' : `${book.progressPct}%`}
                      </span>
                    </div>
                    {book.format === 'text' && (
                      <div className="h-1 bg-zinc-200 dark:bg-zinc-800 rounded-[1px] overflow-hidden">
                        <div
                          style={{ width: `${book.progressPct}%` }}
                          className="h-full bg-amber-500"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <form
            onSubmit={handleSearchCatalog}
            className="p-3 @sm:px-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center gap-2 shrink-0"
          >
            <div className="flex-1 h-9 px-3 flex items-center border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 rounded-[2px] focus-within:border-amber-500">
              <Search size={13} className="text-zinc-400 mr-2 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search public-domain books by title or author..."
                className="flex-1 text-xs bg-transparent focus:outline-none min-w-0 select-text"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !searchQuery.trim()}
              className="h-9 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold rounded-[2px] cursor-pointer shrink-0 whitespace-nowrap transition-colors duration-100"
            >
              {searching ? 'Searching...' : 'Search'}
            </button>
          </form>

          <div className="flex-1 overflow-y-auto p-3 @sm:p-6 min-h-0">
            {searchError && (
              <div className="mb-4 p-3 border border-red-500/40 bg-red-500/10 text-red-500 rounded-[2px] text-xs max-w-4xl mx-auto">
                {searchError}
              </div>
            )}

            {searching ? (
              <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 size={15} className="animate-spin text-amber-500" />
                <span>Searching Project Gutenberg catalog...</span>
              </div>
            ) : searchResults.length === 0 ? (
              <div className="py-12 text-center text-xs text-zinc-500 max-w-md mx-auto leading-relaxed">
                Search thousands of public-domain books by title or author to download directly into your offline Saffonixos Books library.
              </div>
            ) : (
              <div className="grid grid-cols-1 @md:grid-cols-2 gap-3.5 max-w-4xl mx-auto">
                {searchResults.map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 rounded-[2px] flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-16 bg-zinc-200 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-[2px] overflow-hidden flex items-center justify-center shrink-0">
                        {item.coverUrl ? (
                          <img
                            src={item.coverUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <FileText size={16} className="text-zinc-400" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold line-clamp-2 leading-snug">{item.title}</h3>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                          {item.author}
                        </p>
                        <p className="text-[11px] text-zinc-400 font-mono mt-1 tabular-nums">
                          {item.downloadCount.toLocaleString()} downloads
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!item.textUrl || downloadingId === item.id}
                      onClick={() => void handleDownloadBook(item)}
                      className="h-8 px-3.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap transition-colors duration-100"
                    >
                      {downloadingId === item.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Download size={12} />
                      )}
                      <span>{downloadingId === item.id ? 'Saving' : 'Read'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add Custom Book Modal */}
      {showCreateModal && (
        <div className="absolute inset-0 z-30 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4 anim-120-fade">
          <form
            onSubmit={handleCreateCustomBook}
            className="anim-120-pop w-full max-w-lg max-h-[92%] overflow-y-auto bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-[2px] shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Add Book or Reading Note</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 @sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Book title"
                className="h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500"
              />
              <input
                type="text"
                value={newAuthor}
                onChange={(e) => setNewAuthor(e.target.value)}
                placeholder="Author (optional)"
                className="h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500"
              />
            </div>
            <textarea
              required
              rows={8}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Paste chapters, articles, or reading material..."
              className="w-full p-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500 resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                className="h-8 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold rounded-[2px] cursor-pointer"
              >
                Save to Library
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
