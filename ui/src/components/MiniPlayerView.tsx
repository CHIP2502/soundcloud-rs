import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Heart,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { highResArt, scApi } from '../api';
import type { FullStateSync, WaveformBars } from '../types';
import { WaveformCanvas } from './WaveformCanvas';

export const MiniPlayerView: React.FC = () => {
  const [sync, setSync] = useState<FullStateSync | null>(null);
  const [waveform, setWaveform] = useState<WaveformBars | null>(null);
  const [shadeMode, setShadeMode] = useState(false);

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
    const timer = setInterval(poll, 280);
    return () => {
      active = false;
      clearInterval(timer);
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

  const toggleShade = () => {
    const next = !shadeMode;
    setShadeMode(next);
    void scApi.winSetMiniShade(next);
  };

  const progress =
    sync && sync.playback.duration_ms > 0
      ? sync.playback.position_ms / sync.playback.duration_ms
      : 0;

  const isLiked = current ? sync?.liked_ids.includes(current.id) ?? false : false;
  const isPlaying = Boolean(sync?.playback.is_playing);

  // MODE B: Ultra-Slim Single-Row Winamp Windowshade Strip (`380 x 56`)
  if (shadeMode) {
    return (
      <div
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          if (!(e.target instanceof Element) || e.target.closest('button, [data-no-drag]')) {
            return;
          }
          void scApi.winDrag();
        }}
        className="relative w-screen h-screen bg-[#0c0f17] border border-white/18 rounded-full px-2.5 flex items-center justify-between gap-2 overflow-hidden select-none cursor-move"
      >
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={highResArt(current)}
            alt=""
            className="w-8 h-8 rounded-full object-cover border border-white/15 shrink-0 pointer-events-none"
          />
          <div className="min-w-0">
            <div className="text-[11px] font-extrabold text-white truncate max-w-[140px]">
              {current ? current.title : 'SoundCloud RS'}
            </div>
            <div className="text-[9px] text-zinc-400 truncate max-w-[140px]">
              {current ? current.user.username : 'Windowshade'}
            </div>
          </div>
        </div>

        <div
          data-no-drag="true"
          onMouseDown={(e) => e.stopPropagation()}
          className="flex items-center gap-1 shrink-0"
        >
          <button
            onClick={() => void scApi.prevTrack()}
            className="p-1 text-zinc-300 hover:text-white"
          >
            <SkipBack className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            onClick={() => void scApi.togglePlay()}
            className="w-7 h-7 rounded-full bg-orange-500 text-white flex items-center justify-center shadow"
          >
            {isPlaying ? (
              <Pause className="w-3 h-3 fill-current" />
            ) : (
              <Play className="w-3 h-3 fill-current ml-0.5" />
            )}
          </button>
          <button
            onClick={() => void scApi.nextTrack()}
            className="p-1 text-zinc-300 hover:text-white"
          >
            <SkipForward className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            onClick={toggleShade}
            className="p-1 text-zinc-400 hover:text-orange-300"
            title="Mở rộng thẻ Miniplayer"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void scApi.winExpandMain()}
            className="p-1 text-zinc-400 hover:text-white"
            title="Mở cửa sổ chính"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>

        {/* Bottom hairline progress */}
        <div className="pointer-events-none absolute bottom-0 inset-x-4 h-[2px] bg-white/10">
          <div
            className="h-full bg-orange-500"
            style={{ width: `${Math.min(100, progress * 100)}%` }}
          />
        </div>
      </div>
    );
  }

  // MODE A: Compact Liquid Glass Card (`380 x 134`)
  return (
    <div
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        if (
          !(e.target instanceof Element) ||
          e.target.closest('button, canvas, [data-no-drag]')
        ) {
          return;
        }
        void scApi.winDrag();
      }}
      className="relative w-screen h-screen bg-[#0e111a] border border-white/16 rounded-[22px] px-3.5 py-2.5 flex items-center gap-3 shadow-2xl overflow-hidden cursor-move select-none"
    >
      {current && (
        <img
          src={highResArt(current)}
          alt=""
          className="pointer-events-none absolute -right-6 -top-6 w-36 h-36 object-cover blur-2xl opacity-25"
        />
      )}

      <img
        src={highResArt(current)}
        alt=""
        className="relative z-10 w-18 h-18 rounded-xl object-cover border border-white/15 shrink-0 shadow-md pointer-events-none"
      />

      <div className="relative z-10 flex-1 min-w-0 flex flex-col justify-between h-full py-0.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-white truncate">
              {current ? current.title : 'SoundCloud RS — Miniplayer'}
            </div>
            <div className="text-[11px] text-zinc-400 truncate">
              {current ? current.user.username : 'Chọn một bài nhạc để phát'}
            </div>
          </div>
          <div
            data-no-drag="true"
            onMouseDown={(e) => e.stopPropagation()}
            className="flex items-center gap-0.5 shrink-0"
          >
            <button
              onClick={toggleShade}
              className="p-1 rounded-md text-zinc-400 hover:text-orange-300 hover:bg-white/10 transition"
              title="Thu gọn thành thanh mảnh Windowshade"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => void scApi.winExpandMain()}
              className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-white/10 transition"
              title="Khôi phục cửa sổ chính"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => void scApi.winClose()}
              className="p-1 rounded-md text-zinc-400 hover:text-red-400 hover:bg-white/10 transition"
              title="Ẩn xuống System Tray"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <WaveformCanvas
          samples={waveform?.samples ?? []}
          progressRatio={progress}
          durationMs={sync?.playback.duration_ms ?? 0}
          height={24}
          onSeekRatio={(r) => {
            if (sync?.playback.duration_ms) {
              void scApi.seekMs(r * sync.playback.duration_ms);
            }
          }}
        />

        <div
          data-no-drag="true"
          onMouseDown={(e) => e.stopPropagation()}
          className="flex items-center justify-between"
        >
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void scApi.prevTrack()}
              className="p-1 text-zinc-300 hover:text-white transition"
            >
              <SkipBack className="w-3.5 h-3.5 fill-current" />
            </button>
            <button
              onClick={() => void scApi.togglePlay()}
              className="w-7 h-7 rounded-full bg-orange-500 hover:bg-orange-400 text-white flex items-center justify-center shadow transition"
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </button>
            <button
              onClick={() => void scApi.nextTrack()}
              className="p-1 text-zinc-300 hover:text-white transition"
            >
              <SkipForward className="w-3.5 h-3.5 fill-current" />
            </button>
          </div>

          {current && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => void scApi.toggleLike(current)}
                className={`p-1 rounded transition ${
                  isLiked ? 'text-orange-500' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-current' : ''}`} />
              </button>
              <button
                onClick={() => void scApi.downloadTrack(current)}
                className="p-1 rounded text-zinc-400 hover:text-orange-400 transition"
                title="Tải bài này về máy"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
