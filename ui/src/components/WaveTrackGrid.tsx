import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Heart,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Repeat2,
  Trash2,
} from 'lucide-react';
import { formatCompactCount, formatDurationMs, highResArt, scApi } from '../api';
import type { ScTrack, TrackViewMode } from '../types';
import { WaveformCanvas } from './WaveformCanvas';

interface WaveTrackGridProps {
  tracks: ScTrack[];
  mode: Exclude<TrackViewMode, 'list'>;
  currentTrackId?: number | null;
  isPlaying: boolean;
  playbackProgress: number;
  likedSet: Set<number>;
  downloadedSet: Set<number>;
  progressMap?: Record<string, number>;
  onPlay: (track: ScTrack, queue: ScTrack[]) => void;
  onOpenArtist: (userId: number) => void;
  onAddMenu: (track: ScTrack) => void;
  onDownload: (track: ScTrack) => void;
  onToggleLike?: (track: ScTrack) => void;
  onRemoveFromPlaylist?: (track: ScTrack) => void;
  onNotify?: (msg: string) => void;
}

const LazyWaveCard: React.FC<{
  track: ScTrack;
  idx: number;
  isCurrent: boolean;
  isPlaying: boolean;
  playbackProgress: number;
  isLiked: boolean;
  isDownloaded: boolean;
  savedPct: number;
  onPlay: () => void;
  onOpenArtist: () => void;
  onAddMenu: () => void;
  onDownload: () => void;
  onToggleLike: () => void;
  onRemoveFromPlaylist?: () => void;
  onCopyLink: () => void;
}> = ({
  track,
  idx,
  isCurrent,
  isPlaying,
  playbackProgress,
  isLiked,
  isDownloaded,
  savedPct,
  onPlay,
  onOpenArtist,
  onAddMenu,
  onDownload,
  onToggleLike,
  onRemoveFromPlaylist,
  onCopyLink,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [samples, setSamples] = useState<number[]>([]);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    let cancelled = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          obs.disconnect();
          void scApi
            .getWaveform(track.id, track.waveform_url)
            .then((w) => {
              if (!cancelled) setSamples(w.samples);
            })
            .catch(() => {});
        }
      },
      { rootMargin: '160px' }
    );
    obs.observe(el);
    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [track.id, track.waveform_url]);

  return (
    <div
      ref={cardRef}
      onContextMenu={(e) => {
        e.preventDefault();
        onAddMenu();
      }}
      style={{ '--stagger': Math.min(idx, 16) } as React.CSSProperties}
      className={`stagger-card group flex items-center gap-4 p-4 rounded-2xl border transition-all duration-200 ${
        isCurrent
          ? 'bg-gradient-to-r from-orange-500/[0.12] via-white/[0.04] to-white/[0.025] border-orange-500/45 shadow-lg'
          : 'bg-white/[0.026] hover:bg-white/[0.048] border-white/[0.085]'
      }`}
    >
      {/* Left 104x104 Cover Art + YouTube-style Saved Resume Progress Bar */}
      <div
        onClick={onPlay}
        className="relative w-26 h-26 rounded-xl overflow-hidden shrink-0 cursor-pointer border border-white/10 shadow-md"
      >
        <img
          src={highResArt(track)}
          alt=""
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
        />
        {savedPct > 0 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/65">
            <div
              className={`h-full ${savedPct >= 100 ? 'bg-emerald-400' : 'bg-orange-500'}`}
              style={{ width: `${Math.min(100, savedPct)}%` }}
            />
          </div>
        )}
      </div>

      {/* Right Full-Width Wave Column */}
      <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
        {/* Top Row: Circular Play Button + Artist/Title + Genre Pill */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onPlay}
              className="w-9 h-9 rounded-full bg-orange-500 hover:bg-orange-400 active:scale-95 text-white flex items-center justify-center shrink-0 shadow-md shadow-orange-500/25 transition"
            >
              {isCurrent && isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <div className="min-w-0">
              <button
                type="button"
                onClick={onOpenArtist}
                className="text-xs text-zinc-400 hover:text-orange-300 truncate block transition-colors"
              >
                {track.user.username}
              </button>
              <div
                onClick={onPlay}
                className={`text-sm font-extrabold truncate cursor-pointer transition-colors ${
                  isCurrent ? 'text-orange-300' : 'text-white group-hover:text-orange-100'
                }`}
              >
                {track.title}
              </div>
            </div>
          </div>

          {track.genre && (
            <span className="hidden sm:inline-block px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[10px] font-medium text-zinc-300 shrink-0">
              #{track.genre}
            </span>
          )}
        </div>

        {/* Middle Row: Full-Width SoundCloud Waveform + Duration Pill Overlay */}
        <div className="relative py-0.5">
          <WaveformCanvas
            samples={samples}
            progressRatio={isCurrent ? playbackProgress : 0}
            durationMs={track.duration}
            height={42}
            onSeekRatio={(r) => {
              if (isCurrent) {
                void scApi.seekMs(r * track.duration);
              } else {
                onPlay();
              }
            }}
          />
          <span className="pointer-events-none absolute right-1.5 bottom-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono font-semibold text-zinc-100 border border-white/10">
            {formatDurationMs(track.duration)}
          </span>
        </div>

        {/* Bottom Action Pills & Engagement Counters */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleLike}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 transition active:scale-95 ${
                isLiked
                  ? 'bg-orange-500/18 border-orange-500/45 text-orange-300'
                  : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.08] text-zinc-300'
              }`}
              title="Thích bài hát"
            >
              <Heart className={`w-3 h-3 ${isLiked ? 'fill-current' : ''}`} />
              <span>
                {formatCompactCount((track.likes_count ?? 0) + (isLiked ? 1 : 0))}
              </span>
            </button>

            <button
              type="button"
              onClick={onCopyLink}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-400 hover:text-white transition"
              title="Sao chép Link SoundCloud"
            >
              <Copy className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={onAddMenu}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-300 hover:text-orange-300 transition"
              title="Thêm vào Playlist (SoundCloud / Cục bộ)"
            >
              <Plus className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={onDownload}
              className={`p-1.5 rounded-lg border transition ${
                isDownloaded
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                  : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.08] text-zinc-400 hover:text-orange-300'
              }`}
              title="Tải file HQ về máy"
            >
              {isDownloaded ? <Check className="w-3 h-3" /> : <Download className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={onAddMenu}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-zinc-400 hover:text-white transition"
              title="Menu tùy chọn bài hát (Chuột phải)"
            >
              <MoreHorizontal className="w-3 h-3" />
            </button>

            {onRemoveFromPlaylist && (
              <button
                type="button"
                onClick={onRemoveFromPlaylist}
                className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-red-500/20 border border-white/[0.08] hover:border-red-500/40 text-zinc-400 hover:text-red-300 transition"
                title="Gỡ bài này khỏi Playlist hiện tại"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-3 text-[11px] font-mono text-zinc-500">
            {track.playback_count != null && (
              <span>▶ {formatCompactCount(track.playback_count)}</span>
            )}
            {track.reposts_count != null && (
              <span className="inline-flex items-center gap-1">
                <Repeat2 className="w-3 h-3" />
                {formatCompactCount(track.reposts_count)}
              </span>
            )}
            {track.comment_count != null && (
              <span className="inline-flex items-center gap-1">
                <MessageSquare className="w-3 h-3" />
                {formatCompactCount(track.comment_count)}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const WaveTrackGrid: React.FC<WaveTrackGridProps> = ({
  tracks,
  mode,
  currentTrackId,
  isPlaying,
  playbackProgress,
  likedSet,
  downloadedSet,
  progressMap,
  onPlay,
  onOpenArtist,
  onAddMenu,
  onDownload,
  onToggleLike,
  onRemoveFromPlaylist,
  onNotify,
}) => {
  const triggerLike = (tr: ScTrack) => {
    if (onToggleLike) {
      onToggleLike(tr);
    } else {
      void scApi.toggleLike(tr);
    }
  };

  if (mode === 'grid') {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
        {tracks.map((tr, idx) => {
          const isCurrent = currentTrackId === tr.id;
          const isLiked = likedSet.has(tr.id);
          const savedPct = progressMap?.[String(tr.id)] ?? 0;
          return (
            <div
              key={`${tr.id}-${idx}`}
              onContextMenu={(e) => {
                e.preventDefault();
                onAddMenu(tr);
              }}
              style={{ '--stagger': Math.min(idx, 18) } as React.CSSProperties}
              className="stagger-card group space-y-2"
            >
              <div
                onClick={() => onPlay(tr, tracks)}
                className="relative aspect-square rounded-2xl overflow-hidden cursor-pointer border border-white/10 shadow-lg"
              >
                <img
                  src={highResArt(tr)}
                  alt=""
                  className="w-full h-full object-cover group-hover:scale-106 transition-transform duration-500"
                />
                <div
                  className={`absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex items-end justify-between p-3 transition-opacity ${
                    isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  <div className="w-10 h-10 rounded-full bg-orange-500 text-white flex items-center justify-center shadow-xl">
                    {isCurrent && isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </div>
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => triggerLike(tr)}
                      className={`p-1.5 rounded-full bg-black/60 backdrop-blur-md ${
                        isLiked ? 'text-orange-400' : 'text-white'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
                    </button>
                    <button
                      onClick={() => onAddMenu(tr)}
                      className="p-1.5 rounded-full bg-black/60 backdrop-blur-md text-white hover:text-orange-300"
                      title="Thêm vào Playlist"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onDownload(tr)}
                      className="p-1.5 rounded-full bg-black/60 backdrop-blur-md text-white hover:text-orange-300"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {onRemoveFromPlaylist && (
                      <button
                        onClick={() => onRemoveFromPlaylist(tr)}
                        className="p-1.5 rounded-full bg-black/60 backdrop-blur-md text-white hover:text-red-400"
                        title="Gỡ khỏi Playlist"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <span className="absolute top-2.5 right-2.5 px-1.5 py-0.5 rounded-md bg-black/70 backdrop-blur-md text-[10px] font-mono text-zinc-200">
                  {formatDurationMs(tr.duration)}
                </span>
                {savedPct > 0 && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/70">
                    <div
                      className={`h-full ${savedPct >= 100 ? 'bg-emerald-400' : 'bg-orange-500'}`}
                      style={{ width: `${Math.min(100, savedPct)}%` }}
                    />
                  </div>
                )}
              </div>

              <div className="px-0.5">
                <div
                  onClick={() => onPlay(tr, tracks)}
                  className={`text-xs font-bold truncate cursor-pointer ${
                    isCurrent ? 'text-orange-400' : 'text-zinc-100 group-hover:text-white'
                  }`}
                >
                  {tr.title}
                </div>
                <button
                  onClick={() => onOpenArtist(tr.user.id)}
                  className="text-[11px] text-zinc-400 hover:text-orange-300 truncate block"
                >
                  {tr.user.username}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Full-Width Wave Cards
  return (
    <div className="space-y-3">
      {tracks.map((tr, idx) => (
        <LazyWaveCard
          key={`${tr.id}-${idx}`}
          track={tr}
          idx={idx}
          isCurrent={currentTrackId === tr.id}
          isPlaying={isPlaying}
          playbackProgress={playbackProgress}
          isLiked={likedSet.has(tr.id)}
          isDownloaded={downloadedSet.has(tr.id)}
          savedPct={progressMap?.[String(tr.id)] ?? 0}
          onPlay={() => onPlay(tr, tracks)}
          onOpenArtist={() => onOpenArtist(tr.user.id)}
          onAddMenu={() => onAddMenu(tr)}
          onDownload={() => onDownload(tr)}
          onToggleLike={() => triggerLike(tr)}
          onRemoveFromPlaylist={
            onRemoveFromPlaylist ? () => onRemoveFromPlaylist(tr) : undefined
          }
          onCopyLink={() => {
            if (tr.permalink_url) {
              void navigator.clipboard.writeText(tr.permalink_url);
              onNotify?.('Đã sao chép link SoundCloud!');
            }
          }}
        />
      ))}
    </div>
  );
};
