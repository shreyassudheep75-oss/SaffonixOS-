import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  LogIn,
  LogOut,
  ArrowLeft,
  Bookmark,
  Check,
  Clock,
  Download,
  Film,
  Flame,
  History,
  Home,
  Link2,
  ListVideo,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  SlidersHorizontal,
  ThumbsUp,
  Trash2,
  Tv,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  extractYouTubeId,
  YOUTUBE_CATALOG,
  YouTubeComment,
  YouTubeVideoItem,
} from '../../data/youtubeCatalog';
import {
  auth,
  clearYouTubeAccessToken,
  getYouTubeAccessToken,
  googleBasicSignIn,
  googleYouTubeSignIn,
  logout,
  subscribeYouTubeAccessToken,
} from '../../lib/firebase';
import {
  readCustomizationIDB,
  safeLocalStorageGet,
  safeLocalStorageSet,
  writeCustomizationIDB,
} from '../../lib/osPersistence';

type NavSection = 'home' | 'search' | 'playlists' | 'subscriptions' | 'saved' | 'history';

interface YouTubePlaylistEntry {
  id: string;
  title: string;
  description: string;
  thumbnail: string;
  itemCount: number;
  channelTitle: string;
  privacyStatus?: string;
  publishedAt?: string;
}

interface WatchedVideoItem extends YouTubeVideoItem {
  watchedAt: string;
}

interface LocalYouTubeProfile {
  displayName: string;
  handle: string;
}

interface YouTubeAccountPreferences {
  preferredTopics: string[];
  defaultFeed: string;
  autoplayEnabled: boolean;
  defaultTheaterMode: boolean;
  mutedStart: boolean;
  saveWatchHistory: boolean;
  saveSearchHistory: boolean;
}

interface StoredAccountVaultEntry {
  preferences: YouTubeAccountPreferences;
  likedIds: Record<string, boolean>;
  savedVideos: YouTubeVideoItem[];
  subscribedChannels: string[];
  watchHistory: WatchedVideoItem[];
  searchHistory: string[];
  googlePlaylists?: YouTubePlaylistEntry[];
}

const FEED_TOPICS: Array<{ label: string; query: string }> = [
  { label: 'Trending', query: 'trending 4k science tech documentaries music' },
  { label: 'Music', query: 'live music session chill lofi beats' },
  { label: 'Gaming', query: 'gaming showcase 4k walkthrough' },
  { label: 'Tech', query: 'hardware review engineering teardown' },
  { label: 'Science', query: 'space astronomy physics documentary' },
  { label: 'Nature 4K', query: '4k hdr wildlife nature cinematography' },
  { label: 'Sports', query: 'formula 1 football highlights 4k' },
  { label: 'Coding', query: 'software engineering systems architecture tutorial' },
  { label: 'Podcasts', query: 'long form interview podcast technology science' },
];

const DEFAULT_PREFERENCES: YouTubeAccountPreferences = {
  preferredTopics: ['Tech', 'Science', 'Music'],
  defaultFeed: 'For You',
  autoplayEnabled: true,
  defaultTheaterMode: false,
  mutedStart: false,
  saveWatchHistory: true,
  saveSearchHistory: true,
};

const LIKED_KEY = 'saffonixos_yt_liked_v1';
const SAVED_KEY = 'saffonixos_yt_saved_v1';
const SUBS_KEY = 'saffonixos_yt_subs_v1';
const HISTORY_KEY = 'saffonixos_yt_history_v1';
const SEARCH_HISTORY_KEY = 'saffonixos_yt_search_history_v1';
const COMMENTS_KEY = 'saffonixos_yt_comments_v1';
const PROFILE_KEY = 'saffonixos_yt_profile_v1';
const PREFS_KEY = 'saffonixos_yt_prefs_v1';
const ACCOUNTS_VAULT_KEY = 'saffonixos_yt_accounts_v1';

const TOPIC_KEYWORDS: Array<{ label: string; patterns: RegExp }> = [
  { label: 'Coding', patterns: /\b(code|coding|programming|typescript|javascript|python|rust|react|software|developer|api|linux|git)\b/i },
  { label: 'Tech', patterns: /\b(tech|hardware|review|iphone|android|gpu|cpu|pc|laptop|teardown|gadget|ai|robotics|engineering)\b/i },
  { label: 'Science', patterns: /\b(science|space|nasa|physics|astronomy|biology|quantum|chemistry|cosmos|universe|documentary)\b/i },
  { label: 'Music', patterns: /\b(music|song|album|lofi|beats|concert|live session|acoustic|guitar|piano|remix|audio|mv|official video)\b/i },
  { label: 'Gaming', patterns: /\b(game|gaming|gameplay|walkthrough|esports|ps5|xbox|nintendo|minecraft|valorant|fortnite|speedrun)\b/i },
  { label: 'Sports', patterns: /\b(sport|f1|formula 1|football|soccer|nba|nfl|ufc|tennis|cricket|racing|highlights|olympics)\b/i },
  { label: 'Nature 4K', patterns: /\b(4k|hdr|wildlife|nature|ocean|mountain|forest|drone|scenic|cinematography|relaxing)\b/i },
  { label: 'Podcasts', patterns: /\b(podcast|interview|conversation|episode|talk show|joe rogan|lex fridman|panel)\b/i },
];

function inferPreferredTopicsFromTexts(texts: string[]): string[] {
  const scores = new Map<string, number>();
  for (const raw of texts) {
    if (!raw) continue;
    for (const rule of TOPIC_KEYWORDS) {
      if (rule.patterns.test(raw)) {
        scores.set(rule.label, (scores.get(rule.label) ?? 0) + 1);
      }
    }
  }
  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label]) => label)
    .slice(0, 4);
  return ranked.length > 0 ? ranked : DEFAULT_PREFERENCES.preferredTopics;
}

function parseIsoDuration(iso?: string): string {
  if (!iso || typeof iso !== 'string') return 'Video';
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 'Video';
  const hours = Number(match[1] ?? 0);
  const mins = Number(match[2] ?? 0);
  const secs = Number(match[3] ?? 0);
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  if (mins > 0 || secs > 0) {
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  return 'Video';
}

function formatYouTubeViewCount(rawCount?: string): string {
  const num = Number(rawCount);
  if (!Number.isFinite(num) || num <= 0) return 'YouTube';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M views`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K views`;
  return `${num} views`;
}

function sanitizePreferences(raw: Partial<YouTubeAccountPreferences> | null | undefined): YouTubeAccountPreferences {
  const validLabels = new Set(FEED_TOPICS.map((t) => t.label));
  const preferredTopics = Array.isArray(raw?.preferredTopics)
    ? raw.preferredTopics.filter((t): t is string => typeof t === 'string' && validLabels.has(t))
    : DEFAULT_PREFERENCES.preferredTopics;
  const normalizedTopics = preferredTopics.length > 0 ? preferredTopics : ['Tech', 'Music'];
  const defaultFeed =
    typeof raw?.defaultFeed === 'string' &&
    (raw.defaultFeed === 'For You' || validLabels.has(raw.defaultFeed))
      ? raw.defaultFeed
      : DEFAULT_PREFERENCES.defaultFeed;
  return {
    preferredTopics: normalizedTopics,
    defaultFeed,
    autoplayEnabled:
      typeof raw?.autoplayEnabled === 'boolean'
        ? raw.autoplayEnabled
        : DEFAULT_PREFERENCES.autoplayEnabled,
    defaultTheaterMode:
      typeof raw?.defaultTheaterMode === 'boolean'
        ? raw.defaultTheaterMode
        : DEFAULT_PREFERENCES.defaultTheaterMode,
    mutedStart:
      typeof raw?.mutedStart === 'boolean' ? raw.mutedStart : DEFAULT_PREFERENCES.mutedStart,
    saveWatchHistory:
      typeof raw?.saveWatchHistory === 'boolean'
        ? raw.saveWatchHistory
        : DEFAULT_PREFERENCES.saveWatchHistory,
    saveSearchHistory:
      typeof raw?.saveSearchHistory === 'boolean'
        ? raw.saveSearchHistory
        : DEFAULT_PREFERENCES.saveSearchHistory,
  };
}

function VideoThumbnail({
  src,
  alt,
  duration,
}: {
  src: string;
  alt: string;
  duration: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  return (
    <div className="aspect-video w-full bg-zinc-900 relative overflow-hidden border-b border-zinc-200 dark:border-zinc-800">
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-zinc-900 via-zinc-800 to-zinc-900 text-zinc-400 gap-1.5 p-3 text-center">
          <Film size={20} className="text-amber-500" />
          <span className="text-[11px] font-medium line-clamp-1">{alt}</span>
        </div>
      )}
      <span
        className={`absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-mono tabular-nums leading-none rounded-[2px] ${
          duration === 'LIVE'
            ? 'bg-red-600 text-white font-semibold'
            : 'bg-black/85 text-white'
        }`}
      >
        {duration || 'Video'}
      </span>
    </div>
  );
}

interface YouTubeAppProps {
  initialQuery?: string;
}

export function YouTubeApp({ initialQuery }: YouTubeAppProps) {
  const [section, setSection] = useState<NavSection>(initialQuery ? 'search' : 'home');
  const [activeTopic, setActiveTopic] = useState<string>('Trending');
  const [feedVideos, setFeedVideos] = useState<YouTubeVideoItem[]>(YOUTUBE_CATALOG);
  const feedVideosRef = useRef<YouTubeVideoItem[]>(feedVideos);
  feedVideosRef.current = feedVideos;
  const [searchResults, setSearchResults] = useState<YouTubeVideoItem[]>([]);
  const [subVideos, setSubVideos] = useState<YouTubeVideoItem[]>([]);
  const [relatedVideos, setRelatedVideos] = useState<YouTubeVideoItem[]>([]);

  // Start with NO video autoplaying unless explicitly launched with an initialQuery
  const [activeVideo, setActiveVideo] = useState<YouTubeVideoItem | null>(null);
  const [theaterMode, setTheaterMode] = useState(false);
  const [autoplayEnabled, setAutoplayEnabled] = useState(true);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [descExpanded, setDescExpanded] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [searchInput, setSearchInput] = useState(initialQuery ?? '');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [likedIds, setLikedIds] = useState<Record<string, boolean>>(
    () => safeLocalStorageGet<Record<string, boolean>>(LIKED_KEY) ?? {}
  );
  const [savedVideos, setSavedVideos] = useState<YouTubeVideoItem[]>(() => {
    const stored = safeLocalStorageGet<YouTubeVideoItem[]>(SAVED_KEY);
    return Array.isArray(stored) ? stored : [];
  });
  const [subscribedChannels, setSubscribedChannels] = useState<string[]>(() => {
    const stored = safeLocalStorageGet<string[]>(SUBS_KEY);
    return Array.isArray(stored) ? stored : [];
  });
  const [watchHistory, setWatchHistory] = useState<WatchedVideoItem[]>(() => {
    const stored = safeLocalStorageGet<WatchedVideoItem[]>(HISTORY_KEY);
    return Array.isArray(stored) ? stored : [];
  });
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    const stored = safeLocalStorageGet<string[]>(SEARCH_HISTORY_KEY);
    return Array.isArray(stored) ? stored : [];
  });
  const [commentsByVideo, setCommentsByVideo] = useState<Record<string, YouTubeComment[]>>(
    () => safeLocalStorageGet<Record<string, YouTubeComment[]>>(COMMENTS_KEY) ?? {}
  );
  const [commentInput, setCommentInput] = useState('');
  const [selectedSubChannel, setSelectedSubChannel] = useState<string>('ALL');
  const [currentUser, setCurrentUser] = useState<User | null>(() => auth.currentUser);
  const [localProfile, setLocalProfile] = useState<LocalYouTubeProfile | null>(() => {
    const stored = safeLocalStorageGet<LocalYouTubeProfile | null>(PROFILE_KEY);
    return stored && typeof stored.displayName === 'string' && stored.displayName.trim()
      ? stored
      : null;
  });
  const [preferences, setPreferences] = useState<YouTubeAccountPreferences>(() =>
    sanitizePreferences(safeLocalStorageGet<Partial<YouTubeAccountPreferences>>(PREFS_KEY))
  );
  const [accountsVault, setAccountsVault] = useState<Record<string, StoredAccountVaultEntry>>(
    () => safeLocalStorageGet<Record<string, StoredAccountVaultEntry>>(ACCOUNTS_VAULT_KEY) ?? {}
  );
  const [signInModalOpen, setSignInModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'account' | 'preferences'>('account');
  const [profileNameInput, setProfileNameInput] = useState('');
  const [profileHandleInput, setProfileHandleInput] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [youtubeToken, setYoutubeToken] = useState<string | null>(() => getYouTubeAccessToken());
  const [googlePlaylists, setGooglePlaylists] = useState<YouTubePlaylistEntry[]>([]);
  const [loadingPlaylists, setLoadingPlaylists] = useState(false);
  const [playlistError, setPlaylistError] = useState<string | null>(null);
  const [selectedPlaylist, setSelectedPlaylist] = useState<YouTubePlaylistEntry | null>(null);
  const [playlistVideos, setPlaylistVideos] = useState<YouTubeVideoItem[]>([]);
  const [loadingPlaylistVideos, setLoadingPlaylistVideos] = useState(false);
  const [playlistFilterPrefsOnly, setPlaylistFilterPrefsOnly] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
    const unsubYt = subscribeYouTubeAccessToken((token) => {
      setYoutubeToken(token);
    });
    return () => {
      unsub();
      unsubYt();
    };
  }, []);

  const activeAccount = useMemo(() => {
    if (currentUser) {
      return {
        key: `google_${currentUser.uid}`,
        displayName:
          currentUser.displayName || currentUser.email?.split('@')[0] || 'Google Account',
        subtitle: currentUser.email || 'Google Account',
        photoURL: currentUser.photoURL || null,
        isGoogle: true,
      };
    }
    if (localProfile && localProfile.displayName.trim()) {
      const cleanName = localProfile.displayName.trim();
      const rawHandle = localProfile.handle.trim();
      const fallbackHandle = `@${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'channel'}`;
      return {
        key: `profile_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
        displayName: cleanName,
        subtitle: rawHandle ? (rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`) : fallbackHandle,
        photoURL: null,
        isGoogle: false,
      };
    }
    return null;
  }, [currentUser, localProfile]);

  const activeAccountKey = activeAccount?.key ?? 'guest';
  const lastLoadedAccountKeyRef = useRef<string>('guest');
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const accountsVaultRef = useRef(accountsVault);
  accountsVaultRef.current = accountsVault;

  // Keep autoplayEnabled synced with account preferences
  useEffect(() => {
    setAutoplayEnabled(preferences.autoplayEnabled);
  }, [preferences.autoplayEnabled]);

  const handleGoogleSignIn = useCallback(async () => {
    setAuthLoading(true);
    setAuthNotice(null);
    try {
      const ytAuth = await googleYouTubeSignIn();
      if (ytAuth) {
        setCurrentUser(ytAuth.user);
        setYoutubeToken(ytAuth.accessToken);
        setModalTab('account');
        return;
      }
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (/popup-closed-by-user|cancelled-popup-request/i.test(`${code} ${msg}`)) {
        setAuthNotice(
          'Google sign-in popup was closed. Try again or sign in instantly with a Channel Profile below.'
        );
      } else if (/popup-blocked/i.test(`${code} ${msg}`)) {
        setAuthNotice(
          'Your browser blocked the Google popup. Use a Channel Profile below for instant sign-in.'
        );
      } else if (/unauthorized-domain|operation-not-supported/i.test(`${code} ${msg}`)) {
        setAuthNotice(
          'Google OAuth popups are restricted in this preview frame. Sign in instantly with a Channel Profile below.'
        );
      } else {
        try {
          const user = await googleBasicSignIn();
          if (user) {
            setCurrentUser(user);
            setModalTab('account');
            setAuthNotice(
              'Signed into Google profile, but YouTube permissions were not granted yet. Click Sync Google YouTube Data to import favorites & playlists.'
            );
            return;
          }
        } catch {
          // fall through to generic notice
        }
        setAuthNotice(
          msg || 'Google sign-in could not complete right now. You can sign in instantly with a Channel Profile below.'
        );
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const handleLocalProfileSignIn = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const cleanName = profileNameInput.trim();
      if (!cleanName) {
        setAuthNotice('Enter a display name to sign in with your Channel Profile.');
        return;
      }
      const cleanHandle = profileHandleInput.trim();
      setLocalProfile({
        displayName: cleanName,
        handle: cleanHandle,
      });
      setProfileNameInput('');
      setProfileHandleInput('');
      setAuthNotice(null);
      setModalTab('preferences');
    },
    [profileNameInput, profileHandleInput]
  );

  const handleSignOut = useCallback(async () => {
    setAuthNotice(null);
    setLocalProfile(null);
    if (currentUser) {
      await logout().catch(() => {});
    }
    setSignInModalOpen(false);
  }, [currentUser]);

  const appliedInitialRef = useRef<string | undefined>(undefined);
  const feedAbortRef = useRef<AbortController | null>(null);
  const syncedTokenRef = useRef<string | null>(null);
  const syncGoogleYouTubeAccountRef = useRef<
    (tokenOverride?: string, targetUid?: string) => Promise<void>
  >(async () => {});
  const playerIframeRef = useRef<HTMLIFrameElement | null>(null);
  const hydratedRef = useRef(false);
  const [hydrated, setHydrated] = useState(false);
  const initialLocalStateRef = useRef({
    liked: safeLocalStorageGet<Record<string, boolean>>(LIKED_KEY) !== null,
    saved: safeLocalStorageGet<YouTubeVideoItem[]>(SAVED_KEY) !== null,
    subs: safeLocalStorageGet<string[]>(SUBS_KEY) !== null,
    history: safeLocalStorageGet<WatchedVideoItem[]>(HISTORY_KEY) !== null,
    searchHistory: safeLocalStorageGet<string[]>(SEARCH_HISTORY_KEY) !== null,
    comments: safeLocalStorageGet<Record<string, YouTubeComment[]>>(COMMENTS_KEY) !== null,
    profile: safeLocalStorageGet<LocalYouTubeProfile | null>(PROFILE_KEY) !== null,
    prefs: safeLocalStorageGet<Partial<YouTubeAccountPreferences>>(PREFS_KEY) !== null,
    vault: safeLocalStorageGet<Record<string, StoredAccountVaultEntry>>(ACCOUNTS_VAULT_KEY) !== null,
  });

  // Hydrate all persisted YouTube state from IndexedDB / Server Vault on mount
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      readCustomizationIDB<Record<string, boolean>>(LIKED_KEY),
      readCustomizationIDB<YouTubeVideoItem[]>(SAVED_KEY),
      readCustomizationIDB<string[]>(SUBS_KEY),
      readCustomizationIDB<WatchedVideoItem[]>(HISTORY_KEY),
      readCustomizationIDB<string[]>(SEARCH_HISTORY_KEY),
      readCustomizationIDB<Record<string, YouTubeComment[]>>(COMMENTS_KEY),
      readCustomizationIDB<LocalYouTubeProfile | null>(PROFILE_KEY),
      readCustomizationIDB<Partial<YouTubeAccountPreferences>>(PREFS_KEY),
      readCustomizationIDB<Record<string, StoredAccountVaultEntry>>(ACCOUNTS_VAULT_KEY),
    ]).then(([liked, saved, subs, history, searches, comments, profile, prefs, vault]) => {
      if (cancelled) return;
      hydratedRef.current = true;
      setHydrated(true);
      if (liked && typeof liked === 'object' && !initialLocalStateRef.current.liked) {
        setLikedIds(liked);
        safeLocalStorageSet(LIKED_KEY, liked);
      }
      if (Array.isArray(saved) && !initialLocalStateRef.current.saved) {
        setSavedVideos(saved);
        safeLocalStorageSet(SAVED_KEY, saved);
      }
      if (Array.isArray(subs) && !initialLocalStateRef.current.subs) {
        setSubscribedChannels(subs);
        safeLocalStorageSet(SUBS_KEY, subs);
      }
      if (Array.isArray(history) && !initialLocalStateRef.current.history) {
        setWatchHistory(history);
        safeLocalStorageSet(HISTORY_KEY, history);
      }
      if (Array.isArray(searches) && !initialLocalStateRef.current.searchHistory) {
        setSearchHistory(searches);
        safeLocalStorageSet(SEARCH_HISTORY_KEY, searches);
      }
      if (comments && typeof comments === 'object' && !initialLocalStateRef.current.comments) {
        setCommentsByVideo(comments);
        safeLocalStorageSet(COMMENTS_KEY, comments);
      }
      if (
        profile &&
        typeof profile === 'object' &&
        typeof profile.displayName === 'string' &&
        profile.displayName.trim() &&
        !initialLocalStateRef.current.profile
      ) {
        setLocalProfile(profile);
        safeLocalStorageSet(PROFILE_KEY, profile);
      }
      if (prefs && typeof prefs === 'object' && !initialLocalStateRef.current.prefs) {
        const cleanPrefs = sanitizePreferences(prefs);
        setPreferences(cleanPrefs);
        safeLocalStorageSet(PREFS_KEY, cleanPrefs);
      }
      if (vault && typeof vault === 'object' && !initialLocalStateRef.current.vault) {
        setAccountsVault(vault);
        safeLocalStorageSet(ACCOUNTS_VAULT_KEY, vault);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function createDefaultAccountVaultEntry(): StoredAccountVaultEntry {
    return {
      preferences: { ...DEFAULT_PREFERENCES },
      likedIds: {},
      savedVideos: [],
      subscribedChannels: [],
      watchHistory: [],
      searchHistory: [],
      googlePlaylists: [],
    };
  }

// Load account-specific state & preferences on switch, and persist active account into vault
  useEffect(() => {
    if (!hydrated) return;
    if (lastLoadedAccountKeyRef.current !== activeAccountKey) {
      lastLoadedAccountKeyRef.current = activeAccountKey;
      const existing = accountsVaultRef.current[activeAccountKey];
      setSelectedPlaylist(null);
      setPlaylistVideos([]);
      setPlaylistError(null);
      if (existing) {
        setPreferences(sanitizePreferences(existing.preferences));
        setLikedIds(existing.likedIds ?? {});
        setSavedVideos(Array.isArray(existing.savedVideos) ? existing.savedVideos : []);
        setSubscribedChannels(Array.isArray(existing.subscribedChannels) ? existing.subscribedChannels : []);
        setWatchHistory(Array.isArray(existing.watchHistory) ? existing.watchHistory : []);
        setSearchHistory(Array.isArray(existing.searchHistory) ? existing.searchHistory : []);
        setGooglePlaylists(Array.isArray(existing.googlePlaylists) ? existing.googlePlaylists : []);
        return;
      }
      const seeded = createDefaultAccountVaultEntry();
      setPreferences(seeded.preferences);
      setLikedIds(seeded.likedIds);
      setSavedVideos(seeded.savedVideos);
      setSubscribedChannels(seeded.subscribedChannels);
      setWatchHistory(seeded.watchHistory);
      setSearchHistory(seeded.searchHistory);
      setGooglePlaylists(Array.isArray(seeded.googlePlaylists) ? seeded.googlePlaylists : []);
      return;
    }

    setAccountsVault((prev) => ({
      ...prev,
      [activeAccountKey]: {
        preferences,
        likedIds,
        savedVideos,
        subscribedChannels,
        watchHistory,
        searchHistory,
        googlePlaylists,
      },
    }));
  }, [
    hydrated,
    activeAccountKey,
    preferences,
    likedIds,
    savedVideos,
    subscribedChannels,
    watchHistory,
    searchHistory,
    googlePlaylists,
  ]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(LIKED_KEY, likedIds);
    void writeCustomizationIDB(LIKED_KEY, likedIds);
  }, [likedIds]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(SAVED_KEY, savedVideos);
    void writeCustomizationIDB(SAVED_KEY, savedVideos);
  }, [savedVideos]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(SUBS_KEY, subscribedChannels);
    void writeCustomizationIDB(SUBS_KEY, subscribedChannels);
  }, [subscribedChannels]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(HISTORY_KEY, watchHistory);
    void writeCustomizationIDB(HISTORY_KEY, watchHistory);
  }, [watchHistory]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(SEARCH_HISTORY_KEY, searchHistory);
    void writeCustomizationIDB(SEARCH_HISTORY_KEY, searchHistory);
  }, [searchHistory]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(COMMENTS_KEY, commentsByVideo);
    void writeCustomizationIDB(COMMENTS_KEY, commentsByVideo);
  }, [commentsByVideo]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(PROFILE_KEY, localProfile);
    void writeCustomizationIDB(PROFILE_KEY, localProfile);
  }, [localProfile]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(PREFS_KEY, preferences);
    void writeCustomizationIDB(PREFS_KEY, preferences);
  }, [preferences]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeLocalStorageSet(ACCOUNTS_VAULT_KEY, accountsVault);
    void writeCustomizationIDB(ACCOUNTS_VAULT_KEY, accountsVault);
  }, [accountsVault]);

  const fetchVideosQuery = useCallback(
    async (
      query: string,
      categoryLabel: string,
      externalSignal?: AbortSignal
    ): Promise<YouTubeVideoItem[]> => {
      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort();
        } else {
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
      }
      const timeoutId = window.setTimeout(() => controller.abort(), 8500);
      try {
        const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(query)}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as {
          videos?: Array<Omit<YouTubeVideoItem, 'category'>>;
          error?: string;
        };
        if (!res.ok || !Array.isArray(data.videos)) {
          throw new Error(data.error || 'Could not load YouTube videos.');
        }
        return data.videos.map((v) => ({ ...v, category: categoryLabel }));
      } finally {
        window.clearTimeout(timeoutId);
        if (externalSignal) {
          externalSignal.removeEventListener('abort', onExternalAbort);
        }
      }
    },
    []
  );

  const personalizedTopic = useMemo(() => {
    const chosen = preferences.preferredTopics
      .map((label) => FEED_TOPICS.find((t) => t.label === label)?.label)
      .filter((v): v is string => Boolean(v));
    const subTerms = subscribedChannels.slice(0, 2);
    const combinedQuery = [...chosen.slice(0, 3), ...subTerms].join(' ').trim();
    return {
      label: 'For You',
      query: combinedQuery ? `${combinedQuery} 4k highlights` : FEED_TOPICS[0].query,
    };
  }, [preferences.preferredTopics, subscribedChannels]);

  const orderedFeedTopics = useMemo(() => {
    const preferredSet = new Set(preferences.preferredTopics);
    const preferredItems = FEED_TOPICS.filter((t) => preferredSet.has(t.label));
    const remainingItems = FEED_TOPICS.filter((t) => !preferredSet.has(t.label));
    return [personalizedTopic, ...preferredItems, ...remainingItems];
  }, [personalizedTopic, preferences.preferredTopics]);

  // Open a video explicitly (user clicked or direct URL launched)
  const openVideoWatch = useCallback(
    async (video: YouTubeVideoItem, queueOverride?: YouTubeVideoItem[]) => {
      setActiveVideo(video);
      setTheaterMode(preferencesRef.current.defaultTheaterMode);
      setDescExpanded(false);
      setCopiedLink(false);
      setReloadNonce(0);
      setSuggestionsOpen(false);
      if (preferencesRef.current.saveWatchHistory) {
        setWatchHistory((prev) => {
          const entry: WatchedVideoItem = { ...video, watchedAt: new Date().toISOString() };
          return [entry, ...prev.filter((v) => v.youtubeId !== video.youtubeId)].slice(0, 60);
        });
      }

      if (Array.isArray(queueOverride) && queueOverride.length > 0) {
        setRelatedVideos(queueOverride.filter((item) => item.youtubeId !== video.youtubeId));
        setLoadingRelated(false);
        return;
      }

      setLoadingRelated(true);
      setRelatedVideos([]);
      try {
        const res = await fetch(`/api/youtube/video?id=${encodeURIComponent(video.youtubeId)}`);
        const data = (await res.json()) as {
          video?: Omit<YouTubeVideoItem, 'category'>;
          relatedVideos?: Array<Omit<YouTubeVideoItem, 'category'>>;
        };
        if (data.video) {
          const enriched: YouTubeVideoItem = {
            ...video,
            ...data.video,
            category: video.category,
            duration: video.duration && video.duration !== 'Video' ? video.duration : data.video.duration,
          };
          setActiveVideo((curr) => (curr?.youtubeId === video.youtubeId ? enriched : curr));
        }
        const rel = Array.isArray(data.relatedVideos)
          ? data.relatedVideos.map((r) => ({ ...r, category: 'Related' }))
          : [];
        if (rel.length > 0) {
          setRelatedVideos(rel);
        } else {
          const fallbackQuery = `${video.channel} ${video.title.split(/\s+/).slice(0, 4).join(' ')}`.trim();
          const searched = await fetchVideosQuery(fallbackQuery, 'Related').catch(() => []);
          setRelatedVideos(searched.filter((s) => s.youtubeId !== video.youtubeId).slice(0, 14));
        }
      } catch {
        setRelatedVideos(
          feedVideosRef.current.filter((v) => v.youtubeId !== video.youtubeId).slice(0, 12)
        );
      } finally {
        setLoadingRelated(false);
      }
    },
    [fetchVideosQuery]
  );

  // Sync Playlists, Liked/Favorite Videos, Subscriptions, Activities, and Inferred Preferences from Google YouTube API v3
  const fetchGooglePlaylists = useCallback(
    async (tokenOverride?: string, targetUid?: string) => {
      const token = tokenOverride ?? youtubeToken ?? getYouTubeAccessToken();
      if (!token) {
        setPlaylistError('Connect your Google YouTube account to sync your favorites, subscriptions, and playlists.');
        return;
      }
      setLoadingPlaylists(true);
      setPlaylistError(null);
      const headers = { Authorization: `Bearer ${token}` };
      const topicTexts: string[] = [];
      let playlistsUnauthorized = false;

      try {
        const [playlistsRes, likesRes, subsRes, channelsRes, activitiesRes] =
          await Promise.allSettled([
            fetch(
              'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails,status&mine=true&maxResults=25',
              { headers, signal: AbortSignal.timeout(8500) }
            ),
            fetch(
              'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&myRating=like&maxResults=25',
              { headers, signal: AbortSignal.timeout(8500) }
            ),
            fetch(
              'https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=50',
              { headers, signal: AbortSignal.timeout(8500) }
            ),
            fetch(
              'https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&mine=true',
              { headers, signal: AbortSignal.timeout(8500) }
            ),
            fetch(
              'https://www.googleapis.com/youtube/v3/activities?part=snippet,contentDetails&mine=true&maxResults=25',
              { headers, signal: AbortSignal.timeout(8500) }
            ),
          ]);

        // 1. Playlists
        if (playlistsRes.status === 'fulfilled') {
          const res = playlistsRes.value;
          const data = (await res.json().catch(() => ({}))) as {
            items?: Array<{
              id?: string;
              snippet?: {
                title?: string;
                description?: string;
                channelTitle?: string;
                publishedAt?: string;
                thumbnails?: {
                  medium?: { url?: string };
                  high?: { url?: string };
                  default?: { url?: string };
                };
              };
              contentDetails?: { itemCount?: number };
              status?: { privacyStatus?: string };
            }>;
            error?: { message?: string };
          };
          if (res.status === 401 || res.status === 403) {
            playlistsUnauthorized = true;
            setPlaylistError(
              data.error?.message || `Google YouTube API returned HTTP ${res.status}.`
            );
          } else if (res.ok) {
            const mapped: YouTubePlaylistEntry[] = (data.items ?? [])
              .filter((item) => Boolean(item.id))
              .map((item) => {
                const thumbs = item.snippet?.thumbnails;
                topicTexts.push(`${item.snippet?.title ?? ''} ${item.snippet?.description ?? ''}`);
                return {
                  id: String(item.id),
                  title: item.snippet?.title || 'Untitled Playlist',
                  description: item.snippet?.description || '',
                  thumbnail:
                    thumbs?.high?.url ||
                    thumbs?.medium?.url ||
                    thumbs?.default?.url ||
                    '',
                  itemCount: item.contentDetails?.itemCount ?? 0,
                  channelTitle: item.snippet?.channelTitle || 'YouTube',
                  privacyStatus: item.status?.privacyStatus,
                  publishedAt: item.snippet?.publishedAt,
                };
              });
            setGooglePlaylists(mapped);
          }
        }

        if (playlistsUnauthorized) {
          clearYouTubeAccessToken();
          return;
        }

        const syncedLikedVideos: YouTubeVideoItem[] = [];
        const syncedActivityItems: WatchedVideoItem[] = [];

        // 2. Liked / Favorite Videos
        if (likesRes.status === 'fulfilled' && likesRes.value.ok) {
          const likeData = (await likesRes.value.json().catch(() => ({}))) as {
            items?: Array<{
              id?: string;
              snippet?: {
                title?: string;
                description?: string;
                channelTitle?: string;
                publishedAt?: string;
                thumbnails?: {
                  high?: { url?: string };
                  medium?: { url?: string };
                  default?: { url?: string };
                };
              };
              contentDetails?: { duration?: string };
              statistics?: { viewCount?: string };
            }>;
          };
          for (const item of likeData.items ?? []) {
            if (!item.id) continue;
            const title = item.snippet?.title || `Video (${item.id})`;
            const channel = item.snippet?.channelTitle || 'YouTube';
            topicTexts.push(`${title} ${channel} ${item.snippet?.description ?? ''}`);
            const thumbs = item.snippet?.thumbnails;
            syncedLikedVideos.push({
              id: item.id,
              youtubeId: item.id,
              title,
              channel,
              category: 'Favorites',
              duration: parseIsoDuration(item.contentDetails?.duration),
              views: formatYouTubeViewCount(item.statistics?.viewCount),
              published: item.snippet?.publishedAt ? item.snippet.publishedAt.slice(0, 10) : '',
              thumbnail:
                thumbs?.high?.url ||
                thumbs?.medium?.url ||
                thumbs?.default?.url ||
                `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`,
              description: item.snippet?.description || '',
            });
          }
        }

        // 3. Channel Favorites playlist (if Google exposes one on the user's channel)
        if (channelsRes.status === 'fulfilled' && channelsRes.value.ok) {
          const chData = (await channelsRes.value.json().catch(() => ({}))) as {
            items?: Array<{
              contentDetails?: {
                relatedPlaylists?: { favorites?: string };
              };
            }>;
          };
          const favPlaylistId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.favorites;
          if (favPlaylistId) {
            const favRes = await fetch(
              `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(
                favPlaylistId
              )}&maxResults=25`,
              { headers, signal: AbortSignal.timeout(7000) }
            ).catch(() => null);
            if (favRes && favRes.ok) {
              const favData = (await favRes.json().catch(() => ({}))) as {
                items?: Array<{
                  snippet?: {
                    title?: string;
                    description?: string;
                    channelTitle?: string;
                    videoOwnerChannelTitle?: string;
                    publishedAt?: string;
                    thumbnails?: {
                      high?: { url?: string };
                      medium?: { url?: string };
                      default?: { url?: string };
                    };
                    resourceId?: { videoId?: string };
                  };
                  contentDetails?: { videoId?: string };
                }>;
              };
              for (const item of favData.items ?? []) {
                const videoId =
                  item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '';
                const title = item.snippet?.title || '';
                if (!videoId || title === 'Deleted video' || title === 'Private video') continue;
                const thumbs = item.snippet?.thumbnails;
                topicTexts.push(title);
                syncedLikedVideos.push({
                  id: videoId,
                  youtubeId: videoId,
                  title,
                  channel:
                    item.snippet?.videoOwnerChannelTitle ||
                    item.snippet?.channelTitle ||
                    'YouTube',
                  category: 'Favorites',
                  duration: 'Video',
                  views: 'Favorite',
                  published: item.snippet?.publishedAt ? item.snippet.publishedAt.slice(0, 10) : '',
                  thumbnail:
                    thumbs?.high?.url ||
                    thumbs?.medium?.url ||
                    thumbs?.default?.url ||
                    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                  description: item.snippet?.description || '',
                });
              }
            }
          }
        }

        if (syncedLikedVideos.length > 0) {
          setLikedIds((prev) => {
            const next = { ...prev };
            for (const v of syncedLikedVideos) next[v.youtubeId] = true;
            return next;
          });
          setSavedVideos((prev) => {
            const seen = new Set(prev.map((v) => v.youtubeId));
            const additions = syncedLikedVideos.filter((v) => !seen.has(v.youtubeId));
            return [...additions, ...prev];
          });
        }

        // 4. Subscriptions
        if (subsRes.status === 'fulfilled' && subsRes.value.ok) {
          const subData = (await subsRes.value.json().catch(() => ({}))) as {
            items?: Array<{
              snippet?: { title?: string; description?: string };
            }>;
          };
          const channels = (subData.items ?? [])
            .map((item) => {
              if (item.snippet?.title) {
                topicTexts.push(`${item.snippet.title} ${item.snippet.description ?? ''}`);
              }
              return item.snippet?.title?.trim() ?? '';
            })
            .filter(Boolean);
          if (channels.length > 0) {
            setSubscribedChannels((prev) => {
              const seen = new Set(prev);
              const additions = channels.filter((c) => !seen.has(c));
              return [...channels.filter((c) => seen.has(c)), ...additions, ...prev.filter((c) => !channels.includes(c))];
            });
          }
        }

        // 5. Recent Activities (real YouTube Data API activity feed)
        if (activitiesRes.status === 'fulfilled' && activitiesRes.value.ok) {
          const actData = (await activitiesRes.value.json().catch(() => ({}))) as {
            items?: Array<{
              snippet?: {
                title?: string;
                description?: string;
                channelTitle?: string;
                publishedAt?: string;
                thumbnails?: {
                  high?: { url?: string };
                  medium?: { url?: string };
                  default?: { url?: string };
                };
              };
              contentDetails?: {
                upload?: { videoId?: string };
                like?: { resourceId?: { videoId?: string } };
                favorite?: { resourceId?: { videoId?: string } };
                playlistItem?: { resourceId?: { videoId?: string } };
                recommendation?: { resourceId?: { videoId?: string } };
              };
            }>;
          };
          for (const act of actData.items ?? []) {
            const videoId =
              act.contentDetails?.like?.resourceId?.videoId ||
              act.contentDetails?.favorite?.resourceId?.videoId ||
              act.contentDetails?.playlistItem?.resourceId?.videoId ||
              act.contentDetails?.recommendation?.resourceId?.videoId ||
              act.contentDetails?.upload?.videoId ||
              '';
            const title = act.snippet?.title || '';
            if (!videoId || !title) continue;
            const thumbs = act.snippet?.thumbnails;
            topicTexts.push(title);
            syncedActivityItems.push({
              id: videoId,
              youtubeId: videoId,
              title,
              channel: act.snippet?.channelTitle || 'YouTube',
              category: 'Activity',
              duration: 'Video',
              views: 'Recent Activity',
              published: act.snippet?.publishedAt ? act.snippet.publishedAt.slice(0, 10) : '',
              thumbnail:
                thumbs?.high?.url ||
                thumbs?.medium?.url ||
                thumbs?.default?.url ||
                `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
              description: act.snippet?.description || '',
              watchedAt: act.snippet?.publishedAt || new Date().toISOString(),
            });
          }
        }

        if (syncedActivityItems.length > 0 && preferencesRef.current.saveWatchHistory) {
          setWatchHistory((prev) => {
            const seen = new Set(prev.map((v) => v.youtubeId));
            const additions = syncedActivityItems.filter((v) => !seen.has(v.youtubeId));
            return [...prev, ...additions].slice(0, 80);
          });
        }

        // 6. Auto-infer Preferences from real Google YouTube topics when no custom topics saved yet
        const accountLookupKey = targetUid ? `google_${targetUid}` : activeAccountKey;
        const hadExistingAccountPrefs = Boolean(
          accountsVaultRef.current[accountLookupKey]?.preferences?.preferredTopics?.length
        );
        if (topicTexts.length > 0 && !hadExistingAccountPrefs) {
          const inferred = inferPreferredTopicsFromTexts(topicTexts);
          setPreferences((prev) => ({
            ...prev,
            preferredTopics: inferred,
          }));
        }

        setAuthNotice(
          'Synced your Google YouTube playlists, favorites, subscriptions, and activity. Note: Google blocks third-party API access to private youtube.com Watch History, so Saffonixos also saves everything you watch here to your account.'
        );
      } catch (err) {
        setPlaylistError(
          err instanceof Error ? err.message : 'Unable to sync Google YouTube account data.'
        );
      } finally {
        setLoadingPlaylists(false);
      }
    },
    [youtubeToken, activeAccountKey]
  );

  syncGoogleYouTubeAccountRef.current = fetchGooglePlaylists;

  useEffect(() => {
    if (!youtubeToken || syncedTokenRef.current === youtubeToken) return;
    syncedTokenRef.current = youtubeToken;
    void fetchGooglePlaylists(youtubeToken, currentUser?.uid);
  }, [youtubeToken, currentUser?.uid, fetchGooglePlaylists]);

  const handleConnectYouTubePlaylists = useCallback(async () => {
    setAuthLoading(true);
    setPlaylistError(null);
    setAuthNotice(null);
    try {
      const res = await googleYouTubeSignIn();
      if (res) {
        setCurrentUser(res.user);
        setYoutubeToken(res.accessToken);
        await fetchGooglePlaylists(res.accessToken, res.user.uid);
      }
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (/popup-closed-by-user|cancelled-popup-request/i.test(`${code} ${msg}`)) {
        setPlaylistError('Google authorization popup was closed before completing.');
      } else if (/popup-blocked/i.test(`${code} ${msg}`)) {
        setPlaylistError('Your browser blocked the Google OAuth popup. Allow popups and try again.');
      } else {
        setPlaylistError(msg || 'Could not authorize Google YouTube access.');
      }
    } finally {
      setAuthLoading(false);
    }
  }, [fetchGooglePlaylists]);

  const openGooglePlaylist = useCallback(
    async (playlist: YouTubePlaylistEntry) => {
      setSelectedPlaylist(playlist);
      const token = youtubeToken ?? getYouTubeAccessToken();
      if (!token) {
        setPlaylistVideos([]);
        setPlaylistError('Authorize Google YouTube to load videos inside this playlist.');
        return;
      }
      setLoadingPlaylistVideos(true);
      setPlaylistError(null);
      try {
        const res = await fetch(
          `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(
            playlist.id
          )}&maxResults=25`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );
        const data = (await res.json()) as {
          items?: Array<{
            id?: string;
            snippet?: {
              title?: string;
              description?: string;
              channelTitle?: string;
              videoOwnerChannelTitle?: string;
              publishedAt?: string;
              thumbnails?: {
                high?: { url?: string };
                medium?: { url?: string };
                default?: { url?: string };
              };
              resourceId?: { videoId?: string };
            };
            contentDetails?: { videoId?: string };
          }>;
          error?: { message?: string };
        };

        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            clearYouTubeAccessToken();
          }
          throw new Error(
            data.error?.message || `Could not load playlist items (HTTP ${res.status}).`
          );
        }

        const videos: YouTubeVideoItem[] = [];
        for (const item of data.items ?? []) {
          const videoId =
            item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '';
          const title = item.snippet?.title || '';
          if (!videoId || title === 'Deleted video' || title === 'Private video') continue;
          const thumbs = item.snippet?.thumbnails;
          videos.push({
            id: videoId,
            youtubeId: videoId,
            title: title || `Video (${videoId})`,
            channel:
              item.snippet?.videoOwnerChannelTitle ||
              item.snippet?.channelTitle ||
              playlist.channelTitle,
            category: playlist.title,
            duration: 'Video',
            views: playlist.title,
            published: item.snippet?.publishedAt
              ? item.snippet.publishedAt.slice(0, 10)
              : '',
            thumbnail:
              thumbs?.high?.url ||
              thumbs?.medium?.url ||
              thumbs?.default?.url ||
              `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            description: item.snippet?.description || '',
          });
        }
        setPlaylistVideos(videos);
      } catch (err) {
        setPlaylistError(
          err instanceof Error ? err.message : 'Unable to load playlist videos.'
        );
      } finally {
        setLoadingPlaylistVideos(false);
      }
    },
    [youtubeToken]
  );

  // Auto-sync playlists when user opens Playlists tab with a live Google YouTube token
  useEffect(() => {
    if (section === 'playlists' && !activeVideo && youtubeToken && googlePlaylists.length === 0 && !loadingPlaylists) {
      void fetchGooglePlaylists(youtubeToken);
    }
  }, [section, activeVideo, youtubeToken, googlePlaylists.length, loadingPlaylists, fetchGooglePlaylists]);

  const playlistMatchesPreferences = useCallback(
    (pl: YouTubePlaylistEntry) => {
      const hay = `${pl.title} ${pl.description}`.toLowerCase();
      return preferences.preferredTopics.some((topic) =>
        hay.includes(topic.toLowerCase().replace(/\s*4k$/, ''))
      );
    },
    [preferences.preferredTopics]
  );

  const orderedGooglePlaylists = useMemo(() => {
    const sorted = [...googlePlaylists].sort((a, b) => {
      const aMatch = playlistMatchesPreferences(a) ? 1 : 0;
      const bMatch = playlistMatchesPreferences(b) ? 1 : 0;
      return bMatch - aMatch;
    });
    return playlistFilterPrefsOnly
      ? sorted.filter((pl) => playlistMatchesPreferences(pl))
      : sorted;
  }, [googlePlaylists, playlistFilterPrefsOnly, playlistMatchesPreferences]);

  const handleLoadTopic = useCallback(
    async (topic: { label: string; query: string }) => {
      feedAbortRef.current?.abort();
      const controller = new AbortController();
      feedAbortRef.current = controller;
      setActiveTopic(topic.label);
      setLoadingFeed(true);
      setFeedError(null);
      try {
        const items = await fetchVideosQuery(topic.query, topic.label, controller.signal);
        if (feedAbortRef.current !== controller) return;
        if (items.length > 0) {
          setFeedVideos(items);
        } else {
          setFeedError(`No videos found for ${topic.label}.`);
        }
      } catch (err) {
        if (feedAbortRef.current !== controller || controller.signal.aborted) return;
        setFeedError(err instanceof Error ? err.message : 'Unable to load YouTube feed.');
      } finally {
        if (feedAbortRef.current === controller) {
          feedAbortRef.current = null;
          setLoadingFeed(false);
        }
      }
    },
    [fetchVideosQuery]
  );

  const executeSearch = useCallback(
    async (rawQuery: string, autoPlayTop = false) => {
      const q = rawQuery.trim();
      if (!q) return;
      setSuggestionsOpen(false);
      setSearchError(null);

      const extractedId = extractYouTubeId(q);
      if (extractedId) {
        setLoadingFeed(true);
        try {
          const res = await fetch(`/api/youtube/video?id=${encodeURIComponent(extractedId)}`, {
            signal: AbortSignal.timeout(8500),
          });
          const data = (await res.json()) as { video?: Omit<YouTubeVideoItem, 'category'> };
          const loaded: YouTubeVideoItem = {
            id: extractedId,
            youtubeId: extractedId,
            title: data.video?.title || `YouTube Video (${extractedId})`,
            channel: data.video?.channel || 'YouTube',
            subscriberCount: data.video?.subscriberCount,
            category: 'Direct URL',
            duration: data.video?.duration || 'Video',
            views: data.video?.views || 'YouTube',
            published: data.video?.published || 'Loaded',
            thumbnail:
              data.video?.thumbnail || `https://i.ytimg.com/vi/${extractedId}/hqdefault.jpg`,
            description: data.video?.description || `Playing YouTube video ${extractedId}.`,
          };
          await openVideoWatch(loaded);
        } finally {
          setLoadingFeed(false);
        }
        return;
      }

      feedAbortRef.current?.abort();
      const controller = new AbortController();
      feedAbortRef.current = controller;
      setSection('search');
      setActiveVideo(null);
      setLoadingFeed(true);
      if (preferencesRef.current.saveSearchHistory) {
        setSearchHistory((prev) =>
          [q, ...prev.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, 14)
        );
      }
      try {
        const results = await fetchVideosQuery(q, 'Search', controller.signal);
        if (feedAbortRef.current !== controller) return;
        setSearchResults(results);
        if (results.length === 0) {
          setSearchError(`No YouTube videos found for "${q}".`);
        } else if (autoPlayTop) {
          await openVideoWatch(results[0]);
        }
      } catch (err) {
        if (feedAbortRef.current !== controller || controller.signal.aborted) return;
        setSearchError(err instanceof Error ? err.message : 'Network error searching YouTube.');
      } finally {
        if (feedAbortRef.current === controller) {
          feedAbortRef.current = null;
          setLoadingFeed(false);
        }
      }
    },
    [fetchVideosQuery, openVideoWatch]
  );

  // Initial load: fetch Home Feed tailored to account's defaultFeed preference without cancellation deadlock
  const personalizedTopicRef = useRef(personalizedTopic);
  personalizedTopicRef.current = personalizedTopic;

  useEffect(() => {
    const query = initialQuery?.trim();
    if (query && appliedInitialRef.current !== query) {
      appliedInitialRef.current = query;
      const isDirectId = Boolean(extractYouTubeId(query));
      void executeSearch(query, isDirectId);
      return;
    }

    const preferredDefault = preferencesRef.current.defaultFeed;
    const initialTopic =
      preferredDefault === 'For You'
        ? personalizedTopicRef.current
        : FEED_TOPICS.find((t) => t.label === preferredDefault) ?? FEED_TOPICS[0];

    feedAbortRef.current?.abort();
    const controller = new AbortController();
    feedAbortRef.current = controller;
    setActiveTopic(initialTopic.label);
    setLoadingFeed(true);
    setFeedError(null);
    void fetchVideosQuery(initialTopic.query, initialTopic.label, controller.signal)
      .then((items) => {
        if (feedAbortRef.current === controller && items.length > 0) {
          setFeedVideos(items);
        }
      })
      .catch(() => {
        // retain YOUTUBE_CATALOG fallback cards cleanly
      })
      .finally(() => {
        if (feedAbortRef.current === controller) {
          feedAbortRef.current = null;
          setLoadingFeed(false);
        }
      });

    return () => {
      controller.abort();
      if (feedAbortRef.current === controller) {
        feedAbortRef.current = null;
        setLoadingFeed(false);
      }
    };
  }, [initialQuery, executeSearch, fetchVideosQuery]);

  // Live YouTube autocomplete suggestions
  useEffect(() => {
    const q = searchInput.trim();
    if (!q || extractYouTubeId(q)) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/youtube/suggest?q=${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const data = (await res.json()) as { suggestions?: string[] };
        setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : []);
      } catch {
        setSuggestions([]);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load real videos for Subscriptions tab when opened
  useEffect(() => {
    if (section !== 'subscriptions' || activeVideo) return;
    if (subscribedChannels.length === 0) {
      setSubVideos([]);
      return;
    }
    const channelsToLoad =
      selectedSubChannel === 'ALL'
        ? subscribedChannels.slice(0, 4)
        : [selectedSubChannel];
    let cancelled = false;
    setLoadingSubs(true);
    void Promise.all(
      channelsToLoad.map((ch) =>
        fetchVideosQuery(`${ch} official`, ch).then((list) => list.slice(0, 6)).catch(() => [])
      )
    )
      .then((lists) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const merged: YouTubeVideoItem[] = [];
        for (const list of lists) {
          for (const item of list) {
            if (!seen.has(item.youtubeId)) {
              seen.add(item.youtubeId);
              merged.push(item);
            }
          }
        }
        setSubVideos(merged);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section, activeVideo, subscribedChannels, selectedSubChannel, fetchVideosQuery]);

  const toggleSaveVideo = (vid: YouTubeVideoItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setSavedVideos((prev) => {
      if (prev.some((v) => v.youtubeId === vid.youtubeId)) {
        return prev.filter((v) => v.youtubeId !== vid.youtubeId);
      }
      return [vid, ...prev];
    });
  };

  const toggleSubscribeChannel = (channel: string) => {
    setSubscribedChannels((prev) =>
      prev.includes(channel) ? prev.filter((c) => c !== channel) : [channel, ...prev]
    );
  };

  const isSaved = useMemo(
    () => (activeVideo ? savedVideos.some((v) => v.youtubeId === activeVideo.youtubeId) : false),
    [savedVideos, activeVideo]
  );

  const isSubscribed = useMemo(
    () => (activeVideo ? subscribedChannels.includes(activeVideo.channel) : false),
    [subscribedChannels, activeVideo]
  );

  const activeComments = useMemo(
    () => (activeVideo ? commentsByVideo[activeVideo.youtubeId] ?? activeVideo.comments ?? [] : []),
    [commentsByVideo, activeVideo]
  );

  const handlePostComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVideo || !commentInput.trim()) return;
    const nextComment: YouTubeComment = {
      id: `cmt-${Date.now()}`,
      author: activeAccount?.displayName || 'You',
      time: 'Just now',
      text: commentInput.trim(),
    };
    setCommentsByVideo((prev) => ({
      ...prev,
      [activeVideo.youtubeId]: [
        nextComment,
        ...(prev[activeVideo.youtubeId] ?? activeVideo.comments ?? []),
      ],
    }));
    setCommentInput('');
  };

  const handleCopyVideoLink = async () => {
    if (!activeVideo) return;
    try {
      await navigator.clipboard.writeText(`https://www.youtube.com/watch?v=${activeVideo.youtubeId}`);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const renderInlineSearchBox = (autoFocus = false) => (
    <div className="relative">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void executeSearch(searchInput, false);
        }}
        className="flex items-center gap-1.5"
      >
        <div className="flex-1 flex items-center h-9 px-3 border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] focus-within:border-amber-500 transition-colors">
          <Search size={14} className="text-zinc-400 mr-2 shrink-0" />
          <input
            type="text"
            autoFocus={autoFocus}
            value={searchInput}
            onFocus={() => setSuggestionsOpen(true)}
            onBlur={() => window.setTimeout(() => setSuggestionsOpen(false), 160)}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setSuggestionsOpen(true);
            }}
            placeholder="Search YouTube or paste a video link..."
            className="flex-1 text-xs bg-transparent focus:outline-none min-w-0 select-text"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setSuggestions([]);
              }}
              aria-label="Clear search"
              className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
            >
              <X size={13} />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={loadingFeed}
          className="gpu-120 h-9 px-4 bg-zinc-900 dark:bg-amber-500 hover:bg-zinc-800 dark:hover:bg-amber-400 text-white dark:text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
        >
          {loadingFeed ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
          <span>Search</span>
        </button>
      </form>

      {suggestionsOpen && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-30 border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 rounded-[2px] shadow-xl overflow-hidden">
          {suggestions.map((sug) => (
            <button
              key={sug}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setSearchInput(sug);
                void executeSearch(sug, false);
              }}
              className="w-full px-3 py-2 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center gap-2 cursor-pointer"
            >
              <Search size={12} className="text-zinc-400 shrink-0" />
              <span className="truncate">{sug}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const renderVideoGrid = (list: YouTubeVideoItem[], allowRemove?: (id: string) => void) => (
    <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3">
      {list.map((vid) => {
        const saved = savedVideos.some((s) => s.youtubeId === vid.youtubeId);
        return (
          <div
            key={vid.youtubeId}
            onClick={() => void openVideoWatch(vid)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void openVideoWatch(vid);
              }
            }}
            className="gpu-120 group border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] overflow-hidden flex flex-col text-left cursor-pointer transition-colors"
          >
            <VideoThumbnail src={vid.thumbnail} alt={vid.title} duration={vid.duration} />
            <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-7 h-7 bg-zinc-900 dark:bg-zinc-800 text-amber-400 font-bold text-[10px] flex items-center justify-center border border-zinc-700 rounded-[2px] shrink-0 mt-0.5">
                  {vid.channel.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-xs font-semibold leading-snug line-clamp-2 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                    {vid.title}
                  </h3>
                  <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-1">
                    {vid.channel}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono tabular-nums truncate mt-0.5">
                    {vid.views}
                    {vid.published ? ` · ${vid.published}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-1 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
                <button
                  type="button"
                  onClick={(e) => toggleSaveVideo(vid, e)}
                  title={saved ? 'Remove from Saved' : 'Save to Watch Later'}
                  className={`h-6 px-2 text-[11px] font-medium border rounded-[2px] flex items-center gap-1 cursor-pointer transition-colors ${
                    saved
                      ? 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      : 'border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <Bookmark size={11} />
                  <span>{saved ? 'Saved' : 'Save'}</span>
                </button>
                {allowRemove && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      allowRemove(vid.youtubeId);
                    }}
                    title="Remove"
                    className="h-6 px-2 text-[11px] border border-zinc-200 dark:border-zinc-800 text-zinc-400 hover:text-red-500 hover:border-red-500/50 rounded-[2px] flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Home size={14} /> },
    { id: 'search', label: 'Search', icon: <Search size={14} /> },
    { id: 'playlists', label: 'Playlists', icon: <ListVideo size={14} /> },
    { id: 'subscriptions', label: 'Subscriptions', icon: <Tv size={14} /> },
    { id: 'saved', label: 'Saved', icon: <Bookmark size={14} /> },
    { id: 'history', label: 'History', icon: <History size={14} /> },
  ];

  useEffect(() => {
    if (!activeVideo || !autoplayEnabled || relatedVideos.length === 0) return;
    const handlePlayerMessage = (event: MessageEvent) => {
      if (
        event.origin !== 'https://www.youtube.com' &&
        event.origin !== 'https://www.youtube-nocookie.com'
      ) {
        return;
      }
      try {
        const parsed =
          typeof event.data === 'string'
            ? (JSON.parse(event.data) as { event?: string; info?: number | { playerState?: number } })
            : (event.data as { event?: string; info?: number | { playerState?: number } });
        const state =
          parsed?.event === 'onStateChange' && typeof parsed.info === 'number'
            ? parsed.info
            : parsed?.event === 'infoDelivery' &&
                parsed.info &&
                typeof parsed.info === 'object' &&
                typeof parsed.info.playerState === 'number'
              ? parsed.info.playerState
              : null;
        if (state === 0 && relatedVideos[0]) {
          void openVideoWatch(relatedVideos[0]);
        }
      } catch {
        // ignore non-JSON messages
      }
    };
    window.addEventListener('message', handlePlayerMessage);
    return () => window.removeEventListener('message', handlePlayerMessage);
  }, [activeVideo, autoplayEnabled, relatedVideos, openVideoWatch]);

  const originParam =
    typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
  const muteParam = preferences.mutedStart ? '&mute=1' : '';
  const embedSrc = activeVideo
    ? `https://www.youtube.com/embed/${activeVideo.youtubeId}?autoplay=1&playsinline=1&rel=0&modestbranding=1&iv_load_policy=3&enablejsapi=1${muteParam}${originParam}`
    : '';

  return (
    <div className="relative h-full flex flex-col @md:flex-row bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 overflow-hidden">
      {/* Desktop Left Navigation Rail (No Upper Bar) */}
      <aside className="hidden @md:flex w-44 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex-col justify-between shrink-0 min-h-0 overflow-y-auto">
        <div className="p-2.5 space-y-1.5">
          <div className="px-2 py-1.5 mb-2 flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800">
            <div className="w-6 h-6 bg-red-600 text-white rounded-[2px] flex items-center justify-center shrink-0">
              <Play size={11} fill="currentColor" />
            </div>
            <span className="text-xs font-bold tracking-tight">YouTube</span>
          </div>

          {navItems.map((item) => {
            const active = !activeVideo && section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveVideo(null);
                  setSection(item.id);
                }}
                className={`gpu-120 w-full h-8 px-2.5 text-xs font-medium rounded-[2px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  active
                    ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.id === 'playlists' && googlePlaylists.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums opacity-75">
                    {googlePlaylists.length}
                  </span>
                )}
                {item.id === 'saved' && savedVideos.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums opacity-75">
                    {savedVideos.length}
                  </span>
                )}
                {item.id === 'subscriptions' && subscribedChannels.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums opacity-75">
                    {subscribedChannels.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {subscribedChannels.length > 0 && (
          <div className="p-2.5 border-t border-zinc-200 dark:border-zinc-800 overflow-y-auto max-h-48">
            <div className="px-2 pb-1 text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
              Channels
            </div>
            <div className="space-y-1">
              {subscribedChannels.slice(0, 8).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setActiveVideo(null);
                    setSelectedSubChannel(ch);
                    setSection('subscriptions');
                  }}
                  className="w-full px-2 py-1 text-left text-[11px] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded-[2px] truncate cursor-pointer"
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Optional Sign-In & Account Preferences */}
        <div className="p-2.5 border-t border-zinc-200 dark:border-zinc-800 space-y-1.5">
          {activeAccount ? (
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAuthNotice(null);
                  setModalTab('account');
                  setSignInModalOpen(true);
                }}
                title="View account & preferences"
                className="flex items-center gap-2 min-w-0 flex-1 text-left p-1 rounded-[2px] hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {activeAccount.photoURL ? (
                  <img
                    src={activeAccount.photoURL}
                    alt={activeAccount.displayName}
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-[2px] object-cover shrink-0 border border-zinc-300 dark:border-zinc-700"
                  />
                ) : (
                  <div className="w-6 h-6 rounded-[2px] bg-red-600 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                    {activeAccount.displayName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold truncate">{activeAccount.displayName}</div>
                  <div className="text-[10px] text-zinc-500 truncate">{activeAccount.subtitle}</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                title="Sign out"
                aria-label="Sign out"
                className="p-1.5 text-zinc-500 hover:text-red-500 cursor-pointer shrink-0 rounded-[2px]"
              >
                <LogOut size={12} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={authLoading}
              onClick={() => {
                setAuthNotice(null);
                setModalTab('account');
                setSignInModalOpen(true);
              }}
              className="w-full h-8 px-2 bg-zinc-900 dark:bg-zinc-800 hover:bg-red-600 dark:hover:bg-red-600 text-white text-[11px] font-semibold rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogIn size={11} />
              <span>Sign In (Optional)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setAuthNotice(null);
              setModalTab('preferences');
              setSignInModalOpen(true);
            }}
            className="w-full h-7 px-2 border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 hover:border-amber-500 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <SlidersHorizontal size={11} />
            <span>Preferences</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area (No Pinned Upper Chrome Bar) */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {activeVideo ? (
          /* WATCH VIEW */
          <div className="flex-1 flex flex-col @lg:flex-row min-h-0 overflow-y-auto @lg:overflow-hidden">
            <div className="@lg:flex-1 @lg:overflow-y-auto min-w-0">
              {/* Direct Edge-to-Edge Video Stage */}
              <div className="aspect-video w-full bg-black">
                <iframe
                  ref={playerIframeRef}
                  key={`${activeVideo.youtubeId}-${reloadNonce}`}
                  title={activeVideo.title}
                  src={embedSrc}
                  onLoad={() => {
                    try {
                      playerIframeRef.current?.contentWindow?.postMessage(
                        JSON.stringify({ event: 'listening' }),
                        'https://www.youtube.com'
                      );
                    } catch {
                      // ignore cross-origin handshake errors
                    }
                  }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                  className="w-full h-full border-0"
                />
              </div>

              <div className="p-3 @sm:p-4 space-y-3.5">
                {/* Watch Details + Actions */}
                <div className="p-3.5 @sm:p-4 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-100 dark:border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setActiveVideo(null)}
                      className="gpu-120 h-7 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeft size={12} />
                      <span>Back to Feed</span>
                    </button>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setReloadNonce((n) => n + 1)}
                        className="h-7 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCw size={11} />
                        <span>Reload</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyVideoLink()}
                        className="h-7 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {copiedLink ? <Check size={11} className="text-emerald-500" /> : <Link2 size={11} />}
                        <span>{copiedLink ? 'Copied' : 'Share'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTheaterMode((t) => !t)}
                        className="hidden @lg:flex h-7 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {theaterMode ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                        <span>{theaterMode ? 'Split' : 'Theater'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm @sm:text-base font-bold tracking-tight leading-snug">
                        {activeVideo.title}
                      </h2>
                      <div className="text-xs text-zinc-500 mt-1 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                        <span>{activeVideo.views}</span>
                        <span aria-hidden="true">·</span>
                        <span>{activeVideo.published}</span>
                        {activeVideo.duration && activeVideo.duration !== 'Video' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{activeVideo.duration}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setLikedIds((prev) => ({
                            ...prev,
                            [activeVideo.youtubeId]: !prev[activeVideo.youtubeId],
                          }))
                        }
                        className={`gpu-120 h-8 px-3 text-xs font-medium border rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          likedIds[activeVideo.youtubeId]
                            ? 'bg-amber-500 text-zinc-950 border-amber-500 font-semibold'
                            : 'border-zinc-300 dark:border-zinc-700 hover:border-amber-500'
                        }`}
                      >
                        <ThumbsUp size={13} />
                        <span>{likedIds[activeVideo.youtubeId] ? 'Liked' : 'Like'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSaveVideo(activeVideo)}
                        className={`gpu-120 h-8 px-3 text-xs font-medium border rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                          isSaved
                            ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 font-semibold'
                            : 'border-zinc-300 dark:border-zinc-700 hover:border-amber-500'
                        }`}
                      >
                        <Bookmark size={13} />
                        <span>{isSaved ? 'Saved' : 'Save'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 bg-zinc-900 dark:bg-zinc-800 text-amber-400 font-bold text-xs flex items-center justify-center border border-zinc-700 rounded-[2px] shrink-0">
                        {activeVideo.channel.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{activeVideo.channel}</div>
                        <div className="text-[11px] text-zinc-500 tabular-nums">
                          {activeVideo.subscriberCount || 'YouTube Channel'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleSubscribeChannel(activeVideo.channel)}
                      className={`gpu-120 h-8 px-3.5 text-xs font-semibold rounded-[2px] cursor-pointer shrink-0 whitespace-nowrap ${
                        isSubscribed
                          ? 'border border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                          : 'bg-red-600 text-white hover:bg-red-500'
                      }`}
                    >
                      {isSubscribed ? 'Subscribed' : 'Subscribe'}
                    </button>
                  </div>

                  {activeVideo.description && (
                    <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                      <p
                        className={`text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed whitespace-pre-wrap break-words ${
                          descExpanded ? '' : 'line-clamp-3'
                        }`}
                      >
                        {activeVideo.description}
                      </p>
                      {activeVideo.description.length > 160 && (
                        <button
                          type="button"
                          onClick={() => setDescExpanded((v) => !v)}
                          className="mt-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                        >
                          {descExpanded ? 'Show less' : 'Show more'}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Notes & Comments */}
                <div className="p-3.5 @sm:p-4 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <MessageSquare size={14} />
                    <span className="tabular-nums">Comments &amp; Notes ({activeComments.length})</span>
                  </div>
                  <form onSubmit={handlePostComment} className="flex gap-2">
                    <input
                      type="text"
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      placeholder="Add a comment or timestamp note..."
                      className="flex-1 h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500 select-text"
                    />
                    <button
                      type="submit"
                      className="gpu-120 h-8 px-3.5 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Send size={12} />
                      <span>Post</span>
                    </button>
                  </form>
                  {activeComments.length > 0 && (
                    <div className="space-y-2.5">
                      {activeComments.map((c) => (
                        <div key={c.id} className="pt-2.5 border-t border-zinc-100 dark:border-zinc-800/80 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{c.author}</span>
                            <span className="text-[11px] text-zinc-500 font-mono">{c.time}</span>
                          </div>
                          <p className="text-zinc-600 dark:text-zinc-300 mt-1 leading-relaxed">{c.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Related / Up Next Queue */}
            {!theaterMode && (
              <aside className="w-full @lg:w-80 border-t @lg:border-t-0 @lg:border-l border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 @lg:overflow-y-auto p-3 space-y-2.5 shrink-0">
                <div className="flex items-center justify-between text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  <span>Up Next</span>
                  <label className="flex items-center gap-1.5 text-[11px] font-normal text-zinc-500 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoplayEnabled}
                      onChange={(e) => setAutoplayEnabled(e.target.checked)}
                      className="accent-red-600 cursor-pointer"
                    />
                    <span>Autoplay</span>
                  </label>
                </div>

                {loadingRelated ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-500">
                    <Loader2 size={14} className="animate-spin text-amber-500" />
                    <span>Loading related videos...</span>
                  </div>
                ) : relatedVideos.length === 0 ? (
                  <div className="p-3 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-xs text-zinc-500 text-center">
                    No related videos available.
                  </div>
                ) : (
                  relatedVideos.map((vid) => (
                    <button
                      key={vid.youtubeId}
                      type="button"
                      onClick={() => void openVideoWatch(vid)}
                      className="gpu-120 w-full p-2 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] flex gap-2.5 text-left cursor-pointer transition-colors"
                    >
                      <div className="w-28 shrink-0 border border-zinc-200 dark:border-zinc-700 rounded-[2px] overflow-hidden">
                        <VideoThumbnail src={vid.thumbnail} alt={vid.title} duration={vid.duration} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold line-clamp-2 leading-snug">
                          {vid.title}
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-1 truncate">{vid.channel}</div>
                        <div className="text-[10px] font-mono tabular-nums text-zinc-400 truncate mt-0.5">
                          {vid.views}
                          {vid.published ? ` · ${vid.published}` : ''}
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </aside>
            )}
          </div>
        ) : (
          /* BROWSE / FEED / SEARCH / SUBSCRIPTIONS / SAVED / HISTORY VIEW (NO UPPER BAR) */
          <div className="flex-1 overflow-y-auto p-3 @sm:p-4 space-y-4 min-h-0">
            {section === 'home' && (
              <>
                {renderInlineSearchBox(false)}

                <div className="flex items-center gap-2 overflow-x-auto py-1.5 px-0.5">
                  {orderedFeedTopics.map((topic) => {
                    const active = activeTopic === topic.label;
                    const isPreferred =
                      topic.label === 'For You' ||
                      preferences.preferredTopics.includes(topic.label);
                    return (
                      <button
                        key={topic.label}
                        type="button"
                        onClick={() => void handleLoadTopic(topic)}
                        className={`gpu-120 h-7 px-3 text-xs font-medium rounded-[2px] whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                          active
                            ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold'
                            : isPreferred
                              ? 'bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/50 text-amber-700 dark:text-amber-300'
                              : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-zinc-400'
                        }`}
                      >
                        {topic.label}
                      </button>
                    );
                  })}
                </div>

                {feedError && (
                  <div className="p-2.5 border border-red-500/40 bg-red-500/10 text-red-500 text-xs rounded-[2px]">
                    {feedError}
                  </div>
                )}

                {loadingFeed ? (
                  <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] overflow-hidden animate-pulse"
                      >
                        <div className="aspect-video bg-zinc-200 dark:bg-zinc-800" />
                        <div className="p-2.5 space-y-2">
                          <div className="h-3 bg-zinc-200 dark:bg-zinc-800 rounded w-5/6" />
                          <div className="h-2.5 bg-zinc-200 dark:bg-zinc-800 rounded w-1/2" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  renderVideoGrid(feedVideos)
                )}
              </>
            )}

            {section === 'search' && (
              <>
                {renderInlineSearchBox(true)}

                {searchHistory.length > 0 && searchResults.length === 0 && !loadingFeed && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-zinc-500">
                      <span className="flex items-center gap-1.5">
                        <Clock size={12} />
                        Recent Searches
                      </span>
                      <button
                        type="button"
                        onClick={() => setSearchHistory([])}
                        className="text-[11px] hover:text-red-500 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="space-y-1">
                      {searchHistory.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            setSearchInput(item);
                            void executeSearch(item, false);
                          }}
                          className="w-full px-3 py-2 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] flex items-center justify-between text-xs cursor-pointer"
                        >
                          <span className="truncate">{item}</span>
                          <Search size={12} className="text-zinc-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {searchError && (
                  <div className="p-2.5 border border-red-500/40 bg-red-500/10 text-red-500 text-xs rounded-[2px]">
                    {searchError}
                  </div>
                )}

                {loadingFeed ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
                    <Loader2 size={15} className="animate-spin text-amber-500" />
                    <span>Searching YouTube...</span>
                  </div>
                ) : searchResults.length > 0 ? (
                  renderVideoGrid(searchResults)
                ) : (
                  <div className="p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-center space-y-2">
                    <Flame size={20} className="mx-auto text-amber-500" />
                    <div className="text-xs font-semibold">Search real YouTube videos or paste any video URL</div>
                    <p className="text-[11px] text-zinc-500">
                      Type a topic above and press Search to load live videos without autoplaying.
                    </p>
                  </div>
                )}
              </>
            )}

            {section === 'playlists' && (
              <>
                {selectedPlaylist ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-200 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPlaylist(null);
                          setPlaylistVideos([]);
                        }}
                        className="h-7 px-2.5 text-xs font-medium border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <ArrowLeft size={12} />
                        <span>All Playlists</span>
                      </button>

                      <div className="flex items-center gap-2">
                        {playlistVideos.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              void openVideoWatch(playlistVideos[0], playlistVideos.slice(1))
                            }
                            className="h-7 px-3 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Play size={11} fill="currentColor" />
                            <span>Play All ({playlistVideos.length})</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px] flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="text-sm font-bold tracking-tight truncate">
                          {selectedPlaylist.title}
                        </h2>
                        <div className="text-[11px] text-zinc-500 font-mono tabular-nums mt-0.5">
                          {selectedPlaylist.channelTitle} · {selectedPlaylist.itemCount} items
                          {selectedPlaylist.privacyStatus ? ` · ${selectedPlaylist.privacyStatus}` : ''}
                        </div>
                        {selectedPlaylist.description && (
                          <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-1 line-clamp-2">
                            {selectedPlaylist.description}
                          </p>
                        )}
                      </div>
                    </div>

                    {playlistError && (
                      <div className="p-2.5 border border-red-500/40 bg-red-500/10 text-red-500 text-xs rounded-[2px]">
                        {playlistError}
                      </div>
                    )}

                    {loadingPlaylistVideos ? (
                      <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
                        <Loader2 size={15} className="animate-spin text-amber-500" />
                        <span>Loading playlist tracks from Google YouTube...</span>
                      </div>
                    ) : playlistVideos.length === 0 ? (
                      <div className="p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-center space-y-2">
                        <ListVideo size={22} className="mx-auto text-zinc-400" />
                        <div className="text-xs font-semibold">No playable videos found in this playlist</div>
                        {!youtubeToken && (
                          <button
                            type="button"
                            disabled={authLoading}
                            onClick={() => void handleConnectYouTubePlaylists()}
                            className="h-8 px-4 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] cursor-pointer"
                          >
                            Connect Google YouTube
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3">
                        {playlistVideos.map((vid, idx) => {
                          const saved = savedVideos.some((s) => s.youtubeId === vid.youtubeId);
                          return (
                            <div
                              key={`${vid.youtubeId}-${idx}`}
                              onClick={() =>
                                void openVideoWatch(vid, playlistVideos.slice(idx + 1))
                              }
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  void openVideoWatch(vid, playlistVideos.slice(idx + 1));
                                }
                              }}
                              className="gpu-120 group border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] overflow-hidden flex flex-col text-left cursor-pointer transition-colors"
                            >
                              <VideoThumbnail
                                src={vid.thumbnail}
                                alt={vid.title}
                                duration={`#${idx + 1}`}
                              />
                              <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                                <div className="min-w-0">
                                  <h3 className="text-xs font-semibold leading-snug line-clamp-2 group-hover:text-amber-600 dark:group-hover:text-amber-400">
                                    {vid.title}
                                  </h3>
                                  <div className="text-[11px] text-zinc-500 truncate mt-1">
                                    {vid.channel}
                                  </div>
                                </div>
                                <div className="flex items-center justify-end pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
                                  <button
                                    type="button"
                                    onClick={(e) => toggleSaveVideo(vid, e)}
                                    className={`h-6 px-2 text-[11px] font-medium border rounded-[2px] flex items-center gap-1 cursor-pointer ${
                                      saved
                                        ? 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                        : 'border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                                    }`}
                                  >
                                    <Bookmark size={11} />
                                    <span>{saved ? 'Saved' : 'Save'}</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold tracking-tight">Google YouTube Playlists</h2>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          Synced with {preferences.preferredTopics.slice(0, 3).join(', ')} · Autoplay{' '}
                          {preferences.autoplayEnabled ? 'On' : 'Off'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {googlePlaylists.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setPlaylistFilterPrefsOnly((v) => !v)}
                            className={`h-7 px-2.5 text-[11px] font-medium border rounded-[2px] flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                              playlistFilterPrefsOnly
                                ? 'bg-amber-500 text-zinc-950 border-amber-400 font-semibold'
                                : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            <SlidersHorizontal size={11} />
                            <span>Match Preferences</span>
                          </button>
                        )}

                        {youtubeToken ? (
                          <button
                            type="button"
                            disabled={loadingPlaylists}
                            onClick={() => void fetchGooglePlaylists()}
                            className="h-7 px-2.5 text-[11px] font-semibold bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw
                              size={11}
                              className={loadingPlaylists ? 'animate-spin' : ''}
                            />
                            <span>{loadingPlaylists ? 'Syncing...' : 'Sync Playlists'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={authLoading}
                            onClick={() => void handleConnectYouTubePlaylists()}
                            className="h-7 px-3 text-[11px] font-semibold bg-red-600 hover:bg-red-500 text-white rounded-[2px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            {authLoading ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              <LogIn size={11} />
                            )}
                            <span>Connect Google Playlists</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {playlistError && (
                      <div className="p-2.5 border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs rounded-[2px] flex flex-wrap items-center justify-between gap-2">
                        <span>{playlistError}</span>
                        {!youtubeToken && (
                          <button
                            type="button"
                            disabled={authLoading}
                            onClick={() => void handleConnectYouTubePlaylists()}
                            className="h-6 px-2.5 bg-red-600 text-white text-[11px] font-semibold rounded-[2px] cursor-pointer whitespace-nowrap"
                          >
                            Authorize Google
                          </button>
                        )}
                      </div>
                    )}

                    {loadingPlaylists ? (
                      <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
                        <Loader2 size={15} className="animate-spin text-amber-500" />
                        <span>Fetching your saved YouTube playlists via Google API...</span>
                      </div>
                    ) : orderedGooglePlaylists.length === 0 ? (
                      <div className="p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-center space-y-3">
                        <ListVideo size={22} className="mx-auto text-zinc-400" />
                        <div className="text-xs font-semibold">
                          {youtubeToken
                            ? playlistFilterPrefsOnly
                              ? 'No playlists match your current preferred topics'
                              : 'No saved YouTube playlists found on this Google account'
                            : 'Connect Google YouTube to view your saved playlists'}
                        </div>
                        <p className="text-[11px] text-zinc-500 max-w-md mx-auto">
                          Authorize read-only access to your YouTube account to browse and play your saved Google playlists synced with your preferences.
                        </p>
                        {!youtubeToken ? (
                          <button
                            type="button"
                            disabled={authLoading}
                            onClick={() => void handleConnectYouTubePlaylists()}
                            className="h-8 px-4 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <LogIn size={12} />
                            <span>Connect Google YouTube Playlists</span>
                          </button>
                        ) : playlistFilterPrefsOnly ? (
                          <button
                            type="button"
                            onClick={() => setPlaylistFilterPrefsOnly(false)}
                            className="h-8 px-4 bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 text-xs font-semibold rounded-[2px] cursor-pointer"
                          >
                            Show All Playlists
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3 gap-3">
                        {orderedGooglePlaylists.map((pl) => {
                          const matchesPref = playlistMatchesPreferences(pl);
                          return (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => void openGooglePlaylist(pl)}
                              className="gpu-120 group border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-amber-500 rounded-[2px] overflow-hidden flex flex-col text-left cursor-pointer transition-colors"
                            >
                              <div className="aspect-video w-full bg-zinc-900 relative overflow-hidden border-b border-zinc-200 dark:border-zinc-800">
                                {pl.thumbnail ? (
                                  <img
                                    src={pl.thumbnail}
                                    alt={pl.title}
                                    referrerPolicy="no-referrer"
                                    loading="lazy"
                                    className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-zinc-500">
                                    <ListVideo size={24} />
                                  </div>
                                )}
                                <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 bg-black/85 text-white text-[10px] font-mono tabular-nums rounded-[2px] flex items-center gap-1">
                                  <ListVideo size={10} />
                                  <span>{pl.itemCount} videos</span>
                                </div>
                              </div>
                              <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                                <div className="min-w-0">
                                  <h3 className="text-xs font-semibold leading-snug line-clamp-2 group-hover:text-amber-600 dark:group-hover:text-amber-400">
                                    {pl.title}
                                  </h3>
                                  <div className="text-[11px] text-zinc-500 truncate mt-1">
                                    {pl.channelTitle}
                                    {pl.privacyStatus ? ` · ${pl.privacyStatus}` : ''}
                                  </div>
                                </div>
                                {matchesPref && (
                                  <div className="text-[10px] font-mono text-amber-600 dark:text-amber-400 font-semibold">
                                    Matches Account Preferences
                                  </div>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </>
            )}

            {section === 'subscriptions' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold tracking-tight">Subscriptions</h2>
                  {subscribedChannels.length > 0 && (
                    <div className="flex items-center gap-2 overflow-x-auto py-1.5 px-0.5">
                      <button
                        type="button"
                        onClick={() => setSelectedSubChannel('ALL')}
                        className={`h-7 px-2.5 text-xs font-medium rounded-[2px] cursor-pointer whitespace-nowrap ${
                          selectedSubChannel === 'ALL'
                            ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold'
                            : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800'
                        }`}
                      >
                        All ({subscribedChannels.length})
                      </button>
                      {subscribedChannels.map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setSelectedSubChannel(ch)}
                          className={`h-7 px-2.5 text-xs font-medium rounded-[2px] cursor-pointer whitespace-nowrap ${
                            selectedSubChannel === ch
                              ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 font-semibold'
                              : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800'
                          }`}
                        >
                          {ch}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {subscribedChannels.length === 0 ? (
                  <div className="p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-center space-y-3">
                    <Tv size={22} className="mx-auto text-zinc-400" />
                    <div className="text-xs font-semibold">No channel subscriptions yet</div>
                    <p className="text-[11px] text-zinc-500">
                      {currentUser && !youtubeToken
                        ? 'Authorize Google YouTube access to import your subscribed channels.'
                        : 'Open any video and click Subscribe to follow creators here.'}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {currentUser && !youtubeToken && (
                        <button
                          type="button"
                          disabled={authLoading}
                          onClick={() => void handleConnectYouTubePlaylists()}
                          className="h-8 px-4 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] cursor-pointer"
                        >
                          Sync Google Subscriptions
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSection('home')}
                        className="h-8 px-4 bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950 text-xs font-semibold rounded-[2px] cursor-pointer"
                      >
                        Browse Home Feed
                      </button>
                    </div>
                  </div>
                ) : loadingSubs ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
                    <Loader2 size={15} className="animate-spin text-amber-500" />
                    <span>Loading latest uploads from subscriptions...</span>
                  </div>
                ) : (
                  renderVideoGrid(subVideos)
                )}
              </>
            )}

            {section === 'saved' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold tracking-tight tabular-nums">
                    Favorites &amp; Saved ({savedVideos.length})
                  </h2>
                  <div className="flex items-center gap-2">
                    {currentUser && !youtubeToken && (
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={() => void handleConnectYouTubePlaylists()}
                        className="h-7 px-2.5 bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold rounded-[2px] cursor-pointer"
                      >
                        Sync Google Likes
                      </button>
                    )}
                    {savedVideos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSavedVideos([])}
                        className="text-xs text-zinc-500 hover:text-red-500 cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                </div>
                {savedVideos.length === 0 ? (
                  <div className="p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-center space-y-3">
                    <Bookmark size={22} className="mx-auto text-zinc-400" />
                    <div className="text-xs font-semibold">Favorites &amp; Watch Later is empty</div>
                    <p className="text-[11px] text-zinc-500">
                      {currentUser && !youtubeToken
                        ? 'Sync your Google YouTube account to import your liked & favorite videos.'
                        : 'Click Save on any video card or while watching to bookmark it here.'}
                    </p>
                    {currentUser && !youtubeToken && (
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={() => void handleConnectYouTubePlaylists()}
                        className="h-8 px-4 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] cursor-pointer"
                      >
                        Sync Google Favorites
                      </button>
                    )}
                  </div>
                ) : (
                  renderVideoGrid(savedVideos, (id) =>
                    setSavedVideos((prev) => prev.filter((v) => v.youtubeId !== id))
                  )
                )}
              </>
            )}

            {section === 'history' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold tracking-tight tabular-nums">
                    Watch History ({watchHistory.length})
                  </h2>
                  <div className="flex items-center gap-2">
                    {currentUser && !youtubeToken && (
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={() => void handleConnectYouTubePlaylists()}
                        className="h-7 px-2.5 bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold rounded-[2px] cursor-pointer"
                      >
                        Sync Google Activity
                      </button>
                    )}
                    {watchHistory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setWatchHistory([])}
                        className="text-xs text-zinc-500 hover:text-red-500 cursor-pointer"
                      >
                        Clear History
                      </button>
                    )}
                  </div>
                </div>
                {watchHistory.length === 0 ? (
                  <div className="p-6 border border-dashed border-zinc-300 dark:border-zinc-800 rounded-[2px] text-center space-y-3">
                    <History size={22} className="mx-auto text-zinc-400" />
                    <div className="text-xs font-semibold">No watch history yet</div>
                    <p className="text-[11px] text-zinc-500 max-w-md mx-auto">
                      Videos you watch in Saffonixos appear here automatically and persist to your account.
                      {currentUser && !youtubeToken
                        ? ' You can also sync recent Google YouTube activity.'
                        : ''}
                    </p>
                  </div>
                ) : (
                  renderVideoGrid(watchHistory, (id) =>
                    setWatchHistory((prev) => prev.filter((v) => v.youtubeId !== id))
                  )
                )}
              </>
            )}
          </div>
        )}
      </main>

      {/* Mobile / Compact Bottom Navigation Bar (Zero Upper Bar, includes optional sign-in) */}
      <nav className="@md:hidden h-12 px-1 border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-between overflow-x-auto shrink-0 gap-0.5">
        {navItems.map((item) => {
          const active = !activeVideo && section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveVideo(null);
                setSection(item.id);
              }}
              className={`gpu-120 flex-1 min-w-[52px] h-10 flex flex-col items-center justify-center gap-0.5 rounded-[2px] cursor-pointer transition-colors ${
                active
                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {item.icon}
              <span className="text-[10px] leading-none whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          disabled={authLoading}
          onClick={() => {
            setAuthNotice(null);
            setModalTab(activeAccount ? 'preferences' : 'account');
            setSignInModalOpen(true);
          }}
          title={
            activeAccount
              ? `Signed in (${activeAccount.displayName}) — Account & Preferences`
              : 'Sign In & Preferences'
          }
          className={`gpu-120 flex-1 min-w-[52px] h-10 flex flex-col items-center justify-center gap-0.5 rounded-[2px] cursor-pointer transition-colors ${
            activeAccount ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-zinc-500 dark:text-zinc-400'
          }`}
        >
          {authLoading ? (
            <Loader2 size={14} className="animate-spin" />
          ) : activeAccount ? (
            <UserIcon size={14} />
          ) : (
            <LogIn size={14} />
          )}
          <span className="text-[10px] leading-none whitespace-nowrap">
            {activeAccount ? 'Account' : 'Sign In'}
          </span>
        </button>
      </nav>

      {/* Account & Preferences Modal */}
      {signInModalOpen && (
        <div
          className="absolute inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setSignInModalOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[90%] flex flex-col bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-[2px] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-5 h-5 bg-red-600 text-white rounded-[2px] flex items-center justify-center">
                  <Play size={10} fill="currentColor" />
                </div>
                <span className="text-xs font-bold tracking-tight">
                  {activeAccount ? activeAccount.displayName : 'YouTube Account & Preferences'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSignInModalOpen(false)}
                aria-label="Close dialog"
                className="p-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 rounded-[2px] cursor-pointer"
              >
                <X size={13} />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="px-4 pt-2.5 pb-2 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setModalTab('account')}
                className={`h-7 px-3 text-xs font-semibold rounded-[2px] cursor-pointer ${
                  modalTab === 'account'
                    ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                }`}
              >
                Account
              </button>
              <button
                type="button"
                onClick={() => setModalTab('preferences')}
                className={`h-7 px-3 text-xs font-semibold rounded-[2px] flex items-center gap-1.5 cursor-pointer ${
                  modalTab === 'preferences'
                    ? 'bg-zinc-900 dark:bg-amber-500 text-white dark:text-zinc-950'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                }`}
              >
                <SlidersHorizontal size={11} />
                <span>Preferences</span>
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              {modalTab === 'preferences' ? (
                <div className="space-y-4">
                  <div className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    {activeAccount
                      ? `Saved automatically to ${activeAccount.displayName}'s YouTube account.`
                      : 'Customize your feed topics and playback behavior. Sign in on the Account tab to sync across profiles.'}
                  </div>

                  {/* Preferred Feed Topics */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold">Preferred Feed Topics</div>
                    <div className="flex flex-wrap gap-2 py-1">
                      {FEED_TOPICS.map((topic) => {
                        const selected = preferences.preferredTopics.includes(topic.label);
                        return (
                          <button
                            key={topic.label}
                            type="button"
                            onClick={() => {
                              setPreferences((prev) => {
                                const exists = prev.preferredTopics.includes(topic.label);
                                const nextTopics = exists
                                  ? prev.preferredTopics.filter((t) => t !== topic.label)
                                  : [...prev.preferredTopics, topic.label];
                                return {
                                  ...prev,
                                  preferredTopics:
                                    nextTopics.length > 0 ? nextTopics : [topic.label],
                                };
                              });
                            }}
                            className={`h-7 px-2.5 text-[11px] font-medium rounded-[2px] border flex items-center gap-1 cursor-pointer ${
                              selected
                                ? 'bg-amber-500 border-amber-400 text-zinc-950 font-semibold'
                                : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            {selected && <Check size={10} />}
                            <span>{topic.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Default Home Feed */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold">Default Home Feed</label>
                    <div className="flex flex-wrap gap-1.5 py-1">
                      {['For You', 'Trending', ...preferences.preferredTopics.filter((t) => t !== 'Trending')].map(
                        (feedLabel) => {
                          const active = preferences.defaultFeed === feedLabel;
                          return (
                            <button
                              key={feedLabel}
                              type="button"
                              onClick={() =>
                                setPreferences((prev) => ({ ...prev, defaultFeed: feedLabel }))
                              }
                              className={`h-7 px-2.5 text-[11px] font-medium rounded-[2px] border cursor-pointer ${
                                active
                                  ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-zinc-900 font-semibold'
                                  : 'bg-zinc-50 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              {feedLabel}
                            </button>
                          );
                        }
                      )}
                    </div>
                  </div>

                  {/* Playback & History Switches */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold">Playback &amp; History</div>
                    {(
                      [
                        {
                          key: 'autoplayEnabled',
                          label: 'Autoplay Up Next video',
                        },
                        {
                          key: 'defaultTheaterMode',
                          label: 'Open videos in Theater Mode',
                        },
                        {
                          key: 'mutedStart',
                          label: 'Start videos muted',
                        },
                        {
                          key: 'saveWatchHistory',
                          label: 'Save Watch History to account',
                        },
                        {
                          key: 'saveSearchHistory',
                          label: 'Save Search History to account',
                        },
                      ] as const
                    ).map((opt) => {
                      const enabled = preferences[opt.key];
                      return (
                        <div
                          key={opt.key}
                          className="flex items-center justify-between gap-3 px-2.5 py-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px]"
                        >
                          <span className="text-xs">{opt.label}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setPreferences((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }))
                            }
                            className={`h-6 px-2.5 text-[11px] font-semibold rounded-[2px] cursor-pointer ${
                              enabled
                                ? 'bg-emerald-500 text-zinc-950'
                                : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400'
                            }`}
                          >
                            {enabled ? 'On' : 'Off'}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const targetTopic =
                        preferences.defaultFeed === 'For You'
                          ? personalizedTopic
                          : FEED_TOPICS.find((t) => t.label === preferences.defaultFeed) ??
                            personalizedTopic;
                      setActiveVideo(null);
                      setSection('home');
                      setSignInModalOpen(false);
                      void handleLoadTopic(targetTopic);
                    }}
                    className="w-full h-9 px-3 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] cursor-pointer"
                  >
                    Apply Preferences to Home Feed
                  </button>
                </div>
              ) : activeAccount ? (
                <div className="space-y-3">
                  <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] flex items-center gap-3">
                    {activeAccount.photoURL ? (
                      <img
                        src={activeAccount.photoURL}
                        alt={activeAccount.displayName}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-[2px] object-cover border border-zinc-300 dark:border-zinc-700"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-[2px] bg-red-600 text-white font-bold text-sm flex items-center justify-center shrink-0">
                        {activeAccount.displayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold truncate">{activeAccount.displayName}</div>
                      <div className="text-[11px] text-zinc-500 truncate">{activeAccount.subtitle}</div>
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium mt-0.5">
                        {activeAccount.isGoogle ? 'Google Account' : 'Channel Profile'} · Cloud Vault Synced
                      </div>
                    </div>
                  </div>

                  {/* Sync Stats Box */}
                  <div className="p-3 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>Account Sync Status</span>
                      <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                        Live Synced
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-600 dark:text-zinc-400 font-mono">
                      <div className="p-1.5 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px]">
                        <span className="font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{watchHistory.length}</span> Watch History
                      </div>
                      <div className="p-1.5 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px]">
                        <span className="font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{savedVideos.length}</span> Saved Later
                      </div>
                      <div className="p-1.5 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px]">
                        <span className="font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{googlePlaylists.length}</span> Google Playlists
                      </div>
                      <div className="p-1.5 border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 rounded-[2px]">
                        <span className="font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{subscribedChannels.length}</span> Subscriptions
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={authLoading || loadingPlaylists}
                      onClick={() => {
                        if (youtubeToken) {
                          void fetchGooglePlaylists(youtubeToken, currentUser?.uid);
                        } else {
                          void handleConnectYouTubePlaylists();
                        }
                      }}
                      className="w-full h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center justify-center gap-1.5 cursor-pointer bg-white dark:bg-zinc-900"
                    >
                      <ListVideo size={11} className="text-red-500" />
                      <span>
                        {youtubeToken
                          ? 'Sync Google YouTube Data'
                          : 'Authorize Google YouTube Data'}
                      </span>
                    </button>
                    {authNotice && (
                      <div className="p-2 border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10.5px] leading-snug rounded-[2px]">
                        {authNotice}
                      </div>
                    )}
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const payload = JSON.stringify(
                            {
                              account: activeAccount,
                              preferences,
                              likedIds,
                              savedVideos,
                              subscribedChannels,
                              watchHistory,
                              searchHistory,
                              googlePlaylists,
                              exportedAt: new Date().toISOString(),
                            },
                            null,
                            2
                          );
                          const blob = new Blob([payload], { type: 'application/json' });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = `saffonixos-youtube-${activeAccount.key}-backup.json`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="flex-1 h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Download size={11} />
                        <span>Export Vault Backup</span>
                      </button>
                      <label className="flex-1 h-7 px-2 text-[11px] font-semibold border border-zinc-300 dark:border-zinc-700 hover:border-amber-500 rounded-[2px] flex items-center justify-center gap-1 cursor-pointer bg-white dark:bg-zinc-900">
                        <Upload size={11} />
                        <span>Restore Backup</span>
                        <input
                          type="file"
                          accept="application/json"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            const reader = new FileReader();
                            reader.onload = (ev) => {
                              try {
                                const parsed = JSON.parse(String(ev.target?.result ?? '{}')) as StoredAccountVaultEntry & { preferences?: YouTubeAccountPreferences };
                                if (parsed && typeof parsed === 'object') {
                                  if (parsed.preferences) setPreferences(sanitizePreferences(parsed.preferences));
                                  if (parsed.likedIds && typeof parsed.likedIds === 'object') setLikedIds(parsed.likedIds);
                                  if (Array.isArray(parsed.savedVideos)) setSavedVideos(parsed.savedVideos);
                                  if (Array.isArray(parsed.subscribedChannels)) setSubscribedChannels(parsed.subscribedChannels);
                                  if (Array.isArray(parsed.watchHistory)) setWatchHistory(parsed.watchHistory);
                                  if (Array.isArray(parsed.searchHistory)) setSearchHistory(parsed.searchHistory);
                                  if (Array.isArray(parsed.googlePlaylists)) setGooglePlaylists(parsed.googlePlaylists);
                                  setAuthNotice('Account history and playlist restored successfully!');
                                }
                              } catch {
                                setAuthNotice('Failed to parse backup JSON file.');
                              }
                            };
                            reader.readAsText(file);
                          }}
                        />
                      </label>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setModalTab('preferences')}
                    className="w-full h-9 px-3 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <SlidersHorizontal size={13} />
                    <span>Edit Account Preferences</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="w-full h-9 px-3 bg-zinc-900 dark:bg-zinc-800 hover:bg-red-600 text-white text-xs font-semibold rounded-[2px] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogOut size={13} />
                    <span>Sign Out</span>
                  </button>
                </div>
              ) : (
                <>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    Sign in to save your account preferences, subscriptions, likes, and watch history, or keep watching as a guest.
                  </p>

                  {authNotice && (
                    <div className="p-2.5 border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px] leading-snug rounded-[2px]">
                      {authNotice}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={authLoading}
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full h-9 px-3 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-[2px] flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {authLoading ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <LogIn size={13} />
                    )}
                    <span>Continue with Google</span>
                  </button>

                  <div className="flex items-center gap-2 text-[10px] text-zinc-400 uppercase tracking-wider">
                    <div className="flex-1 h-px bg-zinc-200 dark:bg-zinc-800" />
                    <span>or Channel Profile</span>
                    <div className="flex-1 h-px bg-zinc-200 dark:bg-zinc-800" />
                  </div>

                  <form onSubmit={handleLocalProfileSignIn} className="space-y-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Display Name
                      </label>
                      <input
                        type="text"
                        value={profileNameInput}
                        onChange={(e) => setProfileNameInput(e.target.value)}
                        placeholder="e.g. Alex Mercer"
                        className="w-full h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500 select-text"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                        Handle (Optional)
                      </label>
                      <input
                        type="text"
                        value={profileHandleInput}
                        onChange={(e) => setProfileHandleInput(e.target.value)}
                        placeholder="@alexmercer"
                        className="w-full h-8 px-2.5 text-xs border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 rounded-[2px] focus:outline-none focus:border-amber-500 select-text"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full h-8 px-3 bg-zinc-900 dark:bg-amber-500 hover:bg-zinc-800 dark:hover:bg-amber-400 text-white dark:text-zinc-950 text-xs font-semibold rounded-[2px] cursor-pointer"
                    >
                      Sign In with Channel Profile
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
