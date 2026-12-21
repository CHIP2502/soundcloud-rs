import React, { useEffect } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { formatDurationMs, scApi } from '../api';

interface QuickAudioPopoverProps {
  open: boolean;
  eqGains: number[];
  speed: number;
  sleepRemainingSec?: number | null;
  abLoopA?: number | null;
  abLoopB?: number | null;
  positionMs: number;
  onClose: () => void;
  onOpenFullEq: () => void;
  onOpenBookmarks: () => void;
  onNotify: (msg: string) => void;
}

const QUICK_EQ_PRESETS: Array<{ label: string; gains: number[] }> = [
  { label: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { label: 'Bass', gains: [6.5, 5.5, 4.0, 1.5, 0, -0.5, 0, 1.0, 1.5, 2.0] },
  { label: 'Vocal', gains: [-1.5, -1.0, 0, 2.0, 4.2, 4.5, 3.0, 1.5, 0.5, 0] },
  { label: 'Electronic', gains: [5.5, 4.5, 1.5, 0, -1.0, 1.0, 2.5, 4.0, 5.0, 5.5] },
  { label: 'Night', gains: [3.5, 2.5, 1.0, 0, -1.5, -2.0, -2.5, -3.0, -3.5, -4.0] },
];

export const QuickAudioPopover: React.FC<QuickAudioPopoverProps> = ({
  open,
  eqGains,
  speed,
  sleepRemainingSec,
  abLoopA,
  abLoopB,
  positionMs,
  onClose,
  onOpenFullEq,
  onOpenBookmarks,
  onNotify,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isPresetActive = (gains: number[]) =>
    gains.every((g, idx) => Math.abs((eqGains[idx] ?? 0) - g) < 0.35);

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-40"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-view-enter fixed bottom-24 right-6 z-50 w-84 rounded-[26px] bg-[#10141e]/95 backdrop-blur-3xl border border-white/[0.16] shadow-[0_28px_80px_rgba(0,0,0,0.85)] p-5 space-y-4"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-white tracking-tight">
            Quick Audio Controls
          </h3>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/[0.07] hover:bg-white/15 flex items-center justify-center text-zinc-300 hover:text-white transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 10-Band Equalizer Quick Presets */}
        <div className="space-y-2 pt-1 border-t border-white/[0.07]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-zinc-200">10-Band Equalizer</span>
            <span className="text-[10px] font-mono text-orange-300">RBJ Biquad</span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {QUICK_EQ_PRESETS.map((p) => {
              const active = isPresetActive(p.gains);
              return (
                <button
                  key={p.label}
                  onClick={() => void scApi.setEq(p.gains)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                    active
                      ? 'bg-orange-500 text-white shadow-md shadow-orange-500/30'
                      : 'bg-white/[0.06] hover:bg-white/12 text-zinc-300 border border-white/[0.08]'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Playback Speed */}
        <div className="space-y-2 pt-3 border-t border-white/[0.07]">
          <span className="text-xs font-bold text-zinc-200 block">
            Playback Speed (Slowed / Nightcore)
          </span>
          <div className="grid grid-cols-4 gap-1.5">
            {[0.75, 1.0, 1.25, 1.5].map((spd) => {
              const active = Math.abs(speed - spd) < 0.02;
              return (
                <button
                  key={spd}
                  onClick={() => void scApi.setSpeed(spd)}
                  className={`py-1.5 rounded-full text-[11px] font-mono font-bold transition ${
                    active
                      ? 'bg-orange-500 text-white shadow-md shadow-orange-500/30'
                      : 'bg-white/[0.06] hover:bg-white/12 text-zinc-300 border border-white/[0.08]'
                  }`}
                >
                  {spd.toFixed(2)}x
                </button>
              );
            })}
          </div>
        </div>

        {/* Sleep Timer */}
        <div className="space-y-2 pt-3 border-t border-white/[0.07]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-zinc-200">Sleep Timer</span>
            {sleepRemainingSec != null && (
              <span className="text-[11px] font-mono font-bold text-emerald-400">
                Pauses in {formatDurationMs(sleepRemainingSec * 1000)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => void scApi.setSleepTimer(null)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                sleepRemainingSec == null
                  ? 'bg-orange-500 text-white'
                  : 'bg-white/[0.06] hover:bg-white/12 text-zinc-300 border border-white/[0.08]'
              }`}
            >
              Off
            </button>
            {[15, 30, 45, 60].map((m) => (
              <button
                key={m}
                onClick={() => {
                  void scApi.setSleepTimer(m);
                  onNotify(`Hẹn giờ dừng nhạc sau ${m} phút`);
                }}
                className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/[0.06] hover:bg-orange-500/25 text-zinc-200 border border-white/[0.08] transition"
              >
                {m}m
              </button>
            ))}
          </div>
        </div>

        {/* Bottom Actions: A-B Loop & Full Equalizer */}
        <div className="pt-3 border-t border-white/[0.07] grid grid-cols-2 gap-2">
          <button
            onClick={() => {
              if (abLoopA == null) {
                void scApi.setAbLoop(positionMs, null);
                onNotify(`Đã đặt điểm A (${formatDurationMs(positionMs)})`);
              } else if (abLoopB == null) {
                void scApi.setAbLoop(abLoopA, positionMs);
                onNotify(`Đã bật lặp A–B!`);
              } else {
                onClose();
                onOpenBookmarks();
              }
            }}
            className={`py-2 rounded-2xl text-xs font-bold border transition ${
              abLoopA != null
                ? 'bg-orange-500/20 border-orange-500/50 text-orange-200'
                : 'bg-white/[0.05] hover:bg-white/10 border-white/10 text-zinc-200'
            }`}
          >
            {abLoopA == null
              ? 'A–B Loop'
              : abLoopB == null
              ? `Đặt B (A=${formatDurationMs(abLoopA)})`
              : 'Đang lặp A–B'}
          </button>

          <button
            onClick={() => {
              onClose();
              onOpenFullEq();
            }}
            className="py-2 rounded-2xl text-xs font-bold bg-orange-500/18 hover:bg-orange-500/28 border border-orange-500/40 text-orange-200 flex items-center justify-center gap-1 transition"
          >
            Full Equalizer <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
