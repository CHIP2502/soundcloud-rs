import type {
  AccountPlaylistsBundle,
  AppSettings,
  DownloadedTrack,
  FeedTrackItem,
  FullStateSync,
  ImportPlaylistResult,
  LocalPlaylist,
  MadeForYouCard,
  RemoteLikesPage,
  RepeatMode,
  ScComment,
  ScPlaylist,
  ScTrack,
  ScUser,
  SystemDiagnostics,
  TrackBookmark,
  TrackLyrics,
  VisionSearchResult,
  WaveformBars,
  WrappedSummary,
} from './types';

async function rpc<T>(endpoint: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : '{}',
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `RPC ${endpoint} failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const scApi = {
  syncState: () => rpc<FullStateSync>('sync_state'),
  discover: (genre?: string) => rpc<ScTrack[]>('discover', { genre: genre ?? null }),
  searchTracks: (query: string) => rpc<ScTrack[]>('search_tracks', { query }),
  searchPlaylists: (query: string) => rpc<ScPlaylist[]>('search_playlists', { query }),
  searchUsers: (query: string) => rpc<ScUser[]>('search_users', { query }),
  resolveUrl: (url: string) =>
    rpc<{ kind: string; track?: ScTrack; playlist?: ScPlaylist; user?: ScUser }>('resolve_url', {
      url,
    }),

  playTrack: (track: ScTrack, queue: ScTrack[]) => rpc<void>('play_track', { track, queue }),
  playQueueIndex: (index: number) => rpc<void>('play_queue_index', { index }),
  togglePlay: () => rpc<void>('toggle_play'),
  nextTrack: () => rpc<void>('next_track'),
  prevTrack: () => rpc<void>('prev_track'),
  seekMs: (ms: number) => rpc<void>('seek_ms', { ms: Math.round(ms) }),
  setVolume: (volume: number) => rpc<void>('set_volume', { volume }),
  setSpeed: (speed: number) => rpc<void>('set_speed', { speed }),
  setRepeat: (mode: RepeatMode) => rpc<void>('set_repeat', { mode }),
  toggleShuffle: () => rpc<boolean>('toggle_shuffle'),
  setEq: (gains: number[]) => rpc<void>('set_eq', { gains }),
  setEqConfig: (enabled?: boolean, autoHeadroom?: boolean) =>
    rpc<{ eq_enabled: boolean; eq_auto_headroom: boolean }>('set_eq_config', {
      enabled: enabled ?? null,
      auto_headroom: autoHeadroom ?? null,
    }),
  enqueueTrack: (track: ScTrack, playNext: boolean) =>
    rpc<void>('enqueue_track', { track, play_next: playNext }),
  removeFromQueue: (index: number) => rpc<void>('remove_from_queue', { index }),

  setAbLoop: (aMs: number | null, bMs: number | null) =>
    rpc<void>('set_ab_loop', {
      a_ms: aMs != null ? Math.round(aMs) : null,
      b_ms: bMs != null ? Math.round(bMs) : null,
    }),
  setSleepTimer: (minutes: number | null) => rpc<void>('set_sleep_timer', { minutes }),

  getWaveform: (trackId: number, waveformUrl: string | null) =>
    rpc<WaveformBars>('get_waveform', { track_id: trackId, waveform_url: waveformUrl }),
  getComments: (trackId: number) => rpc<ScComment[]>('get_comments', { track_id: trackId }),
  postComment: (trackId: number, body: string, timestampMs: number) =>
    rpc<ScComment>('post_comment', { track_id: trackId, body, timestamp_ms: Math.round(timestampMs) }),
  getRelated: (trackId: number) => rpc<ScTrack[]>('get_related', { track_id: trackId }),

  getLyrics: (trackId: number, title: string, artist: string, durationMs: number) =>
    rpc<TrackLyrics>('get_lyrics', {
      track_id: trackId,
      title,
      artist,
      duration_ms: Math.round(durationMs),
    }),
  abortLyrics: () => rpc<void>('abort_lyrics'),
  setLyricsOffset: (trackId: number, offsetMs: number) =>
    rpc<{ offset_ms: number }>('set_lyrics_offset', {
      track_id: trackId,
      offset_ms: Math.round(offsetMs),
    }),

  getMadeForYou: () => rpc<MadeForYouCard[]>('get_made_for_you'),
  hydrateMix: (seeds: ScTrack[]) => rpc<ScTrack[]>('hydrate_mix', { seeds }),

  getBookmarks: (trackId: number) => rpc<TrackBookmark[]>('get_bookmarks', { track_id: trackId }),
  addBookmark: (trackId: number, timeMs: number, endTimeMs: number | null, label: string) =>
    rpc<TrackBookmark[]>('add_bookmark', {
      track_id: trackId,
      time_ms: Math.round(timeMs),
      end_time_ms: endTimeMs != null ? Math.round(endTimeMs) : null,
      label,
    }),
  removeBookmark: (trackId: number, bookmarkId: string) =>
    rpc<TrackBookmark[]>('remove_bookmark', { track_id: trackId, bookmark_id: bookmarkId }),
  importTracklistBookmarks: (trackId: number, rawText: string) =>
    rpc<TrackBookmark[]>('import_tracklist_bookmarks', { track_id: trackId, raw_text: rawText }),

  importExternalPlaylist: (rawInput: string, customTitle?: string) =>
    rpc<ImportPlaylistResult>('import_external_playlist', {
      raw_input: rawInput,
      custom_title: customTitle ?? null,
    }),

  getArtistDetail: (userId: number) =>
    rpc<{
      user: ScUser;
      is_following: boolean;
      popular: ScTrack[];
      tracks: ScTrack[];
      playlists: ScPlaylist[];
    }>('get_artist_detail', {
      user_id: userId,
    }),
  getArtistReposts: (userId: number) =>
    rpc<ScTrack[]>('get_artist_reposts', { user_id: userId }),
  getArtistLikes: (userId: number) =>
    rpc<ScTrack[]>('get_artist_likes', { user_id: userId }),
  toggleFollowArtist: (userId: number) =>
    rpc<boolean>('toggle_follow_artist', { user_id: userId }),
  getFollowingFeed: () => rpc<FeedTrackItem[]>('get_following_feed'),

  getSystemDiagnostics: () => rpc<SystemDiagnostics>('get_system_diagnostics'),
  clearAudioCache: () => rpc<{ removed_files: number }>('clear_audio_cache'),
  openConfigFolder: () => rpc<void>('open_config_folder'),
  getWrappedSummary: () => rpc<WrappedSummary>('get_wrapped_summary'),
  saveWrappedPng: (pngBase64: string) =>
    rpc<{ path: string }>('save_wrapped_png', { png_base64: pngBase64 }),
  getPlaylistDetail: (playlistId: number) =>
    rpc<ScPlaylist>('get_playlist_detail', { playlist_id: playlistId }),

  getLikes: () => rpc<ScTrack[]>('get_likes'),
  fetchLikesPage: (cursor?: string | null, limit = 36) =>
    rpc<RemoteLikesPage>('fetch_likes_page', { cursor: cursor ?? null, limit }),
  toggleLike: (track: ScTrack) => rpc<boolean>('toggle_like', { track }),
  getHistory: () => rpc<ScTrack[]>('get_history'),
  removeHistoryTrack: (trackId: number) =>
    rpc<ScTrack[]>('remove_history_track', { track_id: trackId }),
  syncRemoteHistory: () => rpc<ScTrack[]>('sync_remote_history'),

  getLocalPlaylists: () => rpc<LocalPlaylist[]>('get_local_playlists'),
  getAccountPlaylists: () => rpc<AccountPlaylistsBundle>('get_account_playlists'),
  createLocalPlaylist: (title: string, description: string) =>
    rpc<LocalPlaylist>('create_local_playlist', { title, description }),
  deleteLocalPlaylist: (playlistId: string) =>
    rpc<void>('delete_local_playlist', { playlist_id: playlistId }),
  addTrackToPlaylist: (playlistId: string, track: ScTrack) =>
    rpc<LocalPlaylist | null>('add_track_to_playlist', { playlist_id: playlistId, track }),
  removeTrackFromPlaylist: (playlistId: string, trackId: number) =>
    rpc<LocalPlaylist | null>('remove_track_from_playlist', {
      playlist_id: playlistId,
      track_id: trackId,
    }),

  scPlaylistCreate: (title: string, sharingPublic: boolean, initialTrackIds: number[]) =>
    rpc<ScPlaylist>('sc_playlist_create', {
      title,
      sharing_public: sharingPublic,
      initial_track_ids: initialTrackIds,
    }),
  scPlaylistAddTrack: (playlistId: number, trackId: number) =>
    rpc<ScPlaylist>('sc_playlist_add_track', {
      playlist_id: playlistId,
      track_id: trackId,
    }),
  scPlaylistRemoveTrack: (playlistId: number, trackId: number) =>
    rpc<ScPlaylist>('sc_playlist_remove_track', {
      playlist_id: playlistId,
      track_id: trackId,
    }),

  downloadTrack: (track: ScTrack, albumOverride?: string) =>
    rpc<void>('download_track', { track, album_override: albumOverride ?? null }),
  downloadBatch: (tracks: ScTrack[], playlistName?: string) =>
    rpc<void>('download_batch', { tracks, playlist_name: playlistName ?? null }),
  listDownloads: () => rpc<DownloadedTrack[]>('list_downloads'),
  removeDownload: (trackId: number, deleteFile: boolean) =>
    rpc<void>('remove_download', { track_id: trackId, delete_file: deleteFile }),
  openDownloadsFolder: () => rpc<void>('open_downloads_folder'),
  revealFile: (trackId: number) => rpc<void>('reveal_file', { track_id: trackId }),

  visionSearch: (params: {
    image_base64: string;
    target_duration_sec: number | null;
    tolerance_sec: number;
    manual_hint: string | null;
  }) => rpc<VisionSearchResult>('vision_search', params),

  getSettings: () => rpc<AppSettings>('get_settings'),
  updateSettings: (settings: AppSettings) => rpc<AppSettings>('update_settings', settings),
  setUiPrefs: (prefs: { theme_preset?: string; track_view_mode?: string }) =>
    rpc<AppSettings>('set_ui_prefs', {
      theme_preset: prefs.theme_preset ?? null,
      track_view_mode: prefs.track_view_mode ?? null,
    }),
  setWhatsNewPrefs: (prefs: { show_on_update?: boolean; seen_version?: string }) =>
    rpc<AppSettings>('set_whats_new_prefs', {
      show_on_update: prefs.show_on_update ?? null,
      seen_version: prefs.seen_version ?? null,
    }),
  pickDownloadFolder: () => rpc<string | null>('pick_download_folder'),

  authOpenWebview: () => rpc<void>('auth_open_webview'),
  authLoginToken: (token: string) => rpc<ScUser>('auth_login_token', { token }),
  authLogout: () => rpc<void>('auth_logout'),

  winDrag: () => rpc<void>('win_drag'),
  winMinimize: () => rpc<void>('win_minimize'),
  winToggleMaximize: () => rpc<void>('win_toggle_maximize'),
  winClose: () => rpc<void>('win_close'),
  winOpenMiniPlayer: () => rpc<void>('win_open_mini'),
  winExpandMain: () => rpc<void>('win_expand_main'),
  winToggleIsland: () => rpc<void>('win_toggle_island'),
  winIslandExpand: (expanded: boolean) => rpc<void>('win_island_expand', { expanded }),
  winSetMiniShade: (shade: boolean) => rpc<void>('win_set_mini_shade', { shade }),
};

export const DEFAULT_COVER_SVG =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="%23ff5500"/><stop offset="100%" stop-color="%2318181b"/></linearGradient></defs><rect width="300" height="300" fill="url(%23g)"/><circle cx="150" cy="150" r="56" fill="none" stroke="white" stroke-opacity="0.35" stroke-width="8"/><circle cx="150" cy="150" r="16" fill="white" fill-opacity="0.7"/></svg>';

export function upgradeScArtUrl(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  if (raw.includes('default_avatar')) return raw;
  return raw
    .replace('-large.', '-t500x500.')
    .replace('-t300x300.', '-t500x500.')
    .replace('-badge.', '-t500x500.')
    .replace('-small.', '-t500x500.');
}

export function highResArt(track?: ScTrack | null): string {
  const raw = track?.artwork_url || track?.user?.avatar_url;
  return upgradeScArtUrl(raw) ?? DEFAULT_COVER_SVG;
}

export function playlistArtCandidates(pl: ScPlaylist): string[] {
  const list: Array<string | null | undefined> = [
    upgradeScArtUrl(pl.artwork_url),
    pl.artwork_url,
  ];
  for (const tr of pl.tracks.slice(0, 4)) {
    list.push(upgradeScArtUrl(tr.artwork_url), tr.artwork_url);
    if (tr.user?.avatar_url && !tr.user.avatar_url.includes('default_avatar')) {
      list.push(upgradeScArtUrl(tr.user.avatar_url), tr.user.avatar_url);
    }
  }
  if (pl.user?.avatar_url) {
    list.push(upgradeScArtUrl(pl.user.avatar_url), pl.user.avatar_url);
  }
  list.push(DEFAULT_COVER_SVG);
  return Array.from(new Set(list.filter((x): x is string => Boolean(x))));
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatCompactCount(n?: number | null): string {
  if (!n) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
