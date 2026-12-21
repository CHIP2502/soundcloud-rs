import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Disc3,
  Download,
  ExternalLink,
  FolderPlus,
  HardDrive,
  Heart,
  ListPlus,
  Loader2,
  Plus,
  Radio,
  Search,
  User,
  X,
} from 'lucide-react';
import { formatDurationMs, highResArt, playlistArtCandidates, scApi } from '../api';
import type { LocalPlaylist, ScPlaylist, ScTrack, ScUser } from '../types';
import { CoverImage } from './CoverImage';

interface TrackActionModalProps {
  track: ScTrack | null;
  authUser: ScUser | null;
  scCreatedPlaylists: ScPlaylist[];
  localPlaylists: LocalPlaylist[];
  isLiked: boolean;
  isDownloaded: boolean;
  onClose: () => void;
  onPlayTrack: (track: ScTrack, queue: ScTrack[]) => void;
  onOpenArtist: (userId: number) => void;
  onDownload: (track: ScTrack) => void;
  onToggleLike?: (track: ScTrack) => void;
  onOpenLogin: () => void;
  onPlaylistsChanged: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export const TrackActionModal: React.FC<TrackActionModalProps> = ({
  track,
  authUser,
  scCreatedPlaylists,
  localPlaylists,
  isLiked,
  isDownloaded,
  onClose,
  onPlayTrack,
  onOpenArtist,
  onDownload,
  onToggleLike,
  onOpenLogin,
  onPlaylistsChanged,
  onNotify,
}) => {
  const [filterQuery, setFilterQuery] = useState('');
  const [newPlTitle, setNewPlTitle] = useState('');
  const [createTarget, setCreateTarget] = useState<'sc' | 'local'>(authUser ? 'sc' : 'local');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(new Set());
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setAddedIds(new Set());
    setRemovedIds(new Set());
  }, [track?.id]);

  useEffect(() => {
    if (!track) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [track, onClose]);

  const filteredScPlaylists = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return scCreatedPlaylists;
    return scCreatedPlaylists.filter((p) => p.title.toLowerCase().includes(q));
  }, [scCreatedPlaylists, filterQuery]);

  const filteredLocalPlaylists = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return localPlaylists;
    return localPlaylists.filter((p) => p.title.toLowerCase().includes(q));
  }, [localPlaylists, filterQuery]);

  if (!track) return null;

  const handleStartRadio = async () => {
    setBusyId('radio');
    try {
      const related = await scApi.getRelated(track.id);
      const queue = [track, ...related.filter((r) => r.id !== track.id)];
      onPlayTrack(track, queue);
      onNotify(`Đang phát Đài Radio từ "${track.title}" (${queue.length} bài)`);
      onClose();
    } catch (err) {
      onNotify(`Lỗi tạo Radio: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPlTitle.trim();
    if (!clean) return;
    setBusyId('create-new');
    try {
      if (createTarget === 'sc') {
        if (!authUser) {
          onOpenLogin();
          return;
        }
        await scApi.scPlaylistCreate(clean, true, [track.id]);
        await onPlaylistsChanged();
        onNotify(`Đã tạo Playlist SoundCloud "${clean}" & thêm bài nhạc!`);
      } else {
        const created = await scApi.createLocalPlaylist(clean, '');
        await scApi.addTrackToPlaylist(created.id, track);
        await onPlaylistsChanged();
        onNotify(`Đã tạo Playlist cục bộ "${clean}" & thêm bài nhạc!`);
      }
      setNewPlTitle('');
    } catch (err) {
      onNotify(`Lỗi tạo Playlist: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleScPlaylist = async (pl: ScPlaylist, currentlyIn: boolean) => {
    const key = `sc-${pl.id}`;
    setBusyId(key);
    try {
      if (currentlyIn) {
        await scApi.scPlaylistRemoveTrack(pl.id, track.id);
        setAddedIds((prev) => {
          const n = new Set(prev);
          n.delete(key);
          return n;
        });
        setRemovedIds((prev) => new Set(prev).add(key));
        void onPlaylistsChanged();
        onNotify(`Đã gỡ bài khỏi Playlist SoundCloud "${pl.title}"`);
      } else {
        await scApi.scPlaylistAddTrack(pl.id, track.id);
        setRemovedIds((prev) => {
          const n = new Set(prev);
          n.delete(key);
          return n;
        });
        setAddedIds((prev) => new Set(prev).add(key));
        void onPlaylistsChanged();
        onNotify(`Đã thêm vào Playlist SoundCloud "${pl.title}"!`);
      }
    } catch (err) {
      onNotify(`Lỗi cập nhật SoundCloud: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleLocalPlaylist = async (pl: LocalPlaylist, currentlyIn: boolean) => {
    const key = `loc-${pl.id}`;
    setBusyId(key);
    try {
      if (currentlyIn) {
        await scApi.removeTrackFromPlaylist(pl.id, track.id);
        setAddedIds((prev) => {
          const n = new Set(prev);
          n.delete(key);
          return n;
        });
        setRemovedIds((prev) => new Set(prev).add(key));
        await onPlaylistsChanged();
        onNotify(`Đã gỡ bài khỏi Playlist cục bộ "${pl.title}"`);
      } else {
        await scApi.addTrackToPlaylist(pl.id, track);
        setRemovedIds((prev) => {
          const n = new Set(prev);
          n.delete(key);
          return n;
        });
        setAddedIds((prev) => new Set(prev).add(key));
        await onPlaylistsChanged();
        onNotify(`Đã thêm vào Playlist cục bộ "${pl.title}"!`);
      }
    } catch (err) {
      onNotify(`Lỗi cập nhật Playlist: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyLink = () => {
    if (track.permalink_url) {
      void navigator.clipboard.writeText(track.permalink_url);
      onNotify('Đã sao chép link SoundCloud vào Clipboard!');
      onClose();
    }
  };

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-view-enter w-full max-w-md rounded-[26px] bg-[#121622]/96 backdrop-blur-3xl border border-white/[0.15] shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden flex flex-col max-h-[84vh]"
      >
        {/* Header: Track Preview */}
        <div className="p-4 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={highResArt(track)}
              alt=""
              className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0 shadow"
            />
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-white truncate">{track.title}</div>
              <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                {track.user.username} • {formatDurationMs(track.duration)}
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Context Actions Grid */}
        <div className="p-3 border-b border-white/[0.08] grid grid-cols-2 gap-1.5">
          <button
            onClick={() => {
              void scApi.enqueueTrack(track, true);
              onNotify('Đã chèn phát tiếp theo (Play Next)!');
              onClose();
            }}
            className="px-3 py-2 rounded-xl bg-white/[0.045] hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 flex items-center gap-2 transition"
          >
            <Disc3 className="w-3.5 h-3.5 text-orange-400 shrink-0" />
            <span className="truncate">Phát tiếp theo</span>
          </button>

          <button
            onClick={() => {
              void scApi.enqueueTrack(track, false);
              onNotify('Đã thêm vào cuối hàng đợi!');
              onClose();
            }}
            className="px-3 py-2 rounded-xl bg-white/[0.045] hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 flex items-center gap-2 transition"
          >
            <ListPlus className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            <span className="truncate">Thêm vào Queue</span>
          </button>

          <button
            onClick={() => void handleStartRadio()}
            disabled={busyId === 'radio'}
            className="px-3 py-2 rounded-xl bg-white/[0.045] hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 flex items-center gap-2 transition"
          >
            {busyId === 'radio' ? (
              <Loader2 className="w-3.5 h-3.5 text-orange-400 animate-spin shrink-0" />
            ) : (
              <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="truncate">Đài Radio bài này</span>
          </button>

          <button
            onClick={() => {
              if (onToggleLike) {
                onToggleLike(track);
              } else {
                void scApi.toggleLike(track);
                onNotify(isLiked ? 'Đã bỏ thích bài hát' : 'Đã thêm vào Bài hát đã thích!');
              }
              onClose();
            }}
            className="px-3 py-2 rounded-xl bg-white/[0.045] hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 flex items-center gap-2 transition"
          >
            <Heart
              className={`w-3.5 h-3.5 shrink-0 ${
                isLiked ? 'text-orange-500 fill-current' : 'text-zinc-300'
              }`}
            />
            <span className="truncate">{isLiked ? 'Bỏ thích' : 'Yêu thích'}</span>
          </button>

          <button
            onClick={() => {
              onOpenArtist(track.user.id);
              onClose();
            }}
            className="px-3 py-2 rounded-xl bg-white/[0.045] hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 flex items-center gap-2 transition"
          >
            <User className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            <span className="truncate">Xem Nghệ sĩ</span>
          </button>

          <button
            onClick={handleCopyLink}
            className="px-3 py-2 rounded-xl bg-white/[0.045] hover:bg-white/[0.09] text-xs font-semibold text-zinc-100 flex items-center gap-2 transition"
          >
            <Copy className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
            <span className="truncate">Sao chép Link</span>
          </button>

          <button
            onClick={() => {
              onDownload(track);
              onClose();
            }}
            className="col-span-2 px-3 py-2 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-xs font-bold text-orange-200 flex items-center justify-center gap-2 transition"
          >
            {isDownloaded ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Đã tải về máy (Bấm để tải lại HQ)
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5 text-orange-400" />
                Tải file HQ (.m4a / .mp3) về máy
              </>
            )}
          </button>
        </div>

        {/* ADD TO PLAYLIST SECTION (ALWAYS VISIBLE — SoundCloud + Local + Create New!) */}
        <div className="p-3.5 flex-1 min-h-0 flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
              <FolderPlus className="w-3.5 h-3.5 text-orange-400" />
              Thêm vào Playlist ({scCreatedPlaylists.length + localPlaylists.length})
            </span>

            {/* Target Switcher for Creating New Playlist */}
            <div className="flex items-center gap-1 text-[10px] font-semibold bg-white/[0.05] p-0.5 rounded-lg border border-white/10">
              <button
                type="button"
                onClick={() => setCreateTarget('sc')}
                className={`px-2 py-0.5 rounded-md transition ${
                  createTarget === 'sc'
                    ? 'bg-orange-500 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                SoundCloud
              </button>
              <button
                type="button"
                onClick={() => setCreateTarget('local')}
                className={`px-2 py-0.5 rounded-md transition ${
                  createTarget === 'local'
                    ? 'bg-orange-500 text-white'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Trên máy
              </button>
            </div>
          </div>

          {/* Inline Create New Playlist & Immediately Add Track */}
          <form onSubmit={handleCreateAndAdd} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newPlTitle}
              onChange={(e) => setNewPlTitle(e.target.value)}
              placeholder={
                createTarget === 'sc'
                  ? 'Tạo Playlist SoundCloud mới & thêm bài này...'
                  : 'Tạo Playlist cục bộ mới & thêm bài này...'
              }
              className="flex-1 rounded-xl bg-black/45 border border-white/12 px-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-orange-500"
            />
            <button
              type="submit"
              disabled={!newPlTitle.trim() || busyId === 'create-new'}
              className="px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-45 text-xs font-bold text-white flex items-center gap-1 shrink-0 transition"
            >
              {busyId === 'create-new' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              Tạo
            </button>
          </form>

          {/* Filter Search Input when user has many playlists */}
          {scCreatedPlaylists.length + localPlaylists.length > 5 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Lọc nhanh tên playlist của bạn..."
                className="w-full rounded-xl bg-white/[0.04] border border-white/10 pl-8 pr-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-orange-500/60"
              />
            </div>
          )}

          {/* Scrollable List of SoundCloud Account Playlists + Local Playlists */}
          <div className="flex-1 overflow-y-auto space-y-1 pr-0.5 min-h-[140px]">
            {/* 1. SoundCloud Account Created Playlists */}
            {filteredScPlaylists.map((pl) => {
              const key = `sc-${pl.id}`;
              const alreadyIn =
                !removedIds.has(key) &&
                (addedIds.has(key) || pl.tracks.some((t) => t.id === track.id));
              const isBusy = busyId === key;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleToggleScPlaylist(pl, alreadyIn)}
                  className="w-full flex items-center justify-between gap-2.5 p-2 rounded-xl bg-white/[0.025] hover:bg-white/[0.075] border border-white/[0.05] text-left transition group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CoverImage
                      candidates={playlistArtCandidates(pl)}
                      className="w-9 h-9 rounded-lg object-cover shrink-0 border border-white/10"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-zinc-100 group-hover:text-orange-200 truncate">
                        {pl.title}
                      </div>
                      <div className="text-[10px] text-zinc-400 flex items-center gap-1.5">
                        <Cloud className="w-3 h-3 text-orange-400" />
                        <span>SoundCloud • {pl.track_count || pl.tracks.length} bài</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 text-orange-400 animate-spin" />
                    ) : alreadyIn ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 group-hover:bg-red-500/25 text-emerald-300 group-hover:text-red-300 text-[10px] font-bold flex items-center gap-1 transition">
                        <Check className="w-3 h-3 group-hover:hidden" />
                        <span className="group-hover:hidden">Đã có</span>
                        <span className="hidden group-hover:inline">Bỏ khỏi PL</span>
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] group-hover:bg-orange-500 text-zinc-200 group-hover:text-white text-[11px] font-bold transition">
                        + Thêm
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

            {/* 2. Local Offline Playlists */}
            {filteredLocalPlaylists.map((pl) => {
              const key = `loc-${pl.id}`;
              const alreadyIn =
                !removedIds.has(key) &&
                (addedIds.has(key) || pl.tracks.some((t) => t.id === track.id));
              const isBusy = busyId === key;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleToggleLocalPlaylist(pl, alreadyIn)}
                  className="w-full flex items-center justify-between gap-2.5 p-2 rounded-xl bg-white/[0.025] hover:bg-white/[0.075] border border-white/[0.05] text-left transition group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={highResArt(pl.tracks[0])}
                      alt=""
                      className="w-9 h-9 rounded-lg object-cover shrink-0 border border-white/10"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-zinc-100 group-hover:text-orange-200 truncate">
                        {pl.title}
                      </div>
                      <div className="text-[10px] text-zinc-400 flex items-center gap-1.5">
                        <HardDrive className="w-3 h-3 text-sky-400" />
                        <span>Cục bộ • {pl.tracks.length} bài</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 text-orange-400 animate-spin" />
                    ) : alreadyIn ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 group-hover:bg-red-500/25 text-emerald-300 group-hover:text-red-300 text-[10px] font-bold flex items-center gap-1 transition">
                        <Check className="w-3 h-3 group-hover:hidden" />
                        <span className="group-hover:hidden">Đã có</span>
                        <span className="hidden group-hover:inline">Bỏ khỏi PL</span>
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg bg-white/[0.06] group-hover:bg-orange-500 text-zinc-200 group-hover:text-white text-[11px] font-bold transition">
                        + Thêm
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

            {filteredScPlaylists.length === 0 && filteredLocalPlaylists.length === 0 && (
              <div className="py-6 text-center space-y-2">
                <p className="text-xs text-zinc-400">
                  {authUser
                    ? 'Không tìm thấy playlist khớp tên. Hãy nhập tên ở ô trên để tạo mới!'
                    : 'Chưa có playlist nào. Nhập tên ở ô trên để tạo Playlist mới hoặc đăng nhập SoundCloud!'}
                </p>
                {!authUser && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenLogin();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-orange-500/20 border border-orange-500/40 text-xs font-bold text-orange-300 inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Đăng nhập để đồng bộ Playlists SoundCloud
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
