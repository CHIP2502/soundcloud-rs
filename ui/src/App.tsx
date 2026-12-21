import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Award,
  Bookmark,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  ExternalLink,
  FolderOpen,
  Heart,
  Keyboard,
  LayoutGrid,
  List,
  ListMusic,
  Loader2,
  LogIn,
  Maximize2,
  Menu,
  MessageSquare,
  MicVocal,
  Minus,
  MoreHorizontal,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Repeat1,
  Rss,
  Search,
  Send,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  formatCompactCount,
  formatDurationMs,
  highResArt,
  playlistArtCandidates,
  scApi,
} from './api';
import type {
  AccountPlaylistsBundle,
  AppSettings,
  DownloadedTrack,
  FeedTrackItem,
  FullStateSync,
  LocalPlaylist,
  MadeForYouCard,
  RepeatMode,
  ScComment,
  ScPlaylist,
  ScTrack,
  ScUser,
  ThemePresetId,
  TrackBookmark,
  TrackViewMode,
  WaveformBars,
} from './types';
import { WaveformCanvas } from './components/WaveformCanvas';
import { VisionSearchModal } from './components/VisionSearchModal';
import { EqModal } from './components/EqModal';
import { LoginModal } from './components/LoginModal';
import { CoverImage } from './components/CoverImage';
import { CinemaVisualizerModal, type CinemaStageMode } from './components/CinemaVisualizerModal';
import { ImportPlaylistModal } from './components/ImportPlaylistModal';
import { BookmarksPopoverModal } from './components/BookmarksPopoverModal';
import { WaveTrackGrid } from './components/WaveTrackGrid';
import { TrackActionModal } from './components/TrackActionModal';
import { QuickAudioPopover } from './components/QuickAudioPopover';
import {
  NINE_THEME_CARDS,
  SettingsStudioView,
  type SettingsSubTab,
} from './components/SettingsStudioView';
import { CURRENT_RELEASE_VERSION, WhatsNewModal } from './components/WhatsNewModal';
import { WrappedModal } from './components/WrappedModal';

type NavTab =
  | 'home'
  | 'feed'
  | 'search'
  | 'likes'
  | 'playlists'
  | 'downloads'
  | 'history'
  | 'settings'
  | 'artist'
  | 'sc_playlist';

const GENRE_PILLS = [
  { label: 'For You & Trending', query: 'electronic synthwave phonk house remix' },
  { label: 'Phonk / Drift', query: 'drift phonk brazilian phonk' },
  { label: 'Viet Remix / Chill VN', query: 'viet remix lofi chill vn' },
  { label: 'Synthwave / Cyberpunk', query: 'synthwave retrowave darksynth' },
  { label: 'Lo-Fi / Late Night', query: 'lofi hip hop chill beats' },
  { label: 'Melodic House', query: 'melodic house techno club mix' },
  { label: 'Liquid DnB', query: 'liquid drum and bass dnb' },
];

const THEME_PRESETS: Array<{ id: ThemePresetId; label: string; swatch: string }> = [
  { id: 'obsidian', label: 'Liquid Obsidian', swatch: '#080a0f' },
  { id: 'apple_velvet', label: 'Apple Music Velvet', swatch: '#1c1124' },
  { id: 'oled_black', label: 'OLED Pure Black', swatch: '#000000' },
  { id: 'midnight_navy', label: 'Midnight Navy', swatch: '#091830' },
  { id: 'rose_pine', label: 'Rosé Pine', swatch: '#1f1b2e' },
  { id: 'nord_arctic', label: 'Nord Arctic', swatch: '#202736' },
];

const LiveEqBadge: React.FC<{ active: boolean }> = ({ active }) => (
  <span className="inline-flex items-end gap-[2px] h-3">
    {['eq-bar-1', 'eq-bar-2', 'eq-bar-3', 'eq-bar-4'].map((cls, i) => (
      <span
        key={i}
        className={`w-[2.5px] rounded-full bg-gradient-to-t from-orange-500 to-amber-300 ${
          active ? `h-3 ${cls}` : 'h-1 opacity-45'
        }`}
      />
    ))}
  </span>
);

export const App: React.FC = () => {
  const [nav, setNav] = useState<NavTab>('home');
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [rightTab, setRightTab] = useState<'queue' | 'comments'>('queue');
  const [showRightDrawer, setShowRightDrawer] = useState(false);
  const [quickAudioOpen, setQuickAudioOpen] = useState(false);
  const [likesFilter, setLikesFilter] = useState('');
  const moreLikeScrollRef = useRef<HTMLDivElement>(null);
  const recentScrollRef = useRef<HTMLDivElement>(null);

  const [sync, setSync] = useState<FullStateSync | null>(null);
  const [discoverTracks, setDiscoverTracks] = useState<ScTrack[]>([]);
  const [activeGenre, setActiveGenre] = useState(GENRE_PILLS[0].query);
  const [loadingDiscover, setLoadingDiscover] = useState(true);

  const [searchInput, setSearchInput] = useState('');
  const [searchKind, setSearchKind] = useState<'tracks' | 'playlists' | 'users'>('tracks');
  const [searchTracksRes, setSearchTracksRes] = useState<ScTrack[]>([]);
  const [searchPlaylistsRes, setSearchPlaylistsRes] = useState<ScPlaylist[]>([]);
  const [searchUsersRes, setSearchUsersRes] = useState<ScUser[]>([]);
  const [searching, setSearching] = useState(false);

  const [likedTracks, setLikedTracks] = useState<ScTrack[]>([]);
  const [likesCursor, setLikesCursor] = useState<string | null>(null);
  const [loadingMoreLikes, setLoadingMoreLikes] = useState(false);
  const likesFetchingRef = useRef(false);
  const likesSeededUserRef = useRef<number | null>(null);

  const [historyTracks, setHistoryTracks] = useState<ScTrack[]>([]);
  const [syncingHistory, setSyncingHistory] = useState(false);
  const [activeTrackBookmarks, setActiveTrackBookmarks] = useState<TrackBookmark[]>([]);
  const [abDragRange, setAbDragRange] = useState<{ startRatio: number; endRatio: number } | null>(
    null
  );
  const abDragStartRatioRef = useRef<number | null>(null);
  const [localPlaylists, setLocalPlaylists] = useState<LocalPlaylist[]>([]);
  const [accountPlaylists, setAccountPlaylists] = useState<AccountPlaylistsBundle>({
    created_playlists: [],
    liked_playlists: [],
  });
  const [loadingAccountPlaylists, setLoadingAccountPlaylists] = useState(false);
  const [playlistTab, setPlaylistTab] = useState<'liked' | 'created' | 'local'>('liked');
  const [selectedLocalPlId, setSelectedLocalPlId] = useState<string | null>(null);
  const [newPlTitle, setNewPlTitle] = useState('');
  const [loadingRemotePlaylist, setLoadingRemotePlaylist] = useState(false);

  const [downloads, setDownloads] = useState<DownloadedTrack[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsSubTab>('audio');

  // Following Feed state (`nav === 'feed'`)
  const [feedItems, setFeedItems] = useState<FeedTrackItem[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [feedFilter, setFeedFilter] = useState<'all' | 'uploads' | 'reposts'>('all');

  // Inline Playlist Importer state (`preview-import.png`)
  const [inlineImportOpen, setInlineImportOpen] = useState(false);
  const [inlineImportTitle, setInlineImportTitle] = useState('');
  const [inlineImportUrl, setInlineImportUrl] = useState('');
  const [inlineImporting, setInlineImporting] = useState(false);

  // 5-Tab Artist Profile state (`preview-profile.png`)
  const [artistView, setArtistView] = useState<{
    user: ScUser;
    is_following: boolean;
    popular: ScTrack[];
    tracks: ScTrack[];
    playlists: ScPlaylist[];
  } | null>(null);
  const [artistTab, setArtistTab] = useState<
    'popular' | 'tracks' | 'reposts' | 'playlists' | 'likes'
  >('popular');
  const [artistReposts, setArtistReposts] = useState<ScTrack[]>([]);
  const [artistLikes, setArtistLikes] = useState<ScTrack[]>([]);
  const [loadingArtistSub, setLoadingArtistSub] = useState(false);
  const [remotePlaylistView, setRemotePlaylistView] = useState<ScPlaylist | null>(null);

  const [heroWaveform, setHeroWaveform] = useState<WaveformBars | null>(null);
  const [comments, setComments] = useState<ScComment[]>([]);
  const [commentInput, setCommentInput] = useState('');
  const [playlistAddMenuTrack, setPlaylistAddMenuTrack] = useState<ScTrack | null>(null);

  const [visionOpen, setVisionOpen] = useState(false);
  const [eqOpen, setEqOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [cinemaOpen, setCinemaOpen] = useState(false);
  const [cinemaInitialMode, setCinemaInitialMode] = useState<CinemaStageMode>('player');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [bookmarksModalOpen, setBookmarksModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const [madeForYouCards, setMadeForYouCards] = useState<MadeForYouCard[]>([]);
  const [hydratingMixId, setHydratingMixId] = useState<string | null>(null);
  const [activeTheme, setActiveTheme] = useState<ThemePresetId>('obsidian');
  const [trackViewMode, setTrackViewMode] = useState<TrackViewMode>('wave');
  const [toast, setToast] = useState<string | null>(null);

  // Optimistic 120fps volume state so syncState polling never snaps slider thumb back mid-drag
  const [localVolume, setLocalVolume] = useState<number>(0.85);
  const isDraggingVolRef = useRef<boolean>(false);
  const lastVolRpcTimeRef = useRef<number>(0);
  const pendingVolTimerRef = useRef<number | null>(null);
  const lastNonZeroVolRef = useRef<number>(0.85);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const prevAuthIdRef = useRef<number | null>(null);
  const lastPlaybackErrRef = useRef<string | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3400);
  }, []);

  const refreshLikesFirstPage = useCallback(async () => {
    if (likesFetchingRef.current) return;
    likesFetchingRef.current = true;
    setLoadingMoreLikes(true);
    try {
      const page = await scApi.fetchLikesPage(null, 40);
      setLikesCursor(page.next_cursor);
      const allMerged = await scApi.getLikes();
      if (allMerged.length > 0) {
        setLikedTracks(allMerged);
      } else {
        setLikedTracks(page.tracks);
      }
    } catch {
      void scApi.getLikes().then(setLikedTracks).catch(() => {});
    } finally {
      likesFetchingRef.current = false;
      setLoadingMoreLikes(false);
    }
  }, []);

  const loadMoreLikes = useCallback(async () => {
    if (!likesCursor || likesFetchingRef.current) return;
    likesFetchingRef.current = true;
    setLoadingMoreLikes(true);
    try {
      const page = await scApi.fetchLikesPage(likesCursor, 40);
      setLikesCursor(page.next_cursor);
      if (page.tracks.length > 0) {
        setLikedTracks((prev) => {
          const seen = new Set(prev.map((t) => t.id));
          const appended = page.tracks.filter((t) => !seen.has(t.id));
          return appended.length > 0 ? [...prev, ...appended] : prev;
        });
      }
    } catch {
      // ignore transient network error during scroll
    } finally {
      likesFetchingRef.current = false;
      setLoadingMoreLikes(false);
    }
  }, [likesCursor]);

  const refreshAccountPlaylists = useCallback(async () => {
    setLoadingAccountPlaylists(true);
    try {
      const bundle = await scApi.getAccountPlaylists();
      setAccountPlaylists(bundle);
      if (bundle.liked_playlists.length === 0 && bundle.created_playlists.length > 0) {
        setPlaylistTab('created');
      }
    } catch {
      // ignore if guest mode
    } finally {
      setLoadingAccountPlaylists(false);
    }
  }, []);

  // Poll live backend playback, Dynamic Island status, downloads & OAuth login completion
  useEffect(() => {
    let mounted = true;
    const tick = async () => {
      try {
        const s = await scApi.syncState();
        if (!mounted) return;
        setSync(s);
        if (!isDraggingVolRef.current) {
          setLocalVolume(s.playback.volume);
          if (s.playback.volume > 0.02) {
            lastNonZeroVolRef.current = s.playback.volume;
          }
        }

        if (
          s.playback.last_error &&
          s.playback.last_error !== lastPlaybackErrRef.current
        ) {
          notify(s.playback.last_error);
        }
        lastPlaybackErrRef.current = s.playback.last_error;

        const nextAuthId = s.auth_user?.id ?? null;
        if (nextAuthId && prevAuthIdRef.current !== nextAuthId) {
          void refreshAccountPlaylists();
          if (likesSeededUserRef.current !== nextAuthId) {
            likesSeededUserRef.current = nextAuthId;
            void refreshLikesFirstPage();
          }
          if (prevAuthIdRef.current === null && loginOpen) {
            setLoginOpen(false);
            notify(`Đăng nhập thành công: Xin chào ${s.auth_user?.username}!`);
            void scApi.discover().then(setDiscoverTracks).catch(() => {});
          }
        }
        prevAuthIdRef.current = nextAuthId;
      } catch {
        // ignore startup transient
      }
    };
    void tick();
    const id = window.setInterval(tick, 260);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [loginOpen, notify, refreshAccountPlaylists, refreshLikesFirstPage]);

  const loadDiscover = useCallback(
    async (genreQuery?: string) => {
      setLoadingDiscover(true);
      try {
        const tracks = await scApi.discover(genreQuery);
        setDiscoverTracks(tracks);
      } catch (err) {
        notify(`Lỗi tải Discover: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setLoadingDiscover(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    void loadDiscover(GENRE_PILLS[0].query);
    void scApi.getMadeForYou().then(setMadeForYouCards).catch(() => {});
    void scApi.getLikes().then(setLikedTracks).catch(() => {});
    void scApi.getHistory().then(setHistoryTracks).catch(() => {});
    void scApi.getLocalPlaylists().then(setLocalPlaylists).catch(() => {});
    void refreshAccountPlaylists();
    void scApi.listDownloads().then(setDownloads).catch(() => {});
    void scApi
      .getSettings()
      .then((s) => {
        setSettings(s);
        if (s.theme_preset) setActiveTheme(s.theme_preset as ThemePresetId);
        if (
          s.track_view_mode === 'list' ||
          s.track_view_mode === 'grid' ||
          s.track_view_mode === 'wave'
        ) {
          setTrackViewMode(s.track_view_mode);
        }
        if (
          (s.show_whats_new_on_update ?? true) &&
          s.last_seen_version !== CURRENT_RELEASE_VERSION
        ) {
          setWhatsNewOpen(true);
          void scApi
            .setWhatsNewPrefs({ seen_version: CURRENT_RELEASE_VERSION })
            .then(setSettings)
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, [loadDiscover, refreshAccountPlaylists]);

  const applyThemePreset = useCallback(async (nextTheme: ThemePresetId) => {
    setActiveTheme(nextTheme);
    setSettings((prev) => (prev ? { ...prev, theme_preset: nextTheme } : prev));
    try {
      const saved = await scApi.setUiPrefs({ theme_preset: nextTheme });
      setSettings(saved);
    } catch {
      // ignore transient
    }
  }, []);

  const applyTrackViewMode = useCallback(
    (nextMode: TrackViewMode) => {
      setTrackViewMode(nextMode);
      setSettings((prev) => (prev ? { ...prev, track_view_mode: nextMode } : prev));
      void scApi
        .setUiPrefs({ track_view_mode: nextMode })
        .then(setSettings)
        .catch(() => {});
      const modeName =
        nextMode === 'list'
          ? 'Danh sách gọn (List)'
          : nextMode === 'grid'
          ? 'Lưới ảnh bìa (Grid)'
          : 'Thẻ sóng âm (Wave)';
      notify(`Chế độ hiển thị: ${modeName}`);
    },
    [notify]
  );

  const handleToggleLike = useCallback(
    (track: ScTrack) => {
      const currentlyLiked = sync?.liked_ids.includes(track.id) ?? false;
      setLikedTracks((prev) => {
        if (currentlyLiked) {
          return prev.filter((t) => t.id !== track.id);
        }
        if (prev.some((t) => t.id === track.id)) return prev;
        return [track, ...prev];
      });
      void scApi
        .toggleLike(track)
        .then((nowLiked) => {
          void scApi.getLikes().then(setLikedTracks).catch(() => {});
          notify(
            nowLiked
              ? `Đã thêm "${track.title}" vào Đã thích`
              : `Đã bỏ thích "${track.title}"`
          );
        })
        .catch(() => {});
    },
    [sync?.liked_ids, notify]
  );

  const handlePlayMadeForYou = useCallback(
    async (card: MadeForYouCard) => {
      setHydratingMixId(card.id);
      try {
        const tracks = await scApi.hydrateMix(card.seed_tracks);
        if (tracks.length > 0) {
          void scApi.playTrack(tracks[0], tracks);
          notify(`Đang phát ${card.title} (${tracks.length} bài pha trộn cá nhân hóa)`);
        }
      } catch (err) {
        notify(`Lỗi tạo Mix: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setHydratingMixId(null);
      }
    },
    [notify]
  );

  useEffect(() => {
    if (nav === 'likes') {
      void scApi.getLikes().then(setLikedTracks);
      if (sync?.auth_user && !likesCursor && !likesFetchingRef.current) {
        void refreshLikesFirstPage();
      }
    } else if (nav === 'feed') {
      setLoadingFeed(true);
      void scApi
        .getFollowingFeed()
        .then(setFeedItems)
        .catch(() => {})
        .finally(() => setLoadingFeed(false));
    } else if (nav === 'downloads') {
      void scApi.listDownloads().then(setDownloads);
    } else if (nav === 'history') {
      void scApi.getHistory().then(setHistoryTracks);
      if (sync?.auth_user) {
        void scApi
          .syncRemoteHistory()
          .then(setHistoryTracks)
          .catch(() => {});
      }
    } else if (nav === 'playlists') {
      void scApi.getLocalPlaylists().then(setLocalPlaylists);
      void refreshAccountPlaylists();
    } else if (nav === 'settings') {
      void scApi.getSettings().then(setSettings);
    }
  }, [
    nav,
    sync?.downloaded_ids.length,
    sync?.auth_user?.id,
    likesCursor,
    refreshAccountPlaylists,
    refreshLikesFirstPage,
  ]);

  const currentTrack = sync?.playback.current_track ?? discoverTracks[0] ?? null;
  const isCurrentActuallyLoaded = Boolean(sync?.playback.current_track);
  const isPlaying = Boolean(sync?.playback.is_playing);
  const authUser = sync?.auth_user ?? null;

  useEffect(() => {
    if (!currentTrack) {
      setActiveTrackBookmarks([]);
      return;
    }
    void scApi
      .getWaveform(currentTrack.id, currentTrack.waveform_url)
      .then(setHeroWaveform)
      .catch(() => {});
    void scApi
      .getComments(currentTrack.id)
      .then(setComments)
      .catch(() => setComments([]));
    void scApi
      .getBookmarks(currentTrack.id)
      .then(setActiveTrackBookmarks)
      .catch(() => setActiveTrackBookmarks([]));
  }, [currentTrack?.id, bookmarksModalOpen]);

  // Global keyboard shortcuts (Space, J/L ±5s, M mute, K Karaoke, B Bookmark, ? Shortcuts, Ctrl+V SoundCloud link)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setVisionOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        void scApi.winOpenMiniPlayer();
        return;
      }
      if (inInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (sync?.playback.current_track) {
          void scApi.togglePlay();
        } else if (currentTrack) {
          void scApi.playTrack(currentTrack, discoverTracks);
        }
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        if (e.ctrlKey || e.metaKey) {
          void scApi.prevTrack();
        } else if (sync?.playback.current_track) {
          void scApi.seekMs(Math.max(0, (sync.playback.position_ms ?? 0) - 5000));
        }
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        if (e.ctrlKey || e.metaKey) {
          void scApi.nextTrack();
        } else if (sync?.playback.current_track) {
          const dur = sync.playback.duration_ms || 0;
          void scApi.seekMs(Math.min(dur || 99999999, (sync.playback.position_ms ?? 0) + 5000));
        }
      } else if (e.key.toLowerCase() === 'm') {
        if (localVolume > 0.01) {
          void scApi.setVolume(0);
          setLocalVolume(0);
        } else {
          const restore = lastNonZeroVolRef.current || 0.85;
          void scApi.setVolume(restore);
          setLocalVolume(restore);
        }
      } else if (e.key.toLowerCase() === 'k') {
        if (currentTrack) {
          setCinemaInitialMode('lyrics');
          setCinemaOpen(true);
        }
      } else if (e.key.toLowerCase() === 'b') {
        if (sync?.playback.current_track) {
          const pos = sync.playback.position_ms ?? 0;
          void scApi
            .addBookmark(
              sync.playback.current_track.id,
              pos,
              null,
              `Mốc nhanh ${formatDurationMs(pos)}`
            )
            .then((bms) => {
              setActiveTrackBookmarks(bms);
              notify(`Đã đánh dấu mốc ${formatDurationMs(pos)}!`);
            });
        }
      } else if (e.key === 'Escape') {
        if (shortcutsModalOpen) setShortcutsModalOpen(false);
        else if (showRightDrawer) setShowRightDrawer(false);
      } else if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
        setShortcutsModalOpen((v) => !v);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || visionOpen || importModalOpen) return;
      const text = e.clipboardData?.getData('text')?.trim();
      if (
        text &&
        (text.startsWith('https://soundcloud.com/') ||
          text.startsWith('https://on.soundcloud.com/') ||
          text.startsWith('https://m.soundcloud.com/'))
      ) {
        e.preventDefault();
        notify('Đang mở nhanh link SoundCloud từ Clipboard...');
        void scApi
          .resolveUrl(text)
          .then((res) => {
            if (res.kind === 'track' && res.track) {
              void scApi.playTrack(res.track, [res.track]);
              notify(`Đang phát: ${res.track.title}`);
            } else if (res.kind === 'playlist' && res.playlist) {
              setRemotePlaylistView(res.playlist);
              setNav('sc_playlist');
            }
          })
          .catch((err) =>
            notify(`Không mở được link: ${err instanceof Error ? err.message : String(err)}`)
          );
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    sync?.playback.current_track,
    sync?.playback.position_ms,
    sync?.playback.duration_ms,
    currentTrack,
    discoverTracks,
    localVolume,
    visionOpen,
    importModalOpen,
    shortcutsModalOpen,
    showRightDrawer,
    notify,
  ]);

  const commitVolumeSmooth = useCallback((val: number, immediate = false) => {
    const clamped = Math.max(0, Math.min(1.25, val));
    setLocalVolume(clamped);
    if (clamped > 0.02) {
      lastNonZeroVolRef.current = clamped;
    }

    const now = performance.now();
    if (immediate || now - lastVolRpcTimeRef.current >= 40) {
      lastVolRpcTimeRef.current = now;
      if (pendingVolTimerRef.current) {
        window.clearTimeout(pendingVolTimerRef.current);
        pendingVolTimerRef.current = null;
      }
      void scApi.setVolume(clamped);
    } else if (!pendingVolTimerRef.current) {
      pendingVolTimerRef.current = window.setTimeout(() => {
        pendingVolTimerRef.current = null;
        lastVolRpcTimeRef.current = performance.now();
        void scApi.setVolume(clamped);
      }, 40);
    }
  }, []);

  const handlePlay = useCallback((track: ScTrack, contextQueue: ScTrack[]) => {
    void scApi.playTrack(track, contextQueue.length ? contextQueue : [track]);
  }, []);

  const handleDownload = useCallback(
    async (track: ScTrack, albumName?: string) => {
      try {
        await scApi.downloadTrack(track, albumName);
        notify(`Đang tải HQ về máy: ${track.title}`);
      } catch (err) {
        notify(`Lỗi tải: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [notify]
  );

  const handleSearchSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchInput.trim();
    if (!q) return;

    if (q.startsWith('http://') || q.startsWith('https://')) {
      setSearching(true);
      try {
        const resolved = await scApi.resolveUrl(q);
        if (resolved.track) {
          handlePlay(resolved.track, [resolved.track]);
          notify(`Đã mở bài nhạc từ link: ${resolved.track.title}`);
        } else if (resolved.playlist) {
          setRemotePlaylistView(resolved.playlist);
          setNav('sc_playlist');
        } else if (resolved.user) {
          await openArtist(resolved.user.id);
        }
      } catch (err) {
        notify(
          `Không phân giải được link SoundCloud: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      } finally {
        setSearching(false);
      }
      return;
    }

    setNav('search');
    setSearching(true);
    try {
      const [tr, pl, us] = await Promise.all([
        scApi.searchTracks(q),
        scApi.searchPlaylists(q),
        scApi.searchUsers(q),
      ]);
      setSearchTracksRes(tr);
      setSearchPlaylistsRes(pl);
      setSearchUsersRes(us);
    } catch (err) {
      notify(`Lỗi tìm kiếm: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSearching(false);
    }
  };

  const openArtist = async (userId: number) => {
    try {
      const detail = await scApi.getArtistDetail(userId);
      setArtistView(detail);
      setArtistTab('popular');
      setArtistReposts([]);
      setArtistLikes([]);
      setNav('artist');
    } catch (err) {
      notify(
        `Không tải được trang nghệ sĩ: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  const selectArtistSubTab = async (
    nextTab: 'popular' | 'tracks' | 'reposts' | 'playlists' | 'likes'
  ) => {
    setArtistTab(nextTab);
    if (!artistView) return;
    if (nextTab === 'reposts' && artistReposts.length === 0) {
      setLoadingArtistSub(true);
      try {
        const rep = await scApi.getArtistReposts(artistView.user.id);
        setArtistReposts(rep);
      } finally {
        setLoadingArtistSub(false);
      }
    } else if (nextTab === 'likes' && artistLikes.length === 0) {
      setLoadingArtistSub(true);
      try {
        const lk = await scApi.getArtistLikes(artistView.user.id);
        setArtistLikes(lk);
      } finally {
        setLoadingArtistSub(false);
      }
    }
  };

  const openRemotePlaylist = async (playlistId: number, autoPlay = false) => {
    setNav('sc_playlist');
    setLoadingRemotePlaylist(true);
    try {
      const pl = await scApi.getPlaylistDetail(playlistId);
      setRemotePlaylistView(pl);
      if (autoPlay && pl.tracks.length > 0) {
        handlePlay(pl.tracks[0], pl.tracks);
      }
    } catch (err) {
      notify(
        `Không tải được playlist: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setLoadingRemotePlaylist(false);
    }
  };

  const cycleRepeat = () => {
    const cur = sync?.playback.repeat_mode ?? 'off';
    const next: RepeatMode = cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off';
    void scApi.setRepeat(next);
  };

  const playbackProgress = useMemo(() => {
    if (!sync || !sync.playback.current_track || sync.playback.duration_ms <= 0) {
      return 0;
    }
    return Math.min(1, sync.playback.position_ms / sync.playback.duration_ms);
  }, [sync]);

  const likedSet = useMemo(() => new Set(sync?.liked_ids ?? []), [sync?.liked_ids]);
  const downloadedSet = useMemo(
    () => new Set(sync?.downloaded_ids ?? []),
    [sync?.downloaded_ids]
  );

  const selectedLocalPlaylist = useMemo(
    () =>
      localPlaylists.find((p) => p.id === selectedLocalPlId) ??
      localPlaylists[0] ??
      null,
    [localPlaylists, selectedLocalPlId]
  );

  const renderTrackRow = (
    track: ScTrack,
    queueContext: ScTrack[],
    idx?: number,
    onRemoveFromPl?: (tr: ScTrack) => void
  ) => {
    const isPlayingThis = sync?.playback.current_track?.id === track.id;
    const isLiked = likedSet.has(track.id);
    const isDownloaded = downloadedSet.has(track.id);
    const job = sync?.active_jobs.find((j) => j.track_id === track.id);
    const savedPct = sync?.progress_map?.[String(track.id)] ?? 0;

    return (
      <div
        key={`${track.id}-${idx ?? 0}`}
        style={{ '--stagger': idx ?? 0 } as React.CSSProperties}
        onDoubleClick={() => handlePlay(track, queueContext)}
        onContextMenu={(e) => {
          e.preventDefault();
          setPlaylistAddMenuTrack(track);
        }}
        className={`stagger-card group relative flex items-center justify-between gap-3.5 px-3.5 py-2.5 rounded-2xl border transition-all duration-200 ${
          isPlayingThis
            ? 'bg-gradient-to-r from-orange-500/18 via-orange-500/[0.07] to-white/[0.02] border-orange-500/45 shadow-[0_8px_28px_rgba(255,85,0,0.15)]'
            : 'bg-white/[0.025] hover:bg-white/[0.065] hover:-translate-y-[1.5px] border-white/[0.05] hover:border-white/[0.14] hover:shadow-lg'
        }`}
      >
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          <div className="relative w-11 h-11 rounded-xl overflow-hidden shrink-0 border border-white/10 shadow-md">
            <img
              src={highResArt(track)}
              alt=""
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
            />
            <button
              onClick={() =>
                isPlayingThis
                  ? void scApi.togglePlay()
                  : handlePlay(track, queueContext)
              }
              className={`absolute inset-0 bg-black/60 backdrop-blur-[1px] flex items-center justify-center transition-opacity duration-200 ${
                isPlayingThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              {isPlayingThis && isPlaying ? (
                <LiveEqBadge active={true} />
              ) : (
                <Play className="w-4 h-4 text-white fill-current ml-0.5" />
              )}
            </button>
            {(isPlayingThis || savedPct > 0) && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] bg-black/55">
                <div
                  className={`h-full transition-all duration-200 ${
                    !isPlayingThis && savedPct >= 100
                      ? 'bg-emerald-400'
                      : 'bg-orange-500'
                  }`}
                  style={{
                    width: `${Math.min(
                      100,
                      isPlayingThis ? playbackProgress * 100 : savedPct
                    )}%`,
                  }}
                />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                onClick={() => handlePlay(track, queueContext)}
                className={`text-sm font-semibold truncate cursor-pointer transition-colors ${
                  isPlayingThis
                    ? 'text-orange-400'
                    : 'text-zinc-100 group-hover:text-white'
                }`}
              >
                {track.title}
              </span>
              {isDownloaded && (
                <span className="text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                  OFFLINE
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs text-zinc-400 mt-0.5">
              <button
                onClick={() => void openArtist(track.user.id)}
                className="hover:text-orange-300 truncate transition-colors"
              >
                {track.user.username}
              </button>
              {track.playback_count != null && (
                <span className="text-[11px] text-zinc-500">
                  • {formatCompactCount(track.playback_count)} plays
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Inline Mini Waveform */}
        <div className="hidden lg:block w-40 opacity-85 group-hover:opacity-100 transition-opacity">
          <WaveformCanvas
            samples={isPlayingThis && heroWaveform ? heroWaveform.samples : []}
            progressRatio={isPlayingThis ? playbackProgress : 0}
            durationMs={track.duration}
            height={26}
            interactive={isPlayingThis}
            onSeekRatio={(r) => void scApi.seekMs(r * track.duration)}
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs font-mono text-zinc-400 w-12 text-right mr-1">
            {formatDurationMs(track.duration)}
          </span>

          <button
            onClick={() => handleToggleLike(track)}
            className={`p-1.5 rounded-xl transition active:scale-90 ${
              isLiked
                ? 'text-orange-500 bg-orange-500/15 animate-heart-pop'
                : 'text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
            title="Yêu thích"
          >
            <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
          </button>

          <button
            onClick={() => setPlaylistAddMenuTrack(track)}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-orange-300 hover:bg-white/10 transition active:scale-90"
            title="Thêm vào Playlist SoundCloud / Cục bộ"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => void handleDownload(track)}
            className={`p-1.5 rounded-xl transition active:scale-90 ${
              isDownloaded
                ? 'text-emerald-400 bg-emerald-500/15'
                : 'text-zinc-400 hover:text-orange-400 hover:bg-white/10'
            }`}
            title={isDownloaded ? 'Đã tải về máy' : 'Tải bài này về máy'}
          >
            {job &&
            (job.status === 'downloading' ||
              job.status === 'queued' ||
              job.status === 'tagging') ? (
              <span className="text-[10px] font-mono text-orange-400">
                {job.progress_percent}%
              </span>
            ) : isDownloaded ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            onClick={() => setPlaylistAddMenuTrack(track)}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 transition active:scale-90"
            title="Menu tùy chọn (Chuột phải)"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>

          {onRemoveFromPl && (
            <button
              onClick={() => onRemoveFromPl(track)}
              className="p-1.5 rounded-xl text-zinc-400 hover:text-red-400 hover:bg-red-500/15 transition active:scale-90"
              title="Gỡ bài này khỏi Playlist"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  // Compact 3-Icon Pill View Switcher (`[≡ | ⊞ | |||]`) — Drag-Isolated & Active Highlighted
  const renderViewModeSwitcher = () => (
    <div
      data-no-drag="true"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-0.5 p-1 rounded-full bg-white/[0.055] border border-white/[0.14] shadow-inner"
    >
      {[
        { id: 'list' as const, label: 'Danh sách gọn (List)', icon: List },
        { id: 'grid' as const, label: 'Lưới ảnh bìa (Grid)', icon: LayoutGrid },
        { id: 'wave' as const, label: 'Thẻ sóng âm (Wave)', icon: AudioWaveform },
      ].map((m) => {
        const Icon = m.icon;
        const active = trackViewMode === m.id;
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={active}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              applyTrackViewMode(m.id);
            }}
            className={`w-8.5 h-7 rounded-full flex items-center justify-center cursor-pointer transition-all duration-200 ${
              active
                ? 'bg-orange-500 text-white shadow-[0_2px_12px_rgba(249,115,22,0.45)] scale-[1.03]'
                : 'text-zinc-400 hover:text-white hover:bg-white/[0.08]'
            }`}
            title={m.label}
          >
            <Icon className="w-3.5 h-3.5 pointer-events-none" />
          </button>
        );
      })}
    </div>
  );

  const renderTracksCollection = (
    tracks: ScTrack[],
    emptyHint = 'Chưa có bài hát nào trong mục này.',
    onRemoveFromPl?: (tr: ScTrack) => void
  ) => {
    if (tracks.length === 0) {
      return (
        <div className="py-12 px-4 rounded-2xl bg-white/[0.025] border border-white/[0.07] text-center text-xs text-zinc-400">
          {emptyHint}
        </div>
      );
    }
    if (trackViewMode === 'list') {
      return (
        <div className="space-y-1.5">
          {tracks.map((tr, i) => renderTrackRow(tr, tracks, i, onRemoveFromPl))}
        </div>
      );
    }
    return (
      <WaveTrackGrid
        tracks={tracks}
        mode={trackViewMode}
        currentTrackId={sync?.playback.current_track?.id ?? null}
        isPlaying={isPlaying}
        playbackProgress={playbackProgress}
        likedSet={likedSet}
        downloadedSet={downloadedSet}
        progressMap={sync?.progress_map}
        onPlay={handlePlay}
        onOpenArtist={(uid) => void openArtist(uid)}
        onAddMenu={setPlaylistAddMenuTrack}
        onDownload={(tr) => void handleDownload(tr)}
        onToggleLike={handleToggleLike}
        onRemoveFromPlaylist={onRemoveFromPl}
        onNotify={notify}
      />
    );
  };

  const renderPlaylistsCollection = (playlists: ScPlaylist[], emptyHint: string) => {
    if (playlists.length === 0) {
      return (
        <div className="py-12 px-4 rounded-2xl bg-white/[0.025] border border-white/[0.07] text-center text-xs text-zinc-400">
          {emptyHint}
        </div>
      );
    }

    if (trackViewMode === 'list') {
      return (
        <div className="space-y-2">
          {playlists.map((pl, plIdx) => (
            <div
              key={pl.id}
              style={{ '--stagger': Math.min(plIdx, 18) } as React.CSSProperties}
              onClick={() => void openRemotePlaylist(pl.id, false)}
              className="stagger-card group flex items-center justify-between gap-4 px-3.5 py-2.5 rounded-2xl bg-white/[0.028] hover:bg-white/[0.07] border border-white/[0.07] hover:border-orange-500/40 cursor-pointer transition-all"
            >
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                <div className="relative w-13 h-13 rounded-xl overflow-hidden shrink-0 border border-white/10 shadow">
                  <CoverImage
                    candidates={playlistArtCandidates(pl)}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-white group-hover:text-orange-200 truncate">
                    {pl.title}
                  </div>
                  <div className="text-xs text-zinc-400 truncate mt-0.5">
                    {pl.user?.username || authUser?.username || 'SoundCloud'} ·{' '}
                    <span className="text-orange-300 font-semibold">
                      {pl.track_count || pl.tracks.length} tracks
                    </span>
                    {pl.is_album ? ' · Album' : ''}
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-2 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => void openRemotePlaylist(pl.id, true)}
                  className="px-3.5 py-1.5 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white flex items-center gap-1.5 shadow transition"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Phát
                </button>
                <button
                  type="button"
                  onClick={() => void openRemotePlaylist(pl.id, false)}
                  className="px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-semibold text-zinc-200 transition"
                >
                  Mở
                </button>
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (trackViewMode === 'wave') {
      return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {playlists.map((pl, plIdx) => (
            <div
              key={pl.id}
              style={{ '--stagger': Math.min(plIdx, 18) } as React.CSSProperties}
              onClick={() => void openRemotePlaylist(pl.id, false)}
              className="stagger-card group flex items-center gap-4 p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.065] border border-white/[0.085] hover:border-orange-500/40 cursor-pointer transition-all shadow-lg"
            >
              <div className="relative w-24 h-24 rounded-xl overflow-hidden shrink-0 border border-white/10 shadow-md">
                <CoverImage
                  candidates={playlistArtCandidates(pl)}
                  className="w-full h-full object-cover group-hover:scale-106 transition-transform duration-500"
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void openRemotePlaylist(pl.id, true);
                  }}
                  className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity"
                  title="Phát ngay Playlist"
                >
                  <div className="w-10 h-10 rounded-full bg-orange-500 text-white flex items-center justify-center shadow-xl">
                    <Play className="w-4.5 h-4.5 fill-current ml-0.5" />
                  </div>
                </button>
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-orange-500/15 border border-orange-500/30 text-[10px] font-mono font-bold text-orange-300">
                    {pl.is_album ? 'ALBUM' : 'PLAYLIST'} · {pl.track_count || pl.tracks.length} BÀI
                  </span>
                </div>
                <div className="text-sm font-extrabold text-white group-hover:text-orange-200 truncate">
                  {pl.title}
                </div>
                <div className="text-xs text-zinc-400 truncate">
                  {pl.user?.username || authUser?.username || 'SoundCloud'}
                </div>
                {pl.tracks.some((t) => t.title) && (
                  <div className="text-[11px] text-zinc-500 truncate">
                    {pl.tracks
                      .filter((t) => t.title)
                      .slice(0, 2)
                      .map((t) => t.title)
                      .join(' • ')}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {playlists.map((pl, plIdx) => (
          <div
            key={pl.id}
            style={{ '--stagger': Math.min(plIdx, 18) } as React.CSSProperties}
            onClick={() => void openRemotePlaylist(pl.id, false)}
            className="stagger-card group rounded-2xl bg-white/[0.03] hover:bg-white/[0.065] border border-white/[0.08] hover:border-orange-500/40 p-3 cursor-pointer transition-all duration-200 hover:-translate-y-1 shadow-lg space-y-2.5"
          >
            <div className="relative aspect-square rounded-xl overflow-hidden border border-white/10 shadow">
              <CoverImage
                candidates={playlistArtCandidates(pl)}
                className="w-full h-full object-cover group-hover:scale-106 transition-transform duration-500"
              />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void openRemotePlaylist(pl.id, true);
                }}
                className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity"
                title="Mở & Phát ngay Playlist"
              >
                <div className="w-11 h-11 rounded-full bg-orange-500 text-white flex items-center justify-center shadow-xl">
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                </div>
              </button>
            </div>

            <div className="px-0.5">
              <div className="text-xs font-extrabold text-white group-hover:text-orange-200 truncate">
                {pl.title}
              </div>
              <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                {pl.track_count || pl.tracks.length} tracks ·{' '}
                {pl.user?.username || authUser?.username || 'SoundCloud'}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const todayStamp = useMemo(() => {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}/${dd}`;
  }, []);

  const dailyMixCard = madeForYouCards[0] ?? null;
  const dailyPreviewTracks = useMemo(() => {
    const seeds = dailyMixCard?.seed_tracks ?? [];
    const combined = [...seeds, ...discoverTracks];
    const seen = new Set<number>();
    const out: ScTrack[] = [];
    for (const t of combined) {
      if (t && t.id > 0 && !seen.has(t.id)) {
        seen.add(t.id);
        out.push(t);
        if (out.length >= 3) break;
      }
    }
    return out;
  }, [dailyMixCard, discoverTracks]);

  const moreLikeStationSeeds = useMemo(() => {
    const combined = [...likedTracks.slice(0, 6), ...historyTracks.slice(0, 6), ...discoverTracks.slice(0, 10)];
    const seen = new Set<number>();
    const out: ScTrack[] = [];
    for (const t of combined) {
      if (t && t.id > 0 && !seen.has(t.id)) {
        seen.add(t.id);
        out.push(t);
        if (out.length >= 10) break;
      }
    }
    return out;
  }, [likedTracks, historyTracks, discoverTracks]);

  const filteredLikedTracks = useMemo(() => {
    const q = likesFilter.trim().toLowerCase();
    if (!q) return likedTracks;
    return likedTracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.user.username.toLowerCase().includes(q) ||
        (t.genre && t.genre.toLowerCase().includes(q))
    );
  }, [likedTracks, likesFilter]);

  const liquidGlassActive = Boolean(
    (settings?.liquid_glass_enabled ?? true) && !settings?.ultra_lite_mode
  );
  const activeDurationMs = isCurrentActuallyLoaded
    ? sync?.playback.duration_ms ?? currentTrack?.duration ?? 0
    : currentTrack?.duration ?? 0;
  const activeQualityLabel = isCurrentActuallyLoaded
    ? sync?.playback.stream_quality_label || '160K AAC'
    : 'READY';
  const isPreviewStream = activeQualityLabel.toUpperCase().includes('PREVIEW');

  return (
    <div
      data-theme={activeTheme}
      data-glass={liquidGlassActive ? 'on' : 'off'}
      className="sc-themed-canvas relative h-screen w-screen flex text-zinc-100 overflow-hidden border border-white/[0.09] select-none"
    >
      {/* Living Dual-Orb Ambient Artwork Aurora Backdrop (Auto-disabled in Standard Material 2D / Ultra-Lite) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        {liquidGlassActive && currentTrack && (
          <>
            <img
              key={`orb-a-${currentTrack.id}`}
              src={highResArt(currentTrack)}
              alt=""
              className="animate-aurora absolute -top-28 left-1/5 w-[580px] h-[580px] object-cover rounded-full blur-[150px] opacity-[0.18] transition-all duration-1000"
            />
            <img
              key={`orb-b-${currentTrack.id}`}
              src={highResArt(currentTrack)}
              alt=""
              className="animate-aurora-reverse absolute -bottom-32 right-1/6 w-[500px] h-[500px] object-cover rounded-full blur-[155px] opacity-[0.14] transition-all duration-1000"
            />
          </>
        )}
      </div>

      {/* LEFT FLOATING VERTICAL PILL SIDEBAR RAIL (Liquid Glass Chrome + Spring Rail) */}
      <aside
        className={`sc-liquid-chrome sc-spring-rail relative z-30 m-2.5 mr-0 rounded-[24px] bg-white/[0.032] backdrop-blur-2xl border border-white/[0.11] shadow-[0_14px_45px_rgba(0,0,0,0.55)] flex flex-col justify-between py-3 px-2 shrink-0 ${
          sidebarExpanded ? 'w-54' : 'w-15'
        }`}
      >
        <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 flex flex-col items-center">
          {/* Hamburger Toggle */}
          <button
            onClick={() => setSidebarExpanded((v) => !v)}
            className="w-11 h-10 rounded-2xl hover:bg-white/[0.07] text-zinc-400 hover:text-white flex items-center justify-center transition self-start ml-0.5"
            title={sidebarExpanded ? 'Thu gọn thanh bên' : 'Mở rộng thanh bên'}
          >
            <Menu className="w-4 h-4" />
          </button>

          {[
            { id: 'home', label: 'Khám phá', icon: Compass },
            { id: 'feed', label: 'Đang theo dõi', icon: Rss },
            { id: 'search', label: 'Tìm kiếm', icon: Search },
            { id: 'likes', label: 'Đã thích', icon: Heart },
            { id: 'playlists', label: 'Playlists', icon: ListMusic },
            { id: 'history', label: 'Vừa nghe', icon: Clock },
            { id: 'downloads', label: 'Đã tải HQ', icon: Download },
          ].map((item) => {
            const Icon = item.icon;
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setNav(item.id as NavTab)}
                title={item.label}
                className={`relative w-full h-11 rounded-2xl flex items-center ${
                  sidebarExpanded ? 'px-3 gap-3 justify-start' : 'justify-center'
                } text-xs font-bold transition-all duration-200 ${
                  active
                    ? 'bg-white/[0.11] text-white border border-white/[0.16] shadow-[0_4px_16px_rgba(0,0,0,0.35)]'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.05] border border-transparent'
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-orange-400 shadow-[0_0_8px_#fb923c]" />
                )}
                <Icon
                  className={`w-4.5 h-4.5 shrink-0 ${
                    active ? 'text-orange-400' : ''
                  }`}
                />
                {sidebarExpanded && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}

          {/* Exclusive Vision OCR Trigger in Rail */}
          <button
            onClick={() => setVisionOpen(true)}
            title="Tìm nhạc qua Ảnh + Độ dài (Ctrl+I)"
            className={`w-full h-11 rounded-2xl flex items-center ${
              sidebarExpanded ? 'px-3 gap-3 justify-start' : 'justify-center'
            } text-xs font-bold text-orange-300 hover:bg-orange-500/15 border border-transparent hover:border-orange-500/30 transition`}
          >
            <Camera className="w-4.5 h-4.5 shrink-0" />
            {sidebarExpanded && <span className="truncate">Tìm qua Ảnh OCR</span>}
          </button>

          {/* Mini Currently Playing Artwork Square inside Rail */}
          {currentTrack && (
            <div className="pt-2">
              <button
                onClick={() => {
                  setCinemaInitialMode('player');
                  setCinemaOpen(true);
                }}
                title={`Đang phát: ${currentTrack.title} (Mở Cinema Stage)`}
                className="group relative w-10 h-10 rounded-xl overflow-hidden border border-white/15 shadow-md hover:border-orange-400 transition"
              >
                <img
                  src={highResArt(currentTrack)}
                  alt=""
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300"
                />
              </button>
            </div>
          )}
        </div>

        {/* Bottom User Avatar Circle + Settings Gear */}
        <div className="space-y-2 flex flex-col items-center pt-2 border-t border-white/[0.07]">
          <button
            onClick={() => setLoginOpen(true)}
            title={
              authUser
                ? `Tài khoản SoundCloud: @${authUser.username}`
                : 'Đăng nhập tài khoản SoundCloud'
            }
            className={`w-full flex items-center ${
              sidebarExpanded ? 'px-2.5 py-1.5 gap-2.5 justify-start' : 'justify-center py-1'
            } rounded-2xl hover:bg-white/[0.06] transition`}
          >
            {authUser?.avatar_url ? (
              <img
                src={authUser.avatar_url.replace('-large.', '-t500x500.')}
                alt=""
                className="w-8 h-8 rounded-full object-cover ring-2 ring-orange-400/70 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-teal-600/80 ring-2 ring-orange-400/70 text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                {authUser ? authUser.username.slice(0, 1).toUpperCase() : 'G'}
              </div>
            )}
            {sidebarExpanded && (
              <div className="min-w-0 text-left">
                <div className="text-xs font-bold text-white truncate">
                  {authUser ? authUser.username : 'Đăng nhập'}
                </div>
                <div className="text-[10px] text-zinc-400 truncate">
                  {authUser ? 'SoundCloud Sync' : 'Guest'}
                </div>
              </div>
            )}
          </button>

          <button
            onClick={() => setNav('settings')}
            title="Cài đặt hệ thống"
            className={`w-full h-10 rounded-2xl flex items-center ${
              sidebarExpanded ? 'px-3 gap-3 justify-start' : 'justify-center'
            } text-xs font-semibold transition ${
              nav === 'settings'
                ? 'bg-white/[0.11] text-white'
                : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Settings className="w-4.5 h-4.5 shrink-0" />
            {sidebarExpanded && <span>Cài đặt</span>}
          </button>
        </div>
      </aside>

      {/* RIGHT MAIN COLUMN: Clean Frameless Header + Scrollable Canvas */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean Minimal Frameless Top Bar */}
        <header
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            if (
              !(e.target instanceof Element) ||
              e.target.closest(
                'button, input, textarea, select, a, form, label, [role="button"], [data-no-drag]'
              )
            ) {
              return;
            }
            void scApi.winDrag();
          }}
          className="h-14 px-6 flex items-center justify-between gap-4 shrink-0"
        >
          <div
            data-no-drag="true"
            onMouseDown={(e) => e.stopPropagation()}
            className="flex items-center gap-2.5 min-w-0"
          >
            {nav !== 'home' && (
              <button
                onClick={() => setNav('home')}
                className="p-1.5 rounded-full bg-white/[0.05] hover:bg-white/10 border border-white/10 text-zinc-300 transition cursor-pointer"
                title="Về trang chủ Discover"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 truncate">
              {todayStamp} · {nav === 'home' ? 'MADE FOR YOU' : nav.toUpperCase()}
            </span>
          </div>

          {/* Sleek Pill Search Input */}
          <form
            data-no-drag="true"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={handleSearchSubmit}
            className="flex-1 max-w-md flex items-center"
          >
            <div className="relative w-full group">
              <Search className="w-3.5 h-3.5 text-zinc-500 group-focus-within:text-orange-400 absolute left-3.5 top-1/2 -translate-y-1/2 transition-colors" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Tìm bài hát, nghệ sĩ, hoặc dán link SoundCloud... (Ctrl+K)"
                className="w-full rounded-full bg-white/[0.045] hover:bg-white/[0.07] focus:bg-black/60 border border-white/[0.09] focus:border-orange-500/60 pl-9 pr-16 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none transition-all"
              />
              <button
                type="button"
                onClick={() => setVisionOpen(true)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-0.5 rounded-full bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-[10px] font-bold text-orange-300 flex items-center gap-1 transition"
                title="Tìm nhạc qua Ảnh + Độ dài (Ctrl+I)"
              >
                <Camera className="w-3 h-3" />
                <span>OCR</span>
              </button>
            </div>
          </form>

          {/* Right Header Cluster: Dynamic Island + Theme + View Switcher + Pill Window Controls */}
          <div
            data-no-drag="true"
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2 shrink-0"
          >
            <button
              onClick={() => void scApi.winToggleIsland()}
              className={`px-3 py-1.5 rounded-full text-[11px] font-bold flex items-center gap-1.5 border transition active:scale-95 ${
                sync?.island_active
                  ? 'bg-[#050508] text-white border-orange-500/60 shadow-[0_0_16px_rgba(255,85,0,0.25)]'
                  : 'bg-white/[0.045] hover:bg-white/10 text-zinc-300 border-white/[0.1]'
              }`}
              title="Bật / Tắt Dynamic Island cố định trên đỉnh màn hình"
            >
              <LiveEqBadge active={Boolean(sync?.island_active && isPlaying)} />
              <span className="hidden xl:inline">Island</span>
            </button>

            <button
              onClick={() => setWrappedOpen(true)}
              className="hidden lg:flex w-8 h-8 rounded-full bg-white/[0.045] hover:bg-orange-500/20 border border-white/[0.1] items-center justify-center text-orange-300 transition"
              title="Thẻ thống kê SoundCloud Wrapped PNG (1080×1350)"
            >
              <Award className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setWhatsNewOpen(true)}
              className="hidden lg:flex w-8 h-8 rounded-full bg-white/[0.045] hover:bg-orange-500/20 border border-white/[0.1] items-center justify-center text-amber-300 transition"
              title="Có gì mới & So sánh Bản cũ vs Bản mới"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                const curIdx = NINE_THEME_CARDS.findIndex((t) => t.id === activeTheme);
                const next = NINE_THEME_CARDS[(curIdx + 1) % NINE_THEME_CARDS.length];
                void applyThemePreset(next.id);
                notify(`Chủ đề (${(curIdx + 1) % NINE_THEME_CARDS.length + 1}/9): ${next.label}`);
              }}
              className="w-8 h-8 rounded-full bg-white/[0.045] hover:bg-white/10 border border-white/[0.1] flex items-center justify-center text-zinc-300 hover:text-orange-300 transition"
              title="Đổi nhanh 9 Chủ đề Liquid Glass (kèm Apple Pearl Light)"
            >
              <Palette className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => setShortcutsModalOpen(true)}
              className="hidden md:flex w-8 h-8 rounded-full bg-white/[0.045] hover:bg-white/10 border border-white/[0.1] items-center justify-center text-zinc-300 hover:text-white transition"
              title="Bảng phím tắt (?)"
            >
              <Keyboard className="w-3.5 h-3.5" />
            </button>

            {nav !== 'settings' && renderViewModeSwitcher()}

            {/* Pill Window Control Capsule */}
            <div className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.1]">
              <button
                onClick={() => void scApi.winOpenMiniPlayer()}
                className="w-7 h-6 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-orange-300 transition"
                title="Floating Miniplayer"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => void scApi.winMinimize()}
                className="w-7 h-6 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
                title="Thu nhỏ"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => void scApi.winToggleMaximize()}
                className="w-7 h-6 rounded-full hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition"
                title="Phóng to / Khôi phục"
              >
                <Square className="w-3 h-3" />
              </button>
              <button
                onClick={() => void scApi.winClose()}
                className="w-7 h-6 rounded-full hover:bg-red-500/85 flex items-center justify-center text-zinc-400 hover:text-white transition"
                title="Thu xuống System Tray"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Scrollable Main Content Viewport (pb-28 so content glides underneath Floating Liquid Glass Player!) */}
        <main
          onScroll={(e) => {
            if (
              nav === 'likes' &&
              !likesFilter.trim() &&
              likesCursor &&
              !likesFetchingRef.current
            ) {
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 360) {
                void loadMoreLikes();
              }
            }
          }}
          className="flex-1 overflow-y-auto px-6 pt-1 pb-28 space-y-7"
        >
          {/* HOME & DISCOVER */}
          {nav === 'home' && (
            <div className="animate-view-enter space-y-7">
              {/* Welcome Back Title Row */}
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
                    Welcome back, {authUser ? authUser.username : 'SoundCloud RS'}
                  </h1>
                  <button
                    onClick={() => {
                      void loadDiscover(
                        activeGenre === '__personal_feed__' ? undefined : activeGenre
                      );
                      void scApi.getMadeForYou().then(setMadeForYouCards).catch(() => {});
                    }}
                    className="w-8 h-8 rounded-full bg-white/[0.05] hover:bg-white/12 border border-white/10 flex items-center justify-center text-zinc-400 hover:text-white transition active:rotate-180 duration-300"
                    title="Làm mới trang Khám phá"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Wide Daily Mix Hero Banner Card */}
              {dailyPreviewTracks.length > 0 && (
                <div className="relative rounded-[26px] overflow-hidden border border-white/[0.11] bg-white/[0.028] backdrop-blur-xl p-6 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
                  {/* Giant Subtle Date Watermark */}
                  <div className="pointer-events-none select-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[96px] font-black tracking-tighter text-white/[0.025]">
                    {todayStamp}
                  </div>

                  <div className="relative z-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
                    {/* Left Column: Badge + Daily Mix + Play Pill */}
                    <div className="space-y-2.5 max-w-xs shrink-0">
                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#c99b78]/18 border border-[#c99b78]/35 text-[10px] font-mono font-bold text-[#e5be9e]">
                        {todayStamp} · MADE FOR YOU
                      </span>
                      <h2 className="text-2xl font-extrabold text-white tracking-tight">
                        Daily Mix
                      </h2>
                      <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                        {dailyPreviewTracks.map((t) => t.user.username).join(' / ')} · 34 tracks
                      </p>
                      <div className="pt-1 flex items-center gap-2">
                        <button
                          onClick={() =>
                            dailyMixCard
                              ? void handlePlayMadeForYou(dailyMixCard)
                              : handlePlay(dailyPreviewTracks[0], discoverTracks)
                          }
                          disabled={hydratingMixId === dailyMixCard?.id}
                          className="btn-shimmer px-6 py-2 rounded-full bg-[#c99b78] hover:bg-[#d8ad8c] text-zinc-950 text-xs font-extrabold flex items-center gap-2 shadow-lg transition active:scale-95"
                        >
                          {hydratingMixId === dailyMixCard?.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          Play
                        </button>
                      </div>
                    </div>

                    {/* Middle Column: Numbered 01 / 02 / 03 Preview Tracks */}
                    <div className="flex-1 min-w-0 space-y-2.5 w-full">
                      {dailyPreviewTracks.map((tr, idx) => (
                        <div
                          key={tr.id}
                          onClick={() => handlePlay(tr, discoverTracks.length ? discoverTracks : dailyPreviewTracks)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setPlaylistAddMenuTrack(tr);
                          }}
                          className="group flex items-center justify-between gap-3 px-3 py-1.5 rounded-xl hover:bg-white/[0.05] cursor-pointer transition"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="text-xs font-mono font-bold text-zinc-500 group-hover:text-orange-400">
                              0{idx + 1}
                            </span>
                            <span
                              className={`text-xs truncate ${
                                idx === 0
                                  ? 'font-extrabold text-white'
                                  : 'font-medium text-zinc-400 group-hover:text-zinc-100'
                              }`}
                            >
                              {tr.title} — <span className="text-zinc-400">{tr.user.username}</span>
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPlaylistAddMenuTrack(tr);
                            }}
                            className="opacity-0 group-hover:opacity-100 p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-orange-300 transition"
                            title="Thêm vào Playlist"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Right Column: Stacked Dual 3D Album Covers */}
                    <div
                      onClick={() =>
                        dailyMixCard
                          ? void handlePlayMadeForYou(dailyMixCard)
                          : handlePlay(dailyPreviewTracks[0], discoverTracks)
                      }
                      className="hidden sm:flex relative w-34 h-28 items-center justify-end shrink-0 cursor-pointer group"
                    >
                      {dailyPreviewTracks[1] && (
                        <img
                          src={highResArt(dailyPreviewTracks[1])}
                          alt=""
                          className="absolute right-8 top-2 w-24 h-24 rounded-2xl object-cover border border-white/15 opacity-70 -rotate-6 group-hover:-translate-x-1.5 transition-transform duration-300 shadow-lg"
                        />
                      )}
                      <img
                        src={highResArt(dailyPreviewTracks[0])}
                        alt=""
                        className="relative z-10 w-27 h-27 rounded-2xl object-cover border border-white/20 shadow-2xl group-hover:scale-105 transition-transform duration-300"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Genre Pills + Full Stream Collection RIGHT ABOVE THE FOLD (Instant List / Grid / Wave Response!) */}
              <section className="space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {authUser && (
                      <button
                        onClick={() => {
                          setActiveGenre('__personal_feed__');
                          void loadDiscover(undefined);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border transition ${
                          activeGenre === '__personal_feed__'
                            ? 'bg-orange-500 text-white border-orange-400 shadow'
                            : 'bg-white/[0.04] hover:bg-white/[0.08] text-orange-200 border-orange-500/30'
                        }`}
                      >
                        Following & Stream
                      </button>
                    )}
                    {GENRE_PILLS.map((g) => (
                      <button
                        key={g.label}
                        onClick={() => {
                          setActiveGenre(g.query);
                          void loadDiscover(g.query);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border transition ${
                          activeGenre === g.query
                            ? 'bg-orange-500 text-white border-orange-400 shadow'
                            : 'bg-white/[0.035] hover:bg-white/[0.08] text-zinc-300 border-white/[0.08]'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>

                {loadingDiscover ? (
                  <div className="space-y-3">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="h-24 rounded-2xl bg-white/[0.03] border border-white/[0.06] animate-pulse"
                      />
                    ))}
                  </div>
                ) : (
                  renderTracksCollection(
                    discoverTracks,
                    'Không tải được danh sách Khám phá. Bấm nút Làm mới ở góc trên để thử lại.'
                  )
                )}
              </section>

              {/* Shelf 1: "More of what you like" (Square Cover Station Cards with < > arrows!) */}
              {moreLikeStationSeeds.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-extrabold text-white tracking-tight">
                      More of what you like
                    </h2>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          moreLikeScrollRef.current?.scrollBy({ left: -380, behavior: 'smooth' })
                        }
                        className="p-1.5 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white transition"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() =>
                          moreLikeScrollRef.current?.scrollBy({ left: 380, behavior: 'smooth' })
                        }
                        className="p-1.5 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white transition"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div
                    ref={moreLikeScrollRef}
                    className="flex items-start gap-4 overflow-x-auto pb-1 scroll-smooth"
                  >
                    {moreLikeStationSeeds.map((seed, sIdx) => {
                      const mixKey = `station-${seed.id}`;
                      const busy = hydratingMixId === mixKey;
                      return (
                        <div
                          key={mixKey}
                          style={{ '--stagger': sIdx } as React.CSSProperties}
                          onClick={async () => {
                            setHydratingMixId(mixKey);
                            try {
                              const mix = await scApi.hydrateMix([seed]);
                              if (mix.length) {
                                handlePlay(mix[0], mix);
                                notify(`Đài Radio từ "${seed.title}" (${mix.length} bài)`);
                              }
                            } finally {
                              setHydratingMixId(null);
                            }
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setPlaylistAddMenuTrack(seed);
                          }}
                          className="stagger-card group w-42 shrink-0 cursor-pointer space-y-2"
                        >
                          <div className="relative w-42 h-42 rounded-2xl overflow-hidden border border-white/10 shadow-lg">
                            <img
                              src={highResArt(seed)}
                              alt=""
                              className="w-full h-full object-cover group-hover:scale-106 transition-transform duration-500"
                            />
                            <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                              <div className="w-11 h-11 rounded-full bg-orange-500 text-white flex items-center justify-center shadow-xl">
                                {busy ? (
                                  <Loader2 className="w-5 h-5 animate-spin" />
                                ) : (
                                  <Play className="w-5 h-5 fill-current ml-0.5" />
                                )}
                              </div>
                            </div>
                          </div>
                          <div>
                            <div className="text-xs font-bold text-white truncate group-hover:text-orange-200">
                              Related tracks: {seed.title}
                            </div>
                            <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                              {seed.user.username}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Shelf 2: "Recently played" */}
              {historyTracks.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-extrabold text-white tracking-tight">
                      Recently played
                    </h2>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() =>
                          recentScrollRef.current?.scrollBy({ left: -380, behavior: 'smooth' })
                        }
                        className="p-1.5 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white transition"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() =>
                          recentScrollRef.current?.scrollBy({ left: 380, behavior: 'smooth' })
                        }
                        className="p-1.5 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white transition"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div
                    ref={recentScrollRef}
                    className="flex items-start gap-4 overflow-x-auto pb-1 scroll-smooth"
                  >
                    {historyTracks.slice(0, 14).map((tr, hIdx) => (
                      <div
                        key={`rec-${tr.id}-${hIdx}`}
                        onClick={() => handlePlay(tr, historyTracks)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setPlaylistAddMenuTrack(tr);
                        }}
                        className="group w-38 shrink-0 cursor-pointer space-y-2"
                      >
                        <div className="relative w-38 h-38 rounded-2xl overflow-hidden border border-white/10 shadow-md">
                          <img
                            src={highResArt(tr)}
                            alt=""
                            className="w-full h-full object-cover group-hover:scale-106 transition-transform duration-500"
                          />
                          <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <div className="w-10 h-10 rounded-full bg-orange-500 text-white flex items-center justify-center shadow-xl">
                              <Play className="w-4 h-4 fill-current ml-0.5" />
                            </div>
                          </div>
                        </div>
                        <div>
                          <div className="text-xs font-bold text-white truncate group-hover:text-orange-200">
                            {tr.title}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate">
                            {tr.user.username}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Shelf 3: Made For You Mixes (Weekly Wave, Taste Mix, Artist Radio) */}
              {madeForYouCards.length > 1 && (
                <section className="space-y-3">
                  <h2 className="text-base font-extrabold text-white tracking-tight">
                    Made For You & Artist Stations
                  </h2>
                  <div className="flex items-stretch gap-3.5 overflow-x-auto pb-1">
                    {madeForYouCards.slice(1).map((card, mIdx) => {
                      const loadingThis = hydratingMixId === card.id;
                      return (
                        <div
                          key={card.id}
                          style={{ '--stagger': mIdx } as React.CSSProperties}
                          onClick={() => !loadingThis && void handlePlayMadeForYou(card)}
                          className="stagger-card group relative w-56 shrink-0 rounded-2xl overflow-hidden border border-white/[0.1] hover:border-orange-400/50 bg-white/[0.03] hover:bg-white/[0.065] p-3.5 cursor-pointer transition-all duration-300"
                        >
                          <div className="flex items-center gap-3 mb-2">
                            <div className="relative w-13 h-13 rounded-xl overflow-hidden shrink-0 border border-white/15">
                              <img
                                src={card.artwork_url || highResArt(card.seed_tracks[0])}
                                alt=""
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                {loadingThis ? (
                                  <Loader2 className="w-4 h-4 text-orange-400 animate-spin" />
                                ) : (
                                  <Play className="w-4 h-4 text-white fill-current ml-0.5" />
                                )}
                              </div>
                            </div>
                            <div className="min-w-0">
                              <span
                                className="inline-block text-[9px] font-mono font-extrabold px-1.5 py-0.5 rounded text-white"
                                style={{
                                  background: `linear-gradient(90deg, ${card.accent_from}, ${card.accent_to})`,
                                }}
                              >
                                {card.badge}
                              </span>
                              <div className="text-xs font-extrabold text-white truncate mt-1">
                                {card.title}
                              </div>
                            </div>
                          </div>
                          <p className="text-[11px] text-zinc-400 line-clamp-2">
                            {card.subtitle}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* SEARCH VIEW */}
          {nav === 'search' && (
            <div className="animate-view-enter space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  {[
                    { id: 'tracks', label: `Tracks (${searchTracksRes.length})` },
                    {
                      id: 'playlists',
                      label: `Playlists (${searchPlaylistsRes.length})`,
                    },
                    { id: 'users', label: `Artists (${searchUsersRes.length})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() =>
                        setSearchKind(tab.id as 'tracks' | 'playlists' | 'users')
                      }
                      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                        searchKind === tab.id
                          ? 'bg-orange-500 text-white shadow-md shadow-orange-500/25'
                          : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setVisionOpen(true)}
                    className="px-3.5 py-1.5 rounded-full bg-orange-500/15 border border-orange-500/30 text-xs font-semibold text-orange-300 flex items-center gap-1.5 hover:bg-orange-500/25 transition"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Tìm qua Ảnh + Độ dài (Ctrl+I)
                  </button>
                </div>
              </div>

              {searching ? (
                <div className="py-16 flex flex-col items-center gap-2 text-zinc-400">
                  <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
                  <span className="text-xs">Đang tìm trên SoundCloud...</span>
                </div>
              ) : searchTracksRes.length === 0 &&
                searchPlaylistsRes.length === 0 &&
                searchUsersRes.length === 0 ? (
                <div className="p-8 rounded-3xl bg-white/[0.028] border border-white/[0.08] text-center space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-extrabold text-white">
                      Tìm kiếm bài hát, Remix, DJ Set hoặc dán thẳng Link SoundCloud
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Gõ từ khóa trên thanh tìm kiếm (Ctrl+K), bấm thẻ gợi ý bên dưới, hoặc quét ảnh chụp màn hình qua OCR (Ctrl+I).
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    {[
                      'Viet Remix Nonstop',
                      'Brazilian Phonk',
                      'Synthwave Chill',
                      'Lo-Fi Late Night',
                      'Melodic Techno',
                    ].map((quickQ) => (
                      <button
                        key={quickQ}
                        type="button"
                        onClick={async () => {
                          setSearchInput(quickQ);
                          setSearching(true);
                          try {
                            const [tr, pl, us] = await Promise.all([
                              scApi.searchTracks(quickQ),
                              scApi.searchPlaylists(quickQ),
                              scApi.searchUsers(quickQ),
                            ]);
                            setSearchTracksRes(tr);
                            setSearchPlaylistsRes(pl);
                            setSearchUsersRes(us);
                          } finally {
                            setSearching(false);
                          }
                        }}
                        className="px-3.5 py-1.5 rounded-full bg-white/[0.05] hover:bg-orange-500 hover:text-white border border-white/10 text-xs font-semibold text-zinc-300 transition"
                      >
                        {quickQ}
                      </button>
                    ))}
                  </div>
                </div>
              ) : searchKind === 'tracks' ? (
                renderTracksCollection(
                  searchTracksRes,
                  'Không tìm thấy bài hát nào khớp từ khóa.'
                )
              ) : searchKind === 'playlists' ? (
                renderPlaylistsCollection(
                  searchPlaylistsRes,
                  'Không tìm thấy Playlist nào khớp từ khóa.'
                )
              ) : searchUsersRes.length === 0 ? (
                <div className="py-12 rounded-2xl bg-white/[0.025] border border-white/[0.07] text-center text-xs text-zinc-400">
                  Không tìm thấy Nghệ sĩ nào khớp từ khóa.
                </div>
              ) : (
                <div
                  className={
                    trackViewMode === 'list'
                      ? 'space-y-2'
                      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5'
                  }
                >
                  {searchUsersRes.map((u) => (
                    <div
                      key={u.id}
                      onClick={() => void openArtist(u.id)}
                      className="p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] hover:-translate-y-0.5 border border-white/[0.06] cursor-pointer flex items-center gap-3.5 transition-all"
                    >
                      <img
                        src={
                          u.avatar_url?.replace('-large.', '-t500x500.') ||
                          highResArt(null)
                        }
                        alt=""
                        className="w-14 h-14 rounded-full object-cover border border-white/15 shadow"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate flex items-center gap-1">
                          {u.username}
                          {u.verified && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-mono">
                              VERIFIED
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5">
                          {formatCompactCount(u.followers_count)} followers •{' '}
                          {u.track_count} tracks
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* FOLLOWING FEED WINDOW (`nav === 'feed'`) */}
          {nav === 'feed' && (
            <div className="animate-view-enter space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h2 className="text-2xl font-extrabold text-white tracking-tight">
                    Following Feed
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {authUser
                      ? `Bài hát mới đăng & Reposts từ các nghệ sĩ @${authUser.username} đang theo dõi`
                      : 'Bảng tin xu hướng · Đăng nhập để xem bài mới & repost từ nghệ sĩ bạn theo dõi'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {[
                    { id: 'all' as const, label: `Tất cả (${feedItems.length})` },
                    {
                      id: 'uploads' as const,
                      label: `Bài mới (${feedItems.filter((x) => !x.is_repost).length})`,
                    },
                    {
                      id: 'reposts' as const,
                      label: `Reposts (${feedItems.filter((x) => x.is_repost).length})`,
                    },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setFeedFilter(f.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition ${
                        feedFilter === f.id
                          ? 'bg-orange-500 text-white shadow'
                          : 'bg-white/[0.05] text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}

                  <button
                    onClick={() => {
                      setLoadingFeed(true);
                      void scApi
                        .getFollowingFeed()
                        .then(setFeedItems)
                        .finally(() => setLoadingFeed(false));
                    }}
                    className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/12 flex items-center justify-center text-zinc-300"
                    title="Làm mới bảng tin"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {loadingFeed ? (
                <div className="py-16 flex flex-col items-center gap-2 text-zinc-400">
                  <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
                  <span className="text-xs">Đang đồng bộ Following Feed từ SoundCloud...</span>
                </div>
              ) : (
                renderTracksCollection(
                  feedItems
                    .filter((item) =>
                      feedFilter === 'all'
                        ? true
                        : feedFilter === 'uploads'
                        ? !item.is_repost
                        : item.is_repost
                    )
                    .map((item) => item.track)
                )
              )}
            </div>
          )}

          {/* LIKES VIEW */}
          {nav === 'likes' && (
            <div className="animate-view-enter space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-baseline gap-3">
                  <h2 className="text-2xl font-extrabold text-white tracking-tight">
                    Liked Tracks
                  </h2>
                  <span className="text-xs font-medium text-zinc-400">
                    {filteredLikedTracks.length} tracks
                  </span>
                </div>
                {likedTracks.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handlePlay(filteredLikedTracks[0] ?? likedTracks[0], filteredLikedTracks.length ? filteredLikedTracks : likedTracks)}
                      className="px-5 py-1.5 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white shadow-md shadow-orange-500/25 transition"
                    >
                      Play
                    </button>
                    <button
                      onClick={() => {
                        const pool = [...(filteredLikedTracks.length ? filteredLikedTracks : likedTracks)];
                        for (let i = pool.length - 1; i > 0; i--) {
                          const j = Math.floor(Math.random() * (i + 1));
                          [pool[i], pool[j]] = [pool[j], pool[i]];
                        }
                        if (pool[0]) handlePlay(pool[0], pool);
                      }}
                      className="px-4 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-bold text-white transition"
                    >
                      Shuffle
                    </button>
                    <button
                      onClick={() => void refreshLikesFirstPage()}
                      className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 flex items-center justify-center text-zinc-300 hover:text-white transition"
                      title="Đồng bộ lại danh sách Đã thích"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingMoreLikes ? 'animate-spin text-orange-400' : ''}`}
                      />
                    </button>
                    <button
                      onClick={() => {
                        void scApi.downloadBatch(likedTracks, 'Liked Tracks');
                        notify(
                          `Đã đưa ${likedTracks.length} bài yêu thích vào hàng đợi tải!`
                        );
                      }}
                      className="px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 transition"
                    >
                      <Download className="w-3.5 h-3.5" /> Tải tất cả
                    </button>
                  </div>
                )}
              </div>

              {/* Filter Liked Tracks Pill */}
              <div className="relative max-w-xs">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={likesFilter}
                  onChange={(e) => setLikesFilter(e.target.value)}
                  placeholder="Filter liked tracks..."
                  className="w-full rounded-full bg-white/[0.04] border border-white/[0.09] pl-9 pr-4 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-orange-500/60"
                />
              </div>

              {renderTracksCollection(filteredLikedTracks)}

              {(likesCursor || loadingMoreLikes) && !likesFilter.trim() && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    disabled={loadingMoreLikes || !likesCursor}
                    onClick={() => void loadMoreLikes()}
                    className="px-5 py-2 rounded-full bg-white/[0.055] hover:bg-white/[0.11] disabled:opacity-60 border border-white/[0.12] text-xs font-bold text-zinc-200 flex items-center gap-2 transition cursor-pointer"
                  >
                    {loadingMoreLikes ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 text-orange-400 animate-spin" />
                        <span>Đang nạp thêm bài Đã thích...</span>
                      </>
                    ) : (
                      <span>Tải thêm bài Đã thích (Infinite Scroll)</span>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SOUNDCLOUD ACCOUNT + LOCAL PLAYLISTS VIEW (`preview-import.png`) */}
          {nav === 'playlists' && (
            <div className="animate-view-enter space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-2xl font-extrabold text-white tracking-tight">
                    Playlists
                  </h2>
                  <button
                    type="button"
                    onClick={() => setInlineImportOpen((v) => !v)}
                    className="btn-shimmer px-4 py-1.5 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white shadow-md shadow-orange-500/25 transition"
                  >
                    + Import Playlist (YouTube, Spotify...)
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {!authUser && (
                    <button
                      onClick={() => setLoginOpen(true)}
                      className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <LogIn className="w-3.5 h-3.5 text-orange-400" />
                      Đăng nhập đồng bộ SoundCloud
                    </button>
                  )}
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!newPlTitle.trim()) return;
                      const clean = newPlTitle.trim();
                      if (authUser && playlistTab !== 'local') {
                        try {
                          await scApi.scPlaylistCreate(clean, true, []);
                          await refreshAccountPlaylists();
                          setPlaylistTab('created');
                          setNewPlTitle('');
                          notify(`Đã tạo Playlist SoundCloud "${clean}"!`);
                        } catch (err) {
                          notify(
                            `Lỗi tạo Playlist: ${err instanceof Error ? err.message : String(err)}`
                          );
                        }
                      } else {
                        const created = await scApi.createLocalPlaylist(clean, '');
                        setLocalPlaylists((prev) => [created, ...prev]);
                        setSelectedLocalPlId(created.id);
                        setPlaylistTab('local');
                        setNewPlTitle('');
                        notify(`Đã tạo Playlist cục bộ "${clean}"!`);
                      }
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={newPlTitle}
                      onChange={(e) => setNewPlTitle(e.target.value)}
                      placeholder={
                        authUser && playlistTab !== 'local'
                          ? 'Tạo Playlist SoundCloud mới...'
                          : 'Tạo Playlist cục bộ mới...'
                      }
                      className="rounded-full bg-white/[0.045] border border-white/10 px-4 py-1.5 text-xs text-white focus:outline-none focus:border-orange-500"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1 transition"
                    >
                      <Plus className="w-3.5 h-3.5" /> Tạo
                    </button>
                  </form>
                </div>
              </div>

              {/* Inline Multi-Platform Playlist Importer Card (`preview-import.png`) */}
              {inlineImportOpen && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!inlineImportUrl.trim()) return;
                    setInlineImporting(true);
                    try {
                      const res = await scApi.importExternalPlaylist(
                        inlineImportUrl.trim(),
                        inlineImportTitle.trim() || undefined
                      );
                      const refreshed = await scApi.getLocalPlaylists();
                      setLocalPlaylists(refreshed);
                      setSelectedLocalPlId(res.playlist.id);
                      setPlaylistTab('local');
                      setInlineImportUrl('');
                      setInlineImportTitle('');
                      setInlineImportOpen(false);
                      notify(
                        `Đã nhập "${res.playlist.title}" từ ${res.source_platform} (${res.matched_count}/${res.total_seeds} bài)!`
                      );
                    } catch (err) {
                      notify(`Lỗi nhập: ${err instanceof Error ? err.message : String(err)}`);
                    } finally {
                      setInlineImporting(false);
                    }
                  }}
                  className="animate-view-enter rounded-[24px] bg-white/[0.03] border border-white/[0.11] p-5 space-y-3 shadow-xl"
                >
                  <div>
                    <h3 className="text-sm font-extrabold text-white">
                      Import Public Playlist from 8 Platforms or CSV
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Paste a public URL from YouTube, YouTube Music, Spotify, Apple Music, Deezer, Tidal — or paste "Artist - Title" lines.
                    </p>
                  </div>
                  <input
                    type="text"
                    value={inlineImportTitle}
                    onChange={(e) => setInlineImportTitle(e.target.value)}
                    placeholder="Playlist name (optional): Late Night Electronic & Chill Mix"
                    className="w-full rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2 text-xs text-white focus:outline-none focus:border-orange-500"
                  />
                  <textarea
                    rows={2}
                    value={inlineImportUrl}
                    onChange={(e) => setInlineImportUrl(e.target.value)}
                    placeholder="https://music.youtube.com/playlist?list=... hoặc dán danh sách 'Nghệ sĩ - Tên bài'"
                    className="w-full rounded-xl bg-black/40 border border-orange-500/40 px-3.5 py-2 text-xs font-mono text-white focus:outline-none focus:border-orange-500 resize-none"
                  />
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      type="submit"
                      disabled={inlineImporting || !inlineImportUrl.trim()}
                      className="px-5 py-2 rounded-full bg-orange-500 hover:bg-orange-400 disabled:opacity-45 text-xs font-extrabold text-white flex items-center gap-2 shadow"
                    >
                      {inlineImporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Import to SoundCloud RS
                    </button>
                    <span className="text-[11px] font-medium text-emerald-400">
                      SSRF-guarded HTTPS allowlist · Zero SoundCloud tokens sent
                    </span>
                  </div>
                </form>
              )}

              {/* 3 Sub-Tabs: Liked/Saved SC Playlists, Created SC Playlists, Local Playlists */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => setPlaylistTab('liked')}
                  className={`px-4 py-2 rounded-full text-xs font-bold border transition ${
                    playlistTab === 'liked'
                      ? 'bg-orange-500 text-white border-orange-400 shadow-md shadow-orange-500/20'
                      : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  Đã lưu trên SoundCloud ({accountPlaylists.liked_playlists.length})
                </button>
                <button
                  onClick={() => setPlaylistTab('created')}
                  className={`px-4 py-2 rounded-full text-xs font-bold border transition ${
                    playlistTab === 'created'
                      ? 'bg-orange-500 text-white border-orange-400 shadow-md shadow-orange-500/20'
                      : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  Của tôi trên SoundCloud ({accountPlaylists.created_playlists.length})
                </button>
                <button
                  onClick={() => setPlaylistTab('local')}
                  className={`px-4 py-2 rounded-full text-xs font-bold border transition ${
                    playlistTab === 'local'
                      ? 'bg-orange-500 text-white border-orange-400 shadow-md shadow-orange-500/20'
                      : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
                  }`}
                >
                  Playlists Cục bộ trên máy ({localPlaylists.length})
                </button>
              </div>

              {playlistTab === 'liked' || playlistTab === 'created' ? (
                loadingAccountPlaylists &&
                accountPlaylists.liked_playlists.length === 0 &&
                accountPlaylists.created_playlists.length === 0 ? (
                  <div className="py-16 flex flex-col items-center gap-2 text-zinc-400">
                    <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
                    <span className="text-xs">
                      Đang đồng bộ danh sách Playlists từ tài khoản SoundCloud...
                    </span>
                  </div>
                ) : (
                  (() => {
                    const activeList =
                      playlistTab === 'liked'
                        ? accountPlaylists.liked_playlists
                        : accountPlaylists.created_playlists;
                    return renderPlaylistsCollection(
                      activeList,
                      authUser
                        ? 'Không có playlist nào trong mục này.'
                        : 'Bấm Đăng nhập SoundCloud để tự động tải toàn bộ Playlists đã lưu của bạn.'
                    );
                  })()
                )
              ) : (
                /* Local Playlists Section */
                <>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1">
                    {localPlaylists.map((pl) => (
                      <button
                        key={pl.id}
                        onClick={() => setSelectedLocalPlId(pl.id)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
                          selectedLocalPlaylist?.id === pl.id
                            ? 'bg-orange-500/20 border-orange-500 text-orange-200'
                            : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.06]'
                        }`}
                      >
                        {pl.title} ({pl.tracks.length})
                      </button>
                    ))}
                  </div>

                  {selectedLocalPlaylist ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between p-4 rounded-2xl bg-white/[0.03] border border-white/10">
                        <div>
                          <h3 className="text-base font-bold text-white">
                            {selectedLocalPlaylist.title}
                          </h3>
                          <p className="text-xs text-zinc-400">
                            {selectedLocalPlaylist.tracks.length} bài hát
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {selectedLocalPlaylist.tracks.length > 0 && (
                            <>
                              <button
                                onClick={() =>
                                  handlePlay(
                                    selectedLocalPlaylist.tracks[0],
                                    selectedLocalPlaylist.tracks
                                  )
                                }
                                className="px-3.5 py-1.5 rounded-xl bg-orange-500 text-xs font-bold text-white flex items-center gap-1"
                              >
                                <Play className="w-3.5 h-3.5 fill-current" /> Phát
                              </button>
                              <button
                                onClick={() => {
                                  void scApi.downloadBatch(
                                    selectedLocalPlaylist.tracks,
                                    selectedLocalPlaylist.title
                                  );
                                  notify(
                                    `Đang tải playlist "${selectedLocalPlaylist.title}" về máy`
                                  );
                                }}
                                className="px-3.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1"
                              >
                                <Download className="w-3.5 h-3.5" /> Tải cả Playlist
                              </button>
                            </>
                          )}
                          <button
                            onClick={async () => {
                              await scApi.deleteLocalPlaylist(
                                selectedLocalPlaylist.id
                              );
                              setLocalPlaylists((prev) =>
                                prev.filter(
                                  (p) => p.id !== selectedLocalPlaylist.id
                                )
                              );
                            }}
                            className="p-1.5 rounded-xl text-zinc-400 hover:text-red-400 hover:bg-white/10"
                            title="Xóa playlist"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {renderTracksCollection(
                        selectedLocalPlaylist.tracks,
                        'Playlist cục bộ này chưa có bài hát. Bấm nút + ở bất kỳ bài nhạc nào để thêm vào đây.',
                        async (tr) => {
                          const updated = await scApi.removeTrackFromPlaylist(
                            selectedLocalPlaylist.id,
                            tr.id
                          );
                          if (updated) {
                            setLocalPlaylists((prev) =>
                              prev.map((p) => (p.id === updated.id ? updated : p))
                            );
                            notify(`Đã gỡ "${tr.title}" khỏi "${selectedLocalPlaylist.title}"`);
                          }
                        }
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">
                      Chưa có playlist cục bộ nào. Tạo ở ô phía trên hoặc bấm nút + ở mỗi bài nhạc.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {/* OFFLINE DOWNLOADS VIEW */}
          {nav === 'downloads' && (
            <div className="animate-view-enter space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h2 className="text-lg font-extrabold text-white">
                    Nhạc đã tải về máy ({downloads.length})
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Tự nhúng ảnh bìa 500×500 & ID3/MP4 tags • Phát trực tiếp 0ms không cần Internet
                  </p>
                </div>
                <button
                  onClick={() => void scApi.openDownloadsFolder()}
                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-orange-400" />
                  Mở thư mục lưu nhạc
                </button>
              </div>

              {sync &&
                sync.active_jobs.some((j) => j.status !== 'completed') && (
                  <div className="space-y-2.5 p-4 rounded-2xl bg-orange-500/10 border border-orange-500/30">
                    <div className="text-xs font-bold text-orange-300">
                      Tiến trình đang tải về máy
                    </div>
                    {sync.active_jobs
                      .filter((j) => j.status !== 'completed')
                      .map((job) => (
                        <div key={job.track_id} className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="truncate text-white">
                              {job.artist} — {job.title}
                            </span>
                            <span className="font-mono text-orange-300">
                              {typeof job.status === 'object' &&
                              'failed' in job.status
                                ? `Lỗi: ${job.status.failed}`
                                : `${job.progress_percent}%`}
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-zinc-900 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-orange-500 to-amber-400 transition-all duration-300"
                              style={{ width: `${job.progress_percent}%` }}
                            />
                          </div>
                        </div>
                      ))}
                  </div>
                )}

              {downloads.length === 0 ? (
                <div className="py-12 px-4 rounded-2xl bg-white/[0.025] border border-white/[0.07] text-center text-xs text-zinc-400">
                  Chưa có bài nhạc nào tải về máy. Bấm biểu tượng Tải xuống (↓) trên bất kỳ bài hát hoặc Playlist nào để lưu file M4A/MP3 độc lập kèm ảnh bìa 500×500!
                </div>
              ) : trackViewMode === 'list' ? (
                <div className="space-y-2">
                  {downloads.map((dl) => (
                    <div
                      key={dl.track.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setPlaylistAddMenuTrack(dl.track);
                      }}
                      className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] transition"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <img
                          src={highResArt(dl.track)}
                          alt=""
                          className="w-11 h-11 rounded-xl object-cover border border-white/10"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">
                            {dl.track.title}
                          </div>
                          <div className="text-xs text-zinc-400 truncate">
                            {dl.track.user.username} •{' '}
                            <span className="text-emerald-400 font-mono">
                              {dl.format} (
                              {(dl.file_size_bytes / (1024 * 1024)).toFixed(1)} MB)
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() =>
                            handlePlay(
                              dl.track,
                              downloads.map((d) => d.track)
                            )
                          }
                          className="px-3.5 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-xs font-bold text-white flex items-center gap-1 transition"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" /> Phát Offline
                        </button>
                        <button
                          onClick={() => void scApi.revealFile(dl.track.id)}
                          className="p-1.5 rounded-xl bg-white/[0.07] hover:bg-white/15 text-zinc-300 transition"
                          title="Hiện trong File Explorer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={async () => {
                            await scApi.removeDownload(dl.track.id, true);
                            setDownloads((prev) =>
                              prev.filter((x) => x.track.id !== dl.track.id)
                            );
                            notify(`Đã xóa file "${dl.track.title}" khỏi ổ cứng`);
                          }}
                          className="p-1.5 rounded-xl bg-white/[0.07] hover:bg-red-500/20 text-zinc-400 hover:text-red-400 transition"
                          title="Xóa file khỏi ổ cứng"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                renderTracksCollection(
                  downloads.map((d) => d.track),
                  'Chưa có bài nhạc nào tải về máy.',
                  async (tr) => {
                    await scApi.removeDownload(tr.id, true);
                    setDownloads((prev) => prev.filter((x) => x.track.id !== tr.id));
                    notify(`Đã xóa file "${tr.title}" khỏi ổ cứng`);
                  }
                )
              )}
            </div>
          )}

          {/* LISTENING HISTORY (Cross-Device Sync + Remove Item) */}
          {nav === 'history' && (
            <div className="animate-view-enter space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-lg font-extrabold text-white">
                    Lịch sử nghe gần đây ({historyTracks.length})
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {authUser
                      ? `Tự động đồng bộ lịch sử phát nhạc đa thiết bị từ @${authUser.username} · Bấm biểu tượng thùng rác để ẩn bài khỏi lịch sử`
                      : 'Lưu tự động trên máy · Đăng nhập để đồng bộ lịch sử phát nhạc từ SoundCloud Web'}
                  </p>
                </div>
                {authUser && (
                  <button
                    type="button"
                    disabled={syncingHistory}
                    onClick={async () => {
                      setSyncingHistory(true);
                      try {
                        const merged = await scApi.syncRemoteHistory();
                        setHistoryTracks(merged);
                        notify(`Đã đồng bộ ${merged.length} bài trong lịch sử nghe!`);
                      } finally {
                        setSyncingHistory(false);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-bold text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${syncingHistory ? 'animate-spin text-orange-400' : ''}`}
                    />
                    Đồng bộ lịch sử Web
                  </button>
                )}
              </div>
              {renderTracksCollection(
                historyTracks,
                'Chưa có lịch sử nghe nhạc. Hãy bấm phát một bài hát bất kỳ!',
                async (tr) => {
                  const remaining = await scApi.removeHistoryTrack(tr.id);
                  setHistoryTracks(remaining);
                  notify(`Đã gỡ "${tr.title}" khỏi Lịch sử nghe gần đây`);
                }
              )}
            </div>
          )}

          {/* 5-TAB ARTIST PROFILE WINDOW (`preview-profile.png`) */}
          {nav === 'artist' && artistView && (
            <div className="animate-view-enter space-y-5">
              {/* Top Artist Navigation Bar */}
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setNav('home')}
                  className="inline-flex items-center gap-2 text-xs font-bold text-zinc-300 hover:text-white transition"
                >
                  <span className="w-7 h-7 rounded-full bg-white/[0.06] flex items-center justify-center">
                    <ChevronLeft className="w-4 h-4" />
                  </span>
                  Artist Profile
                </button>

                <div className="flex items-center gap-1.5">
                  {artistView.user.permalink_url && (
                    <button
                      onClick={() => {
                        void navigator.clipboard.writeText(artistView.user.permalink_url);
                        notify('Đã sao chép link trang Nghệ sĩ!');
                      }}
                      className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/12 flex items-center justify-center text-zinc-300 hover:text-white"
                      title="Sao chép link trang Nghệ sĩ"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => void openArtist(artistView.user.id)}
                    className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/12 flex items-center justify-center text-zinc-300 hover:text-white"
                    title="Làm mới trang Nghệ sĩ"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Hero Profile Banner (`preview-profile.png`) */}
              <div className="p-6 rounded-[26px] bg-gradient-to-r from-white/[0.06] via-white/[0.035] to-white/[0.02] border border-white/[0.11] flex flex-wrap items-center justify-between gap-6 shadow-xl">
                <div className="flex items-center gap-5">
                  <img
                    src={
                      artistView.user.avatar_url?.replace('-large.', '-t500x500.') ||
                      highResArt(artistView.tracks[0])
                    }
                    alt=""
                    className="w-26 h-26 rounded-full object-cover border-2 border-white/20 shadow-2xl shrink-0"
                  />
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-400">
                      <span>CREATOR</span>
                      {artistView.user.verified && (
                        <span className="px-2 py-0.5 rounded-full bg-sky-500/25 border border-sky-400/40 text-sky-300">
                          VERIFIED
                        </span>
                      )}
                      {artistView.user.country_code && (
                        <span>{artistView.user.country_code}</span>
                      )}
                    </div>

                    <h2 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
                      {artistView.user.username}
                    </h2>

                    <div className="text-xs text-zinc-400">
                      @{artistView.user.permalink || artistView.user.username.toLowerCase()}
                    </div>

                    <div className="text-xs font-medium text-zinc-300 pt-0.5">
                      {formatCompactCount(artistView.user.followers_count)} followers ·{' '}
                      {formatCompactCount(artistView.user.followings_count)} following ·{' '}
                      {artistView.user.track_count} tracks
                      {artistView.user.likes_count
                        ? ` · ${formatCompactCount(artistView.user.likes_count)} likes`
                        : ''}
                    </div>

                    {/* Action Pills: Play Popular, Shuffle, Follow, Download All */}
                    <div className="flex items-center gap-2 pt-2 flex-wrap">
                      <button
                        onClick={() => {
                          const list = artistView.popular.length
                            ? artistView.popular
                            : artistView.tracks;
                          if (list[0]) handlePlay(list[0], list);
                        }}
                        className="px-5 py-1.5 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white shadow-md transition"
                      >
                        Play Popular
                      </button>

                      <button
                        onClick={() => {
                          const pool = [
                            ...(artistView.tracks.length
                              ? artistView.tracks
                              : artistView.popular),
                          ];
                          for (let i = pool.length - 1; i > 0; i--) {
                            const j = Math.floor(Math.random() * (i + 1));
                            [pool[i], pool[j]] = [pool[j], pool[i]];
                          }
                          if (pool[0]) handlePlay(pool[0], pool);
                        }}
                        className="px-4 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/14 border border-white/12 text-xs font-bold text-white transition"
                      >
                        Shuffle
                      </button>

                      <button
                        onClick={async () => {
                          const nowFol = await scApi.toggleFollowArtist(artistView.user.id);
                          setArtistView((prev) =>
                            prev ? { ...prev, is_following: nowFol } : prev
                          );
                          notify(
                            nowFol
                              ? `Đã theo dõi ${artistView.user.username}!`
                              : `Đã bỏ theo dõi ${artistView.user.username}`
                          );
                        }}
                        className={`px-4 py-1.5 rounded-full text-xs font-bold border transition ${
                          artistView.is_following
                            ? 'bg-orange-500/20 border-orange-400/50 text-orange-200'
                            : 'bg-white/[0.08] hover:bg-white/14 border-white/12 text-white'
                        }`}
                      >
                        {artistView.is_following ? 'Following ✓' : 'Follow'}
                      </button>

                      {artistView.tracks.length > 0 && (
                        <button
                          onClick={() => {
                            void scApi.downloadBatch(
                              artistView.tracks,
                              artistView.user.username
                            );
                            notify(
                              `Đang tải ${artistView.tracks.length} bài của ${artistView.user.username}`
                            );
                          }}
                          className="px-3.5 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/12 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5" /> Tải tất cả
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 5 Artist Sub-Tabs (`Popular`, `Tracks`, `Reposts`, `Playlists & Albums`, `Likes`) */}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  {[
                    {
                      id: 'popular' as const,
                      label: `Popular (${artistView.popular.length})`,
                    },
                    {
                      id: 'tracks' as const,
                      label: `Tracks (${artistView.tracks.length})`,
                    },
                    {
                      id: 'reposts' as const,
                      label: `Reposts${artistReposts.length ? ` (${artistReposts.length})` : ''}`,
                    },
                    {
                      id: 'playlists' as const,
                      label: `Playlists & Albums (${artistView.playlists.length})`,
                    },
                    {
                      id: 'likes' as const,
                      label: `Likes${artistLikes.length ? ` (${artistLikes.length})` : ''}`,
                    },
                  ].map((t) => (
                    <button
                      key={t.id}
                      onClick={() => void selectArtistSubTab(t.id)}
                      className={`px-4 py-1.5 rounded-full text-xs font-bold border transition ${
                        artistTab === t.id
                          ? 'bg-orange-500 text-white border-orange-400 shadow'
                          : 'bg-white/[0.045] hover:bg-white/[0.09] border-white/10 text-zinc-300'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {loadingArtistSub ? (
                <div className="py-12 flex flex-col items-center gap-2 text-zinc-400">
                  <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
                  <span className="text-xs">Đang tải danh sách từ SoundCloud...</span>
                </div>
              ) : artistTab === 'playlists' ? (
                renderPlaylistsCollection(
                  artistView.playlists,
                  'Nghệ sĩ này chưa có Playlist hoặc Album công khai.'
                )
              ) : (
                renderTracksCollection(
                  artistTab === 'popular'
                    ? artistView.popular
                    : artistTab === 'tracks'
                    ? artistView.tracks
                    : artistTab === 'reposts'
                    ? artistReposts
                    : artistLikes
                )
              )}
            </div>
          )}

          {/* REMOTE SOUNDCLOUD PLAYLIST VIEW */}
          {nav === 'sc_playlist' && (
            <div className="animate-view-enter space-y-5">
              <button
                onClick={() => setNav('playlists')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-orange-400 transition"
              >
                <ChevronLeft className="w-4 h-4" />
                Quay lại thư viện Playlists
              </button>

              {loadingRemotePlaylist ? (
                <div className="py-16 flex flex-col items-center gap-2.5 text-zinc-400">
                  <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
                  <span className="text-xs">
                    Đang tải danh sách bài hát trong Playlist từ SoundCloud...
                  </span>
                </div>
              ) : remotePlaylistView ? (
                <>
                  <div className="p-6 rounded-3xl bg-white/[0.03] border border-white/10 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <CoverImage
                        candidates={playlistArtCandidates(remotePlaylistView)}
                        className="w-20 h-20 rounded-2xl object-cover border border-white/10 shadow-lg"
                      />
                      <div>
                        <h2 className="text-xl font-extrabold text-white">
                          {remotePlaylistView.title}
                        </h2>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          {remotePlaylistView.user.username} •{' '}
                          {remotePlaylistView.tracks.length} tracks
                        </p>
                      </div>
                    </div>
                <div className="flex items-center gap-2">
                  {remotePlaylistView.tracks.length > 0 && (
                    <>
                      <button
                        onClick={() =>
                          handlePlay(
                            remotePlaylistView.tracks[0],
                            remotePlaylistView.tracks
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-orange-500 text-xs font-bold text-white flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" /> Phát Playlist
                      </button>
                      <button
                        onClick={() => {
                          void scApi.downloadBatch(
                            remotePlaylistView.tracks,
                            remotePlaylistView.title
                          );
                          notify(
                            `Đang tải trọn bộ playlist "${remotePlaylistView.title}"`
                          );
                        }}
                        className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" /> Tải trọn bộ
                      </button>
                    </>
                  )}
                </div>
              </div>

                  {renderTracksCollection(
                    remotePlaylistView.tracks,
                    'Playlist này hiện chưa có bài hát nào.',
                    authUser && remotePlaylistView.user.id === authUser.id
                      ? async (tr) => {
                          try {
                            const updated = await scApi.scPlaylistRemoveTrack(
                              remotePlaylistView.id,
                              tr.id
                            );
                            setRemotePlaylistView(updated);
                            void refreshAccountPlaylists();
                            notify(
                              `Đã gỡ "${tr.title}" khỏi Playlist "${remotePlaylistView.title}"`
                            );
                          } catch (err) {
                            notify(
                              `Lỗi gỡ bài: ${err instanceof Error ? err.message : String(err)}`
                            );
                          }
                        }
                      : undefined
                  )}
                </>
              ) : null}
            </div>
          )}

          {/* 6-TAB SETTINGS STUDIO (`Audio & EQ`, `Appearance`, `Performance`, `Storage`, `Account`, `About`) */}
          {nav === 'settings' && settings && (
            <SettingsStudioView
              settings={settings}
              authUser={authUser}
              activeTheme={activeTheme}
              eqGains={sync?.playback.eq_gains_db ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}
              eqEnabled={sync?.playback.eq_enabled ?? true}
              eqAutoHeadroom={sync?.playback.eq_auto_headroom ?? true}
              speed={sync?.playback.speed ?? 1.0}
              initialSubTab={settingsInitialTab}
              onUpdateSettings={async (next) => {
                setSettings(next);
                const saved = await scApi.updateSettings(next);
                setSettings(saved);
              }}
              onApplyTheme={async (th) => {
                await applyThemePreset(th);
                const found = NINE_THEME_CARDS.find((c) => c.id === th);
                if (found) notify(`Đã áp dụng chủ đề: ${found.label}`);
              }}
              onOpenLogin={() => setLoginOpen(true)}
              onOpenWhatsNew={() => setWhatsNewOpen(true)}
              onOpenWrapped={() => setWrappedOpen(true)}
              onOpenShortcuts={() => setShortcutsModalOpen(true)}
              onNotify={notify}
            />
          )}
        </main>

        {/* Floating Slide-Over Queue & Timed Comments Drawer */}
        {showRightDrawer && (
          <aside
            data-force-dark="true"
            className="sc-liquid-chrome animate-view-enter fixed top-16 bottom-25 right-4 z-30 w-82 rounded-[26px] border border-white/[0.15] bg-[#0f131d]/94 backdrop-blur-3xl shadow-[0_24px_70px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden"
          >
            <div className="flex items-center border-b border-white/[0.08] px-2">
              <button
                onClick={() => setRightTab('queue')}
                className={`flex-1 py-3 text-xs font-bold border-b-2 transition ${
                  rightTab === 'queue'
                    ? 'border-orange-500 text-white'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Up Next ({sync?.playback.queue.length ?? 0})
              </button>
              <button
                onClick={() => setRightTab('comments')}
                className={`flex-1 py-3 text-xs font-bold border-b-2 transition ${
                  rightTab === 'comments'
                    ? 'border-orange-500 text-white'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Comments ({comments.length})
              </button>
              <button
                onClick={() => setShowRightDrawer(false)}
                className="p-1.5 rounded-full text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {rightTab === 'queue' ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
                {sync?.playback.queue.length ? (
                  sync.playback.queue.map((qTrack, idx) => {
                    const active = idx === sync.playback.queue_index;
                    return (
                      <div
                        key={`${qTrack.id}-${idx}`}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setPlaylistAddMenuTrack(qTrack);
                        }}
                        className={`flex items-center justify-between gap-2.5 p-2 rounded-xl text-xs transition ${
                          active
                            ? 'bg-orange-500/15 border border-orange-500/35'
                            : 'hover:bg-white/[0.05]'
                        }`}
                      >
                        <div
                          onClick={() => void scApi.playQueueIndex(idx)}
                          className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1"
                        >
                          <img
                            src={highResArt(qTrack)}
                            alt=""
                            className="w-9 h-9 rounded-lg object-cover shrink-0"
                          />
                          <div className="min-w-0">
                            <div
                              className={`font-semibold truncate ${
                                active ? 'text-orange-400' : 'text-zinc-200'
                              }`}
                            >
                              {qTrack.title}
                            </div>
                            <div className="text-[11px] text-zinc-500 truncate">
                              {qTrack.user.username}
                            </div>
                          </div>
                        </div>
                        {active ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[9px] font-mono font-bold">
                            PLAYING
                          </span>
                        ) : (
                          <button
                            onClick={() => void scApi.removeFromQueue(idx)}
                            className="p-1 text-zinc-500 hover:text-red-400 transition"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-zinc-500 text-center py-10">
                    Chưa có bài trong hàng đợi.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {comments.length > 0 ? (
                    comments.map((c) => {
                      const ts = c.timestamp ?? 0;
                      const isNearNow =
                        isCurrentActuallyLoaded &&
                        Math.abs((sync?.playback.position_ms ?? 0) - ts) < 4000;
                      return (
                        <div
                          key={c.id}
                          onClick={() => {
                            if (c.timestamp != null && isCurrentActuallyLoaded) {
                              void scApi.seekMs(c.timestamp);
                            }
                          }}
                          className={`flex items-start gap-2.5 p-2.5 rounded-2xl cursor-pointer border transition-all duration-300 ${
                            isNearNow
                              ? 'bg-orange-500/18 border-orange-500/45 shadow-md'
                              : 'bg-white/[0.025] border-white/[0.04] hover:bg-white/[0.06]'
                          }`}
                        >
                          <img
                            src={c.user.avatar_url || highResArt(null)}
                            alt=""
                            className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5 border border-white/10"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[11px] font-semibold text-zinc-300 truncate">
                                {c.user.username}
                              </span>
                              {c.timestamp != null && (
                                <span className="text-[10px] font-mono text-orange-400 shrink-0">
                                  {formatDurationMs(c.timestamp)}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-200 break-words mt-0.5 leading-snug">
                              {c.body}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-xs text-zinc-500 text-center py-10">
                      Chưa có bình luận gắn mốc thời gian cho bài này.
                    </p>
                  )}
                </div>

                {currentTrack && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!commentInput.trim()) return;
                      if (!authUser) {
                        setLoginOpen(true);
                        notify('Đăng nhập tài khoản để gửi bình luận trực tiếp!');
                        return;
                      }
                      try {
                        const created = await scApi.postComment(
                          currentTrack.id,
                          commentInput.trim(),
                          sync?.playback.position_ms ?? 0
                        );
                        setComments((prev) => [...prev, created]);
                        setCommentInput('');
                      } catch (err) {
                        notify(
                          err instanceof Error ? err.message : String(err)
                        );
                      }
                    }}
                    className="p-2.5 border-t border-white/[0.06] flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      placeholder={`Bình luận tại ${formatDurationMs(
                        sync?.playback.position_ms ?? 0
                      )}...`}
                      className="flex-1 rounded-xl bg-zinc-900/90 border border-white/10 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-orange-500"
                    />
                    <button
                      type="submit"
                      className="p-2 rounded-xl bg-orange-500 hover:bg-orange-400 text-white transition active:scale-90"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </div>
            )}
          </aside>
        )}

        {/* FLOATING BOTTOM-CENTER LIQUID GLASS CAPSULE PLAYER BAR */}
        <footer
          style={{ left: sidebarExpanded ? '234px' : '78px' }}
          className="sc-liquid-chrome sc-spring-rail fixed bottom-3.5 right-4 max-w-[940px] mx-auto z-30 rounded-[28px] bg-white/[0.085] backdrop-blur-3xl border border-white/[0.22] shadow-[0_22px_65px_rgba(0,0,0,0.82),inset_0_1px_1px_rgba(255,255,255,0.28)] px-4 py-2.5 flex items-center justify-between gap-3.5"
        >
          {/* Left Transport Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => void scApi.toggleShuffle()}
              className={`p-1.5 rounded-full transition ${
                sync?.playback.shuffle
                  ? 'text-orange-400 bg-orange-500/15'
                  : 'text-zinc-400 hover:text-white'
              }`}
              title="Trộn bài"
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => void scApi.prevTrack()}
              className="p-1.5 text-zinc-200 hover:text-white active:scale-90 transition"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>
            <button
              onClick={() => {
                if (isCurrentActuallyLoaded) {
                  void scApi.togglePlay();
                } else if (currentTrack) {
                  handlePlay(currentTrack, discoverTracks);
                }
              }}
              className="w-10 h-10 rounded-full bg-white/[0.16] hover:bg-white/[0.26] border border-white/25 active:scale-95 text-white flex items-center justify-center shadow-lg transition"
            >
              {sync?.playback.is_buffering ? (
                <Loader2 className="w-4 h-4 animate-spin text-orange-300" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              onClick={() => void scApi.nextTrack()}
              className="p-1.5 text-zinc-200 hover:text-white active:scale-90 transition"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>
            <button
              onClick={cycleRepeat}
              className={`p-1.5 rounded-full transition ${
                sync?.playback.repeat_mode && sync.playback.repeat_mode !== 'off'
                  ? 'text-orange-400 bg-orange-500/15'
                  : 'text-zinc-400 hover:text-white'
              }`}
              title="Chế độ lặp"
            >
              {sync?.playback.repeat_mode === 'one' ? (
                <Repeat1 className="w-3.5 h-3.5" />
              ) : (
                <Repeat className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Center Cover Art + Title + Quality Badge + Scrubber Line */}
          <div className="flex-1 min-w-0 flex items-center gap-3">
            <div
              onClick={() => {
                if (currentTrack) {
                  setCinemaInitialMode('player');
                  setCinemaOpen(true);
                }
              }}
              title="Bấm mở Cinema Stage & Karaoke"
              className="group relative w-11 h-11 rounded-xl overflow-hidden border border-white/20 shrink-0 cursor-pointer shadow-md"
            >
              <img
                src={highResArt(currentTrack)}
                alt=""
                className="w-full h-full object-cover group-hover:scale-108 transition-transform duration-300"
              />
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                <Maximize2 className="w-3.5 h-3.5 text-white" />
              </div>
            </div>

            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (currentTrack) setPlaylistAddMenuTrack(currentTrack);
                    }}
                    className="text-xs font-extrabold text-white truncate"
                  >
                    {currentTrack ? currentTrack.title : 'Chưa chọn bài nhạc'}
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded border text-[9px] font-mono font-bold shrink-0 ${
                      isPreviewStream
                        ? 'bg-amber-500/20 border-amber-400/45 text-amber-300'
                        : 'bg-emerald-500/20 border-emerald-500/35 text-emerald-300'
                    }`}
                  >
                    {activeQualityLabel}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-300">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-[10px] text-orange-300 shrink-0">
                    {formatDurationMs(
                      isCurrentActuallyLoaded ? sync?.playback.position_ms ?? 0 : 0
                    )}
                  </span>
                  {currentTrack && (
                    <button
                      onClick={() => void openArtist(currentTrack.user.id)}
                      className="text-zinc-300 hover:text-white truncate transition-colors"
                    >
                      {currentTrack.user.username}
                    </button>
                  )}
                </div>
                <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                  {formatDurationMs(
                    isCurrentActuallyLoaded
                      ? sync?.playback.duration_ms ?? 0
                      : currentTrack?.duration ?? 0
                  )}
                </span>
              </div>

              {/* Smooth Liquid Glass Progress Scrubber (Left-click Seek · Right-drag A–B Loop · Gold Bookmark Ticks) */}
              <div
                title="Chuột trái để tua · Kéo chuột phải để chọn đoạn lặp A–B (bấm chuột phải lần nữa để hủy lặp)"
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  if (e.button !== 2 || activeDurationMs <= 0) return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  abDragStartRatioRef.current = ratio;
                  setAbDragRange({ startRatio: ratio, endRatio: ratio });
                }}
                onPointerMove={(e) => {
                  if (abDragStartRatioRef.current == null || activeDurationMs <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setAbDragRange({
                    startRatio: abDragStartRatioRef.current,
                    endRatio: ratio,
                  });
                }}
                onPointerUp={(e) => {
                  if (e.button !== 2 || abDragStartRatioRef.current == null) return;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  const startRatio = abDragStartRatioRef.current;
                  abDragStartRatioRef.current = null;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const endRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setAbDragRange(null);

                  if (activeDurationMs <= 0) return;
                  const aMs = Math.round(Math.min(startRatio, endRatio) * activeDurationMs);
                  const bMs = Math.round(Math.max(startRatio, endRatio) * activeDurationMs);
                  if (bMs - aMs >= 800) {
                    void scApi.setAbLoop(aMs, bMs);
                    if (isCurrentActuallyLoaded) {
                      void scApi.seekMs(aMs);
                    }
                    notify(
                      `Đã bật lặp A–B: ${formatDurationMs(aMs)} → ${formatDurationMs(bMs)}`
                    );
                  } else if (
                    sync?.playback.ab_loop_a_ms != null ||
                    sync?.playback.ab_loop_b_ms != null
                  ) {
                    void scApi.setAbLoop(null, null);
                    notify('Đã tắt đoạn lặp A–B');
                  }
                }}
                onPointerCancel={() => {
                  abDragStartRatioRef.current = null;
                  setAbDragRange(null);
                }}
                onClick={(e) => {
                  if (e.button !== 0 || activeDurationMs <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  if (isCurrentActuallyLoaded) {
                    void scApi.seekMs(ratio * activeDurationMs);
                  } else if (currentTrack) {
                    handlePlay(currentTrack, discoverTracks);
                  }
                }}
                className="group relative h-2 rounded-full bg-white/15 cursor-pointer overflow-hidden"
              >
                {/* Active or Live-Dragged A–B Loop Range Highlight */}
                {activeDurationMs > 0 &&
                  (() => {
                    const previewStart = abDragRange
                      ? Math.min(abDragRange.startRatio, abDragRange.endRatio) * 100
                      : sync?.playback.ab_loop_a_ms != null &&
                        sync?.playback.ab_loop_b_ms != null
                      ? (sync.playback.ab_loop_a_ms / activeDurationMs) * 100
                      : null;
                    const previewEnd = abDragRange
                      ? Math.max(abDragRange.startRatio, abDragRange.endRatio) * 100
                      : sync?.playback.ab_loop_a_ms != null &&
                        sync?.playback.ab_loop_b_ms != null
                      ? (sync.playback.ab_loop_b_ms / activeDurationMs) * 100
                      : null;
                    if (previewStart == null || previewEnd == null) return null;
                    return (
                      <div
                        className="pointer-events-none absolute inset-y-0 bg-amber-400/45 border-x border-amber-200 z-10"
                        style={{
                          left: `${Math.max(0, Math.min(100, previewStart))}%`,
                          width: `${Math.max(0.8, Math.min(100 - previewStart, previewEnd - previewStart))}%`,
                        }}
                      />
                    );
                  })()}

                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#d4a482] via-orange-400 to-amber-300 transition-[width] duration-150"
                  style={{
                    width: `${Math.min(100, (isCurrentActuallyLoaded ? playbackProgress : 0) * 100)}%`,
                  }}
                />

                {/* Saved Bookmark Tick Marks */}
                {activeDurationMs > 0 &&
                  activeTrackBookmarks.map((bm) => {
                    const pct = Math.max(0, Math.min(99.5, (bm.time_ms / activeDurationMs) * 100));
                    return (
                      <span
                        key={bm.id}
                        className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-amber-200/90 shadow-[0_0_4px_#fde68a] z-10"
                        style={{ left: `${pct}%` }}
                      />
                    );
                  })}
              </div>
            </div>
          </div>

          {/* Right Cluster: Smooth Volume + Like + Add to Playlist + Bookmarks + Quick Audio + Karaoke + Queue */}
          <div className="flex items-center gap-1 shrink-0">
            <div
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.05 : -0.05;
                commitVolumeSmooth(localVolume + delta, false);
              }}
              className="hidden lg:flex items-center gap-1.5 w-24 mr-1"
            >
              <button
                type="button"
                onClick={() => {
                  if (localVolume > 0.01) {
                    commitVolumeSmooth(0, true);
                  } else {
                    commitVolumeSmooth(lastNonZeroVolRef.current || 0.85, true);
                  }
                }}
                className="text-zinc-300 hover:text-white transition shrink-0"
              >
                {localVolume <= 0.01 ? (
                  <VolumeX className="w-3.5 h-3.5 text-orange-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
              <div className="group relative flex-1 h-5 flex items-center">
                <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-zinc-500/30 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-300"
                    style={{ width: `${Math.min(100, (localVolume / 1.25) * 100)}%` }}
                  />
                </div>
                <div
                  style={{
                    left: `calc(${Math.min(100, (localVolume / 1.25) * 100)}% - 6px)`,
                  }}
                  className="pointer-events-none absolute w-3 h-3 rounded-full bg-white border border-orange-500 shadow scale-0 group-hover:scale-100 transition-transform"
                />
                <input
                  type="range"
                  min={0}
                  max={1.25}
                  step={0.01}
                  value={localVolume}
                  onPointerDown={() => {
                    isDraggingVolRef.current = true;
                  }}
                  onPointerUp={(e) => {
                    isDraggingVolRef.current = false;
                    commitVolumeSmooth(Number((e.target as HTMLInputElement).value), true);
                  }}
                  onPointerCancel={() => {
                    isDraggingVolRef.current = false;
                  }}
                  onChange={(e) => commitVolumeSmooth(Number(e.target.value), false)}
                  className="relative z-10 w-full opacity-0 h-5 cursor-pointer"
                />
              </div>
            </div>

            {currentTrack && (
              <button
                onClick={() => handleToggleLike(currentTrack)}
                className={`p-1.5 rounded-full transition active:scale-90 ${
                  likedSet.has(currentTrack.id)
                    ? 'text-orange-400'
                    : 'text-zinc-300 hover:text-white'
                }`}
                title="Yêu thích"
              >
                <Heart
                  className={`w-4 h-4 ${
                    likedSet.has(currentTrack.id) ? 'fill-current' : ''
                  }`}
                />
              </button>
            )}

            {currentTrack && (
              <button
                onClick={() => setPlaylistAddMenuTrack(currentTrack)}
                className="p-1.5 rounded-full text-zinc-300 hover:text-orange-300 hover:bg-white/10 transition active:scale-90"
                title="Thêm bài đang nghe vào Playlist SoundCloud / Cục bộ"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={() => setBookmarksModalOpen(true)}
              className={`p-1.5 rounded-full transition ${
                sync?.playback.ab_loop_a_ms != null ||
                sync?.playback.sleep_timer_remaining_sec != null
                  ? 'text-orange-400 bg-orange-500/15'
                  : 'text-zinc-300 hover:text-white hover:bg-white/10'
              }`}
              title="Đánh dấu mốc Tracklist & A–B Loop"
            >
              <Bookmark className="w-4 h-4" />
            </button>

            <button
              onClick={() => setQuickAudioOpen((v) => !v)}
              className={`p-1.5 rounded-full transition ${
                quickAudioOpen
                  ? 'text-orange-400 bg-orange-500/15'
                  : 'text-zinc-300 hover:text-white hover:bg-white/10'
              }`}
              title="Quick Audio Controls (EQ, Speed, Sleep Timer, A–B Loop)"
            >
              <Sliders className="w-4 h-4" />
            </button>

            <button
              onClick={() => {
                if (!currentTrack) return;
                setCinemaInitialMode('lyrics');
                setCinemaOpen(true);
              }}
              className="p-1.5 rounded-full text-zinc-300 hover:text-orange-300 hover:bg-white/10 transition"
              title="Lời bài hát & Karaoke chạy từng chữ (Phím K)"
            >
              <MicVocal className="w-4 h-4" />
            </button>

            <button
              onClick={() => setShowRightDrawer((v) => !v)}
              className={`p-1.5 rounded-full transition ${
                showRightDrawer
                  ? 'text-orange-400 bg-orange-500/15'
                  : 'text-zinc-300 hover:text-white hover:bg-white/10'
              }`}
              title="Hàng đợi Up Next & Timed Comments"
            >
              <MessageSquare className="w-4 h-4" />
            </button>
          </div>
        </footer>
      </div>

      {/* Floating Quick Audio Controls Popover */}
      <QuickAudioPopover
        open={quickAudioOpen}
        eqGains={sync?.playback.eq_gains_db ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}
        speed={sync?.playback.speed ?? 1.0}
        sleepRemainingSec={sync?.playback.sleep_timer_remaining_sec ?? null}
        abLoopA={sync?.playback.ab_loop_a_ms ?? null}
        abLoopB={sync?.playback.ab_loop_b_ms ?? null}
        positionMs={isCurrentActuallyLoaded ? sync?.playback.position_ms ?? 0 : 0}
        onClose={() => setQuickAudioOpen(false)}
        onOpenFullEq={() => {
          setSettingsInitialTab('audio');
          setNav('settings');
        }}
        onOpenBookmarks={() => setBookmarksModalOpen(true)}
        onNotify={notify}
      />

      {/* Full Track Context Menu & Real Add-to-Playlist Modal (SoundCloud + Local + Create New!) */}
      <TrackActionModal
        track={playlistAddMenuTrack}
        authUser={authUser}
        scCreatedPlaylists={accountPlaylists.created_playlists}
        localPlaylists={localPlaylists}
        isLiked={playlistAddMenuTrack ? likedSet.has(playlistAddMenuTrack.id) : false}
        isDownloaded={playlistAddMenuTrack ? downloadedSet.has(playlistAddMenuTrack.id) : false}
        onClose={() => setPlaylistAddMenuTrack(null)}
        onPlayTrack={handlePlay}
        onOpenArtist={(uid) => void openArtist(uid)}
        onDownload={(tr) => void handleDownload(tr)}
        onToggleLike={handleToggleLike}
        onOpenLogin={() => setLoginOpen(true)}
        onPlaylistsChanged={async () => {
          const [loc] = await Promise.all([
            scApi.getLocalPlaylists(),
            refreshAccountPlaylists(),
          ]);
          setLocalPlaylists(loc);
        }}
        onNotify={notify}
      />

      {/* Modals */}
      <VisionSearchModal
        open={visionOpen}
        onClose={() => setVisionOpen(false)}
        onPlayTrack={handlePlay}
        onDownloadTrack={(tr) => void handleDownload(tr)}
      />

      <EqModal
        open={eqOpen}
        gains={sync?.playback.eq_gains_db ?? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]}
        speed={sync?.playback.speed ?? 1.0}
        onClose={() => setEqOpen(false)}
        onChangeGains={(g) => void scApi.setEq(g)}
        onChangeSpeed={(s) => void scApi.setSpeed(s)}
      />

      <LoginModal
        open={loginOpen}
        authUser={authUser}
        onClose={() => setLoginOpen(false)}
        onLoggedIn={(user) => {
          setLoginOpen(false);
          notify(`Đăng nhập thành công: Xin chào ${user.username}!`);
          void loadDiscover(undefined);
        }}
        onLoggedOut={() => {
          setLoginOpen(false);
          notify('Đã đăng xuất tài khoản SoundCloud.');
        }}
      />

      <CinemaVisualizerModal
        open={cinemaOpen}
        initialMode={cinemaInitialMode}
        track={currentTrack}
        queue={sync?.playback.queue ?? (currentTrack ? [currentTrack] : [])}
        queueIndex={sync?.playback.queue_index ?? 0}
        volume={localVolume}
        isPlaying={isCurrentActuallyLoaded && isPlaying}
        isBuffering={Boolean(sync?.playback.is_buffering)}
        positionMs={isCurrentActuallyLoaded ? sync?.playback.position_ms ?? 0 : 0}
        durationMs={
          isCurrentActuallyLoaded
            ? sync?.playback.duration_ms ?? currentTrack?.duration ?? 0
            : currentTrack?.duration ?? 0
        }
        shuffle={Boolean(sync?.playback.shuffle)}
        repeatMode={sync?.playback.repeat_mode ?? 'off'}
        qualityLabel={
          isCurrentActuallyLoaded
            ? sync?.playback.stream_quality_label ?? 'HQ STREAM'
            : 'READY'
        }
        isLiked={currentTrack ? likedSet.has(currentTrack.id) : false}
        isDownloaded={currentTrack ? downloadedSet.has(currentTrack.id) : false}
        liquidGlassEnabled={liquidGlassActive}
        abLoopA={sync?.playback.ab_loop_a_ms ?? null}
        abLoopB={sync?.playback.ab_loop_b_ms ?? null}
        waveform={heroWaveform}
        comments={comments}
        onClose={() => setCinemaOpen(false)}
        onTogglePlay={() => {
          if (isCurrentActuallyLoaded) {
            void scApi.togglePlay();
          } else if (currentTrack) {
            handlePlay(currentTrack, discoverTracks);
          }
        }}
        onCycleRepeat={cycleRepeat}
        onChangeVolume={(v) => commitVolumeSmooth(v, false)}
        onPlayFromQueue={handlePlay}
        onOpenTrackMenu={(tr) => setPlaylistAddMenuTrack(tr)}
        onDownload={(tr) => void handleDownload(tr)}
        onToggleLike={handleToggleLike}
      />

      <WhatsNewModal
        open={whatsNewOpen}
        showOnUpdate={settings?.show_whats_new_on_update ?? true}
        onToggleShowOnUpdate={(next) => {
          setSettings((prev) =>
            prev ? { ...prev, show_whats_new_on_update: next } : prev
          );
          void scApi
            .setWhatsNewPrefs({
              show_on_update: next,
              seen_version: CURRENT_RELEASE_VERSION,
            })
            .then(setSettings)
            .catch(() => {});
        }}
        onClose={() => setWhatsNewOpen(false)}
      />

      <WrappedModal
        open={wrappedOpen}
        onClose={() => setWrappedOpen(false)}
        onNotify={notify}
      />

      <ImportPlaylistModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onImported={async (res) => {
          setImportModalOpen(false);
          const refreshed = await scApi.getLocalPlaylists();
          setLocalPlaylists(refreshed);
          setSelectedLocalPlId(res.playlist.id);
          setPlaylistTab('local');
          setNav('playlists');
          notify(
            `Đã nhập "${res.playlist.title}" từ ${res.source_platform} (${res.matched_count}/${res.total_seeds} bài)!`
          );
        }}
      />

      <BookmarksPopoverModal
        open={bookmarksModalOpen}
        track={sync?.playback.current_track ?? currentTrack}
        positionMs={isCurrentActuallyLoaded ? sync?.playback.position_ms ?? 0 : 0}
        abLoopA={sync?.playback.ab_loop_a_ms ?? null}
        abLoopB={sync?.playback.ab_loop_b_ms ?? null}
        sleepRemainingSec={sync?.playback.sleep_timer_remaining_sec ?? null}
        onClose={() => setBookmarksModalOpen(false)}
        onNotify={notify}
      />

      {shortcutsModalOpen && (
        <div
          data-force-dark="true"
          onClick={() => setShortcutsModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-view-enter w-full max-w-md rounded-3xl bg-[#131621] border border-white/15 p-5 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-orange-400" />
                Bảng Phím Tắt Nhanh
              </h3>
              <button
                onClick={() => setShortcutsModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-xs">
              {[
                ['Space', 'Phát / Tạm dừng nhạc'],
                ['← / → hoặc J / L', 'Tua nhanh -5s / +5s'],
                ['Ctrl + ← / Ctrl + →', 'Bài trước / Bài tiếp theo'],
                ['K', 'Mở Lời bài hát & Karaoke chạy từng chữ'],
                ['B', 'Đánh dấu nhanh mốc thời gian hiện tại'],
                ['Kéo chuột phải thanh tua', 'Khoanh vùng lặp A–B (Chuột phải để xóa)'],
                ['M / Cuộn chuột trên Loa', 'Tắt tiếng / Tăng giảm âm lượng ±5%'],
                ['Ctrl + M', 'Chuyển nhanh sang Floating Miniplayer'],
                ['Ctrl + V (ở bất kỳ đâu)', 'Mở & phát nhanh link SoundCloud'],
                ['Ctrl + I', 'Tìm nhạc qua Ảnh + Độ dài (Vision OCR)'],
                ['Ctrl + K', 'Tập trung ô Tìm kiếm'],
                ['Ctrl + Alt + D', 'Bật / Tắt Dynamic Island toàn cục'],
              ].map(([key, desc]) => (
                <div
                  key={key}
                  className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-white/[0.035] border border-white/[0.06]"
                >
                  <span className="text-zinc-300">{desc}</span>
                  <span className="px-2 py-0.5 rounded bg-orange-500/15 border border-orange-500/30 font-mono text-[11px] text-orange-300">
                    {key}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          data-force-dark="true"
          className="animate-view-enter fixed bottom-24 right-6 z-50 rounded-2xl bg-[#12151f]/95 backdrop-blur-xl border border-orange-500/40 px-4 py-2.5 text-xs font-semibold text-zinc-100 shadow-2xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
};
