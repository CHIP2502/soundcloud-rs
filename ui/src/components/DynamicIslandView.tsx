import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  Heart,
  Loader2,
  Maximize2,
  Pause,
  Pin,
  Play,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { formatDurationMs, highResArt, scApi } from '../api';
import type { FullStateSync, WaveformBars } from '../types';
import { WaveformCanvas } from './WaveformCanvas';

export const DynamicIslandView: React.FC = () => {
  const [sync, setSync] = useState<FullStateSync | null>(null);
  const [waveform, setWaveform] = useState<WaveformBars | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const collapseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const s = await scApi.syncState();
        if (active) setSync(s);
      } catch {
        // ignore transient errors
      }
    };
    void poll();
    const id = window.setInterval(poll, 200);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const current = sync?.playback.current_track ?? null;

  useEffect(() => {
    if (!current) return;
    void scApi
      .getWaveform(current.id, current.waveform_url)
      .then(setWaveform)
      .catch(() => {});
  }, [current?.id]);

  const setIslandState = (nextExpanded: boolean) => {
    if (collapseTimerRef.current) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    setExpanded(nextExpanded);
    void scApi.winIslandExpand(nextExpanded);
  };

  const handleMouseEnter = () => {
    if (collapseTimerRef.current) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }
    if (!expanded) {
      setIslandState(true);
    }
  };

  const handleMouseLeave = () => {
    if (pinned) return;
    collapseTimerRef.current = window.setTimeout(() => {
      setIslandState(false);
    }, 230);
  };

  // Clicking on the Dynamic Island body / cover art / title restores & focuses the Main App window!
  const handleIslandBodyClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      e.target instanceof Element &&
      e.target.closest('button, canvas, [data-no-open]')
    ) {
      return;
    }
    void scApi.winExpandMain();
  };

  const isPlaying = Boolean(sync?.playback.is_playing);
  const isBuffering = Boolean(sync?.playback.is_buffering);
  const durationMs = sync?.playback.duration_ms ?? current?.duration ?? 0;
  const posMs = sync?.playback.position_ms ?? 0;
  const progress = durationMs > 0 ? Math.min(1, posMs / durationMs) : 0;
  const remainingMs = Math.max(0, durationMs - posMs);

  const isLiked = current ? sync?.liked_ids.includes(current.id) ?? false : false;
  const isDownloaded = current
    ? sync?.downloaded_ids.includes(current.id) ?? false
    : false;

  return (
    <div
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onClick={handleIslandBodyClick}
      title="Bấm vào Dynamic Island để mở cửa sổ SoundCloud RS"
      className="relative w-screen h-screen bg-[#050508] text-white overflow-hidden select-none cursor-pointer"
    >
      {/* Inner specular capsule rim matching Win32 RoundRect silhouette */}
      <div
        className={`pointer-events-none absolute inset-0 border border-white/[0.16] transition-all duration-200 ${
          expanded ? 'rounded-[32px]' : 'rounded-full'
        }`}
      />

      {/* Ambient blurred cover glow inside OLED capsule */}
      {current && (
        <img
          src={highResArt(current)}
          alt=""
          className={`pointer-events-none absolute -right-6 -top-6 w-40 h-40 object-cover blur-2xl transition-opacity duration-500 ${
            expanded ? 'opacity-28' : 'opacity-12'
          }`}
        />
      )}

      {!expanded ? (
        /* COMPACT LOCKED TOP-CENTER PILL (256 x 42) */
        <div className="relative z-10 w-full h-full px-2.5 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div
              style={{ animationPlayState: isPlaying ? 'running' : 'paused' }}
              className={`w-7 h-7 rounded-full overflow-hidden shrink-0 border vinyl-disc ${
                isPlaying
                  ? 'border-orange-500/90 shadow-[0_0_12px_rgba(255,85,0,0.6)]'
                  : 'border-white/20'
              }`}
            >
              <img
                src={highResArt(current)}
                alt=""
                className="w-full h-full object-cover"
              />
            </div>
            <div className="text-[11px] font-semibold text-zinc-100 truncate max-w-[146px]">
              {current ? current.title : 'SoundCloud RS'}
            </div>
          </div>

          <div className="flex items-end gap-[2.5px] h-3.5 pr-1.5 shrink-0">
            {['eq-bar-1', 'eq-bar-2', 'eq-bar-3', 'eq-bar-4', 'eq-bar-5'].map(
              (cls, idx) => (
                <span
                  key={idx}
                  className={`w-[2.5px] rounded-full bg-gradient-to-t from-orange-600 via-orange-400 to-amber-300 ${
                    isPlaying ? `h-3.5 ${cls}` : 'h-1 opacity-45'
                  }`}
                />
              )
            )}
          </div>
        </div>
      ) : (
        /* EXPANDED FIXED TOP-CENTER DYNAMIC ISLAND CAPSULE (448 x 148) */
        <div className="animate-island-reveal relative z-10 w-full h-full px-4 pt-3 pb-3.5 flex flex-col justify-between">
          {/* Row 1: Cover Art + Title/Artist (Click opens Main App!) + Quick Pill Controls */}
          <div className="flex items-center justify-between gap-2.5">
            <div className="group flex items-center gap-2.5 min-w-0 flex-1">
              <div className="relative w-10 h-10 rounded-2xl overflow-hidden border border-white/15 shadow-md shrink-0 group-hover:border-orange-400/70 transition-colors">
                <img
                  src={highResArt(current)}
                  alt=""
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white group-hover:text-orange-300 truncate max-w-[240px] transition-colors">
                  {current ? current.title : 'Chưa chọn bài nhạc'}
                </div>
                <div className="text-[11px] text-zinc-400 truncate max-w-[240px] flex items-center gap-1.5">
                  <span>
                    {current ? current.user.username : 'Bấm để mở SoundCloud RS'}
                  </span>
                  <span className="opacity-0 group-hover:opacity-100 text-[9px] px-1.5 py-0.2 rounded-full bg-orange-500/20 text-orange-300 border border-orange-500/30 transition-opacity">
                    Mở App
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0" data-no-open="true">
              <div className="flex items-end gap-[2px] h-3 mr-1">
                {['eq-bar-1', 'eq-bar-3', 'eq-bar-2', 'eq-bar-4'].map(
                  (cls, idx) => (
                    <span
                      key={idx}
                      className={`w-[2px] rounded-full bg-orange-400 ${
                        isPlaying ? `h-3 ${cls}` : 'h-1 opacity-40'
                      }`}
                    />
                  )
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setPinned((v) => !v);
                }}
                className={`p-1.5 rounded-full transition ${
                  pinned
                    ? 'bg-orange-500/25 text-orange-400'
                    : 'text-zinc-400 hover:text-white hover:bg-white/10'
                }`}
                title={pinned ? 'Bỏ ghim thu gọn tự động' : 'Ghim giữ mở rộng'}
              >
                <Pin className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void scApi.winExpandMain();
                }}
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition"
                title="Mở cửa sổ SoundCloud RS"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void scApi.winClose();
                }}
                className="p-1.5 rounded-full text-zinc-400 hover:text-red-400 hover:bg-white/10 transition"
                title="Ẩn Dynamic Island (Ctrl+Alt+D)"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Row 2: Scrubber Waveform + Elapsed / Remaining Timestamps */}
          <div
            data-no-open="true"
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-2 px-0.5"
          >
            <span className="text-[10px] font-mono text-zinc-400 w-9">
              {formatDurationMs(posMs)}
            </span>
            <div className="flex-1">
              <WaveformCanvas
                samples={waveform?.samples ?? []}
                progressRatio={progress}
                durationMs={durationMs}
                height={22}
                onSeekRatio={(r) => {
                  if (durationMs > 0) {
                    void scApi.seekMs(r * durationMs);
                  }
                }}
              />
            </div>
            <span className="text-[10px] font-mono text-zinc-400 w-10 text-right">
              -{formatDurationMs(remainingMs)}
            </span>
          </div>

          {/* Row 3: Transport Controls + Like + Download */}
          <div
            data-no-open="true"
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between px-3"
          >
            <button
              type="button"
              disabled={!current}
              onClick={() => current && void scApi.toggleLike(current)}
              className={`p-1 rounded-full transition active:scale-90 ${
                isLiked
                  ? 'text-orange-500 animate-heart-pop'
                  : 'text-zinc-400 hover:text-white'
              }`}
              title="Yêu thích"
            >
              <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
            </button>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => void scApi.prevTrack()}
                className="p-1 rounded-full text-zinc-200 hover:text-white active:scale-90 transition"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={() => void scApi.togglePlay()}
                className="w-8 h-8 rounded-full bg-white text-black hover:scale-108 active:scale-95 flex items-center justify-center shadow-[0_0_18px_rgba(255,255,255,0.38)] transition-transform"
              >
                {isBuffering ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-600" />
                ) : isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void scApi.nextTrack()}
                className="p-1 rounded-full text-zinc-200 hover:text-white active:scale-90 transition"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
            </div>

            <button
              type="button"
              disabled={!current}
              onClick={() => current && void scApi.downloadTrack(current)}
              className={`p-1 rounded-full transition active:scale-90 ${
                isDownloaded
                  ? 'text-emerald-400'
                  : 'text-zinc-400 hover:text-orange-400'
              }`}
              title={isDownloaded ? 'Đã tải Offline' : 'Tải về máy'}
            >
              {isDownloaded ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
