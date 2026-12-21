import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Disc3,
  Heart,
  Loader2,
  Minus,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatDurationMs, highResArt, scApi } from '../api';
import type { RepeatMode, ScComment, ScTrack, TrackLyrics, WaveformBars } from '../types';
import { VinylArtwork } from './VinylArtwork';
import { LivingLightCanvas } from './LivingLightCanvas';

export type CinemaStageMode = 'player' | 'lyrics' | 'queue' | 'split' | 'vinyl';

interface CinemaVisualizerModalProps {
  open: boolean;
  initialMode?: CinemaStageMode;
  track: ScTrack | null;
  queue: ScTrack[];
  queueIndex: number;
  volume: number;
  isPlaying: boolean;
  isBuffering: boolean;
  positionMs: number;
  durationMs: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  qualityLabel: string;
  isLiked: boolean;
  isDownloaded: boolean;
  liquidGlassEnabled?: boolean;
  abLoopA?: number | null;
  abLoopB?: number | null;
  waveform: WaveformBars | null;
  comments: ScComment[];
  onClose: () => void;
  onTogglePlay: () => void;
  onCycleRepeat: () => void;
  onChangeVolume: (vol: number) => void;
  onPlayFromQueue: (track: ScTrack, queue: ScTrack[]) => void;
  onOpenTrackMenu: (track: ScTrack) => void;
  onDownload: (track: ScTrack) => void;
  onToggleLike?: (track: ScTrack) => void;
}

export const CinemaVisualizerModal: React.FC<CinemaVisualizerModalProps> = ({
  open,
  initialMode = 'player',
  track,
  queue,
  queueIndex,
  volume,
  isPlaying,
  isBuffering,
  positionMs,
  durationMs,
  shuffle,
  repeatMode,
  qualityLabel,
  isLiked,
  liquidGlassEnabled = true,
  abLoopA,
  abLoopB,
  waveform,
  comments,
  onClose,
  onTogglePlay,
  onCycleRepeat,
  onChangeVolume,
  onPlayFromQueue,
  onOpenTrackMenu,
  onToggleLike,
}) => {
  const normalizeTab = (m: CinemaStageMode): 'player' | 'lyrics' | 'queue' => {
    if (m === 'lyrics') return 'lyrics';
    if (m === 'queue') return 'queue';
    return 'player';
  };

  const [tab, setTab] = useState<'player' | 'lyrics' | 'queue'>(normalizeTab(initialMode));
  const [showVinyl, setShowVinyl] = useState(false);
  const [queueSubTab, setQueueSubTab] = useState<'upnext' | 'comments'>('upnext');
  const [lyrics, setLyrics] = useState<TrackLyrics | null>(null);
  const [loadingLyrics, setLoadingLyrics] = useState(false);

  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const activeLineElRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setTab(normalizeTab(initialMode));
    }
  }, [open, initialMode]);

  // Deferred multi-source Synced & Word-by-Word Karaoke Lyrics:
  // only fetches when Lyrics tab is visibly open, 12s bounded timeout, aborts immediately on close/track switch!)
  useEffect(() => {
    if (!open || tab !== 'lyrics' || !track) return;
    let alive = true;
    setLoadingLyrics(true);
    void scApi
      .getLyrics(track.id, track.title, track.user.username, durationMs || track.duration)
      .then((res) => {
        if (alive) {
          setLyrics(res);
          setLoadingLyrics(false);
        }
      })
      .catch(() => {
        if (alive) {
          setLyrics(null);
          setLoadingLyrics(false);
        }
      });
    return () => {
      alive = false;
      void scApi.abortLyrics().catch(() => {});
    };
  }, [open, tab, track?.id]);

  // Clear cached lyrics view state when track changes while on Player/Queue tab
  useEffect(() => {
    setLyrics(null);
  }, [track?.id]);

  const effectivePosMs = Math.max(0, positionMs - (lyrics?.offset_ms ?? 0));

  const activeLineIndex = useMemo(() => {
    if (!lyrics || !lyrics.synced.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (effectivePosMs + 80 >= lyrics.synced[i].time_ms) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics, effectivePosMs]);

  useEffect(() => {
    if (!open || tab !== 'lyrics' || activeLineIndex < 0) return;
    const container = lyricsScrollRef.current;
    const lineEl = activeLineElRef.current;
    if (container && lineEl) {
      const targetTop =
        lineEl.offsetTop - container.clientHeight / 2 + lineEl.clientHeight / 2;
      container.scrollTo({
        top: Math.max(0, targetTop),
        behavior: 'smooth',
      });
    }
  }, [open, activeLineIndex, tab]);

  const shiftLyricsOffset = async (deltaMs: number, reset = false) => {
    if (!track || !lyrics) return;
    const next = reset ? 0 : lyrics.offset_ms + deltaMs;
    const res = await scApi.setLyricsOffset(track.id, next);
    setLyrics((prev) => (prev ? { ...prev, offset_ms: res.offset_ms } : prev));
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !track) return null;

  const cover = highResArt(track);
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const _unusedWave = waveform;
  void _unusedWave;

  const seekByClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (durationMs <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    void scApi.seekMs(ratio * durationMs);
  };

  // Shared Left Column used in both `Lyrics` (`preview-lyrics.png`) and `Up Next` (`preview-queue.png`)!
  const renderLeftCoverColumn = () => (
    <div className="w-full max-w-[340px] shrink-0 flex flex-col items-center text-center space-y-4">
      {showVinyl ? (
        <VinylArtwork
          artworkUrl={cover}
          isPlaying={isPlaying}
          size="lg"
          onClick={onTogglePlay}
        />
      ) : (
        <div
          onClick={onTogglePlay}
          className="relative w-72 h-72 md:w-80 md:h-80 rounded-[26px] overflow-hidden shadow-[0_28px_80px_rgba(0,0,0,0.65)] border border-white/15 cursor-pointer group"
        >
          <img
            src={cover}
            alt=""
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-500"
          />
        </div>
      )}

      <div className="w-full space-y-1 pt-1">
        <h2 className="text-lg font-extrabold text-white truncate">{track.title}</h2>
        <p className="text-sm text-zinc-300/85 truncate">{track.user.username}</p>
      </div>

      {/* Sleek Progress Scrubber */}
      <div className="w-full space-y-1.5">
        <div
          onClick={seekByClick}
          className="w-full h-1.5 rounded-full bg-white/20 cursor-pointer overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-white transition-[width] duration-150"
            style={{ width: `${Math.min(100, progress * 100)}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] font-mono text-zinc-300/80">
          <span>{formatDurationMs(positionMs)}</span>
          <span>{formatDurationMs(durationMs)}</span>
        </div>
      </div>

      {/* Clean Minimal Transport Row */}
      <div className="w-full flex items-center justify-between px-4 pt-1">
        <button
          onClick={onCycleRepeat}
          className={`p-2 rounded-full transition ${
            repeatMode !== 'off' ? 'text-orange-300' : 'text-zinc-300/70 hover:text-white'
          }`}
        >
          {repeatMode === 'one' ? (
            <Repeat1 className="w-4.5 h-4.5" />
          ) : (
            <Repeat className="w-4.5 h-4.5" />
          )}
        </button>

        <div className="flex items-center gap-6">
          <button
            onClick={() => void scApi.prevTrack()}
            className="text-zinc-200 hover:text-white active:scale-90 transition"
          >
            <SkipBack className="w-5 h-5" />
          </button>

          <button
            onClick={onTogglePlay}
            className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white flex items-center justify-center transition active:scale-95"
          >
            {isBuffering ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>

          <button
            onClick={() => void scApi.nextTrack()}
            className="text-zinc-200 hover:text-white active:scale-90 transition"
          >
            <SkipForward className="w-5 h-5" />
          </button>
        </div>

        <button
          onClick={() => (onToggleLike ? onToggleLike(track) : void scApi.toggleLike(track))}
          className={`p-2 rounded-full transition active:scale-90 ${
            isLiked ? 'text-orange-400' : 'text-zinc-300/70 hover:text-white'
          }`}
        >
          <Heart className={`w-4.5 h-4.5 ${isLiked ? 'fill-current' : ''}`} />
        </button>
      </div>
    </div>
  );

  return (
    <div
      data-force-dark="true"
      className="fixed inset-0 z-50 bg-[#080d18] text-white flex flex-col justify-between overflow-hidden select-none animate-view-enter"
    >
      {/* Apple Music Real WebGL2 `32x32` Cover-Fluid Living Light Shader (`4 KB` VRAM, 0 extra FBOs) */}
      <LivingLightCanvas
        artworkUrl={cover}
        trackId={track.id}
        isPlaying={isPlaying}
        enabled={liquidGlassEnabled}
      />

      {/* TOP FRAMELESS HEADER: Collapse + `[Player | Lyrics | Up Next · N]` + Karaoke Pills + Window Controls */}
      <header
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          if (
            !(e.target instanceof Element) ||
            e.target.closest('button, input, [data-no-drag]')
          ) {
            return;
          }
          void scApi.winDrag();
        }}
        className="relative z-10 h-16 px-6 flex items-center justify-between gap-4 shrink-0"
      >
        <div
          data-no-drag="true"
          onMouseDown={(e) => e.stopPropagation()}
          className="flex items-center gap-2.5 flex-wrap"
        >
          {/* Collapse Down Button (`⌄`) */}
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/[0.09] hover:bg-white/18 border border-white/15 flex items-center justify-center text-zinc-200 hover:text-white transition"
            title="Thu về giao diện chính (Esc)"
          >
            <ChevronDown className="w-4.5 h-4.5" />
          </button>

          {/* 3-Tab Pill Capsule (`[Player | Lyrics | Up Next · N]`) */}
          <div className="inline-flex items-center p-1 rounded-full bg-white/[0.08] backdrop-blur-xl border border-white/15">
            {[
              { id: 'player' as const, label: 'Player' },
              { id: 'lyrics' as const, label: 'Lyrics' },
              { id: 'queue' as const, label: `Up Next · ${queue.length}` },
            ].map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id)}
                  className={`px-3.5 py-1 rounded-full text-xs font-bold transition ${
                    active
                      ? 'bg-white/20 text-white shadow'
                      : 'text-zinc-300/80 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Karaoke Source & Offset Controls when on Lyrics Tab (`preview-lyrics.png`) */}
          {tab === 'lyrics' && (
            <>
              <span className="px-3 py-1.5 rounded-full bg-white/[0.12] border border-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                {lyrics?.has_word_karaoke ? 'Karaoke' : 'Synced'}
              </span>

              {lyrics && lyrics.synced.length > 0 && (
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white/[0.08] border border-white/15 text-xs font-mono">
                  <button
                    onClick={() => void shiftLyricsOffset(-250)}
                    className="w-5 h-5 rounded-full hover:bg-white/15 flex items-center justify-center"
                    title="Chỉnh lời sớm hơn 0.25s"
                  >
                    -
                  </button>
                  <button
                    onClick={() => void shiftLyricsOffset(0, true)}
                    className="px-1.5 font-bold text-white"
                    title="Bấm để reset về 0.0s"
                  >
                    {lyrics.offset_ms >= 0 ? '+' : ''}
                    {(lyrics.offset_ms / 1000).toFixed(1)}s
                  </button>
                  <button
                    onClick={() => void shiftLyricsOffset(250)}
                    className="w-5 h-5 rounded-full hover:bg-white/15 flex items-center justify-center"
                    title="Chỉnh lời trễ hơn 0.25s"
                  >
                    +
                  </button>
                </div>
              )}
            </>
          )}

          {/* Vinyl Disc / Clean Cover Toggle + Add to Playlist + Miniplayer */}
          <button
            onClick={() => setShowVinyl((v) => !v)}
            className={`p-2 rounded-full border transition ${
              showVinyl
                ? 'bg-orange-500/25 border-orange-400/50 text-orange-200'
                : 'bg-white/[0.06] border-white/12 text-zinc-300 hover:text-white'
            }`}
            title="Chuyển đổi Đĩa than xoay / Bìa vuông chuẩn Apple Music"
          >
            <Disc3 className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => onOpenTrackMenu(track)}
            className="p-2 rounded-full bg-white/[0.06] hover:bg-white/15 border border-white/12 text-zinc-300 hover:text-white transition"
            title="Thêm bài này vào Playlist"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            onClick={() => void scApi.winOpenMiniPlayer()}
            className="p-2 rounded-full bg-white/[0.06] hover:bg-white/15 border border-white/12 text-zinc-300 hover:text-white transition"
            title="Mở Floating Miniplayer"
          >
            <PictureInPicture2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Window Controls */}
        <div
          data-no-drag="true"
          onMouseDown={(e) => e.stopPropagation()}
          className="flex items-center gap-1"
        >
          <button
            onClick={() => void scApi.winMinimize()}
            className="w-8 h-8 rounded-full hover:bg-white/12 flex items-center justify-center text-zinc-300 hover:text-white transition"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void scApi.winToggleMaximize()}
            className="w-8 h-8 rounded-full hover:bg-white/12 flex items-center justify-center text-zinc-300 hover:text-white transition"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            onClick={() => void scApi.winClose()}
            className="w-8 h-8 rounded-full hover:bg-red-500/80 flex items-center justify-center text-zinc-300 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* MAIN STAGE BODY */}
      <div className="relative z-10 flex-1 min-h-0 flex items-center justify-center px-8 pb-8">
        {/* MODE 1: COVER FOCUS PLAYER (`preview-nowplaying.png`) */}
        {tab === 'player' && (
          <div className="w-full max-w-md flex flex-col items-center text-center space-y-5 my-auto">
            {showVinyl ? (
              <VinylArtwork
                artworkUrl={cover}
                isPlaying={isPlaying}
                size="lg"
                onClick={onTogglePlay}
              />
            ) : (
              <div
                onClick={onTogglePlay}
                className="relative w-80 h-80 md:w-88 md:h-88 rounded-[28px] overflow-hidden shadow-[0_32px_90px_rgba(0,0,0,0.7)] border border-white/18 cursor-pointer group"
              >
                <img
                  src={cover}
                  alt=""
                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-500"
                />
              </div>
            )}

            <div className="w-full space-y-1 pt-1">
              <h1 className="text-xl md:text-2xl font-extrabold text-white truncate">
                {track.title}
              </h1>
              <p className="text-sm text-zinc-300/90 truncate">{track.user.username}</p>
            </div>

            {/* Scrubber + A-B Loop Overlay + Centered Quality / PREVIEW 30S Badge */}
            <div className="w-full space-y-2">
              <div
                onClick={seekByClick}
                onContextMenu={(e) => e.preventDefault()}
                title="Click chuột trái để tua"
                className="relative w-full h-1.5 rounded-full bg-white/20 cursor-pointer overflow-hidden"
              >
                {durationMs > 0 && abLoopA != null && abLoopB != null && (
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 bg-orange-400/45"
                    style={{
                      left: `${Math.min(100, (Math.min(abLoopA, abLoopB) / durationMs) * 100)}%`,
                      width: `${Math.min(100, (Math.abs(abLoopB - abLoopA) / durationMs) * 100)}%`,
                    }}
                  />
                )}
                <div
                  className="h-full rounded-full bg-white transition-[width] duration-150"
                  style={{ width: `${Math.min(100, progress * 100)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs font-mono text-zinc-300/85">
                <span>{formatDurationMs(positionMs)}</span>
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${
                    qualityLabel.includes('PREVIEW')
                      ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                      : 'bg-white/12 border-white/15 text-zinc-100'
                  }`}
                >
                  {qualityLabel}
                </span>
                <span>{formatDurationMs(durationMs)}</span>
              </div>
            </div>

            {/* Centered Transport Controls */}
            <div className="w-full flex items-center justify-between px-4">
              <button
                onClick={onCycleRepeat}
                className={`p-2 rounded-full transition ${
                  repeatMode !== 'off' ? 'text-orange-300' : 'text-zinc-300/75 hover:text-white'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="w-5 h-5" />
                ) : (
                  <Repeat className="w-5 h-5" />
                )}
              </button>

              <div className="flex items-center gap-7">
                <button
                  onClick={() => void scApi.prevTrack()}
                  className="text-zinc-200 hover:text-white active:scale-90 transition"
                >
                  <SkipBack className="w-5.5 h-5.5" />
                </button>
                <button
                  onClick={onTogglePlay}
                  className="w-13 h-13 rounded-full bg-white text-zinc-950 hover:scale-105 active:scale-95 flex items-center justify-center shadow-[0_0_30px_rgba(255,255,255,0.4)] transition"
                >
                  {isBuffering ? (
                    <Loader2 className="w-5 h-5 animate-spin text-orange-600" />
                  ) : isPlaying ? (
                    <Pause className="w-5.5 h-5.5 fill-current" />
                  ) : (
                    <Play className="w-5.5 h-5.5 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  onClick={() => void scApi.nextTrack()}
                  className="text-zinc-200 hover:text-white active:scale-90 transition"
                >
                  <SkipForward className="w-5.5 h-5.5" />
                </button>
              </div>

              <button
                onClick={() => (onToggleLike ? onToggleLike(track) : void scApi.toggleLike(track))}
                className={`p-2 rounded-full transition active:scale-90 ${
                  isLiked ? 'text-orange-400' : 'text-zinc-300/75 hover:text-white'
                }`}
              >
                <Heart className={`w-5 h-5 ${isLiked ? 'fill-current' : ''}`} />
              </button>
            </div>

            {/* Bottom Minimal Wide Volume Bar (`preview-nowplaying.png`) */}
            <div className="w-full flex items-center gap-3 px-2 pt-1">
              <VolumeX
                onClick={() => onChangeVolume(0)}
                className="w-4 h-4 text-zinc-400 hover:text-white cursor-pointer shrink-0"
              />
              <div className="group relative flex-1 h-5 flex items-center">
                <div className="pointer-events-none absolute inset-x-0 h-1.5 rounded-full bg-white/20 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-white"
                    style={{ width: `${Math.min(100, (volume / 1.25) * 100)}%` }}
                  />
                </div>
                <div
                  style={{
                    left: `calc(${Math.min(100, (volume / 1.25) * 100)}% - 6px)`,
                  }}
                  className="pointer-events-none absolute w-3 h-3 rounded-full bg-white shadow scale-0 group-hover:scale-100 transition-transform"
                />
                <input
                  type="range"
                  min={0}
                  max={1.25}
                  step={0.01}
                  value={volume}
                  onChange={(e) => onChangeVolume(Number(e.target.value))}
                  className="relative z-10 w-full opacity-0 h-5 cursor-pointer"
                />
              </div>
              <Volume2
                onClick={() => onChangeVolume(1.0)}
                className="w-4 h-4 text-zinc-400 hover:text-white cursor-pointer shrink-0"
              />
            </div>
          </div>
        )}

        {/* MODE 2: BORDERLESS APPLE MUSIC KARAOKE LYRICS (`preview-lyrics.png`) */}
        {tab === 'lyrics' && (
          <div className="w-full max-w-6xl h-full flex flex-col lg:flex-row items-center justify-center gap-12 min-h-0">
            {renderLeftCoverColumn()}

            <div
              ref={lyricsScrollRef}
              className="flex-1 h-full overflow-y-auto px-4 py-20 space-y-6 scroll-smooth"
            >
              {loadingLyrics ? (
                <div className="h-full flex flex-col items-center justify-center gap-3 text-zinc-300">
                  <Loader2 className="w-7 h-7 animate-spin text-white" />
                  <span className="text-sm font-semibold">
                    Đang tải lời Karaoke đồng bộ (LRCLib · NetEase · Lyrist)...
                  </span>
                </div>
              ) : lyrics?.instrumental ? (
                <div className="h-full flex items-center justify-center text-2xl font-extrabold text-white/70">
                  ♪ Bản nhạc không lời (Instrumental) ♪
                </div>
              ) : lyrics && lyrics.synced.length > 0 ? (
                lyrics.synced.map((line, idx) => {
                  const isActive = idx === activeLineIndex;
                  const dist = activeLineIndex >= 0 ? Math.abs(idx - activeLineIndex) : 0;
                  // Pure-CPU distance opacity falloff (zero per-line GPU CSS blur)
                  const opacityCls = isActive
                    ? 'opacity-100 scale-[1.025]'
                    : dist === 1
                    ? 'opacity-52'
                    : dist === 2
                    ? 'opacity-32'
                    : 'opacity-18';

                  return (
                    <div
                      key={`${line.time_ms}-${idx}`}
                      ref={isActive ? activeLineElRef : null}
                      onClick={() =>
                        void scApi.seekMs(Math.max(0, line.time_ms + (lyrics.offset_ms ?? 0)))
                      }
                      className={`origin-left cursor-pointer transition-all duration-300 hover:opacity-95 text-2xl md:text-4xl font-extrabold leading-snug ${opacityCls}`}
                    >
                      {isActive && line.words.length > 0 ? (
                        <span>
                          {line.words.map((w, wIdx) => {
                            const lit = effectivePosMs >= w.start_ms;
                            return (
                              <span
                                key={wIdx}
                                className={`transition-colors duration-150 ${
                                  lit
                                    ? 'text-white drop-shadow-[0_0_16px_rgba(255,255,255,0.45)]'
                                    : 'text-white/40'
                                }`}
                              >
                                {w.text}
                              </span>
                            );
                          })}
                        </span>
                      ) : (
                        <span className="text-white">{line.text}</span>
                      )}
                    </div>
                  );
                })
              ) : lyrics?.plain ? (
                <div className="whitespace-pre-wrap text-xl md:text-2xl font-bold text-white/85 leading-relaxed">
                  {lyrics.plain}
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center gap-2 text-white/60 px-6">
                  <div className="text-lg font-extrabold text-white/85">
                    Chưa có lời Karaoke cho bản thu này
                  </div>
                  <p className="text-xs max-w-md">
                    Các bản Nonstop / DJ Set / Underground Remix riêng trên SoundCloud có thể chưa được đăng tải lời lên LRCLib hoặc NetEase.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODE 3: UP NEXT QUEUE & TIMED COMMENTS (`preview-queue.png`) */}
        {tab === 'queue' && (
          <div className="w-full max-w-6xl h-full flex flex-col lg:flex-row items-center justify-center gap-12 min-h-0">
            {renderLeftCoverColumn()}

            <div className="flex-1 h-full max-h-[580px] w-full rounded-[28px] bg-black/35 backdrop-blur-2xl border border-white/15 p-6 flex flex-col min-h-0 shadow-2xl">
              <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/10 shrink-0">
                <div className="flex items-baseline gap-3">
                  <h2 className="text-xl font-extrabold text-white">Up Next</h2>
                  <span className="text-xs text-zinc-300/80">
                    {queue.length} tracks in queue
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void scApi.toggleShuffle()}
                    className={`px-3 py-1 rounded-full text-xs font-bold border transition inline-flex items-center gap-1.5 ${
                      shuffle
                        ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                        : 'bg-white/[0.07] border-white/15 text-zinc-300'
                    }`}
                  >
                    <Shuffle className="w-3 h-3" />
                    AutoMix · Station
                  </button>
                  <button
                    onClick={() =>
                      setQueueSubTab((prev) => (prev === 'upnext' ? 'comments' : 'upnext'))
                    }
                    className="px-3 py-1 rounded-full bg-white/[0.07] hover:bg-white/15 border border-white/15 text-xs font-bold text-zinc-200 transition"
                  >
                    {queueSubTab === 'upnext'
                      ? `Comments (${comments.length})`
                      : `Queue (${queue.length})`}
                  </button>
                </div>
              </div>

              {queueSubTab === 'upnext' ? (
                <div className="flex-1 overflow-y-auto pt-3 space-y-2 pr-1">
                  {queue.map((qt, idx) => {
                    const active = idx === queueIndex;
                    return (
                      <div
                        key={`${qt.id}-${idx}`}
                        onClick={() => {
                          if (queue.length > 0) {
                            void scApi.playQueueIndex(idx);
                          } else {
                            onPlayFromQueue(qt, queue);
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          onOpenTrackMenu(qt);
                        }}
                        className={`flex items-center justify-between gap-3 p-3 rounded-2xl border cursor-pointer transition ${
                          active
                            ? 'bg-white/[0.13] border-white/25 shadow-lg'
                            : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.07]'
                        }`}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <img
                            src={highResArt(qt)}
                            alt=""
                            className="w-11 h-11 rounded-xl object-cover shrink-0 border border-white/10"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-white truncate">
                              {qt.title}
                            </div>
                            <div className="text-xs text-zinc-300/75 truncate">
                              {qt.user.username}
                              {qt.genre ? ` · ${qt.genre}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          {active && (
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/25 border border-emerald-400/40 text-[10px] font-mono font-extrabold text-emerald-300">
                              PLAYING
                            </span>
                          )}
                          <span className="text-xs font-mono text-zinc-300/80">
                            {formatDurationMs(qt.duration)}
                          </span>
                          {!active && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                void scApi.removeFromQueue(idx);
                              }}
                              className="p-1 text-zinc-400 hover:text-red-300"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto pt-3 space-y-2 pr-1">
                  {comments.length > 0 ? (
                    comments.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => c.timestamp != null && void scApi.seekMs(c.timestamp)}
                        className="p-3 rounded-2xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 cursor-pointer flex items-start gap-3"
                      >
                        <img
                          src={c.user.avatar_url || highResArt(null)}
                          alt=""
                          className="w-8 h-8 rounded-full object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-white">{c.user.username}</span>
                            {c.timestamp != null && (
                              <span className="font-mono text-orange-300">
                                {formatDurationMs(c.timestamp)}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-200 mt-0.5">{c.body}</p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-zinc-400 text-center py-12">
                      Chưa có bình luận theo mốc thời gian cho bài nhạc này.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
