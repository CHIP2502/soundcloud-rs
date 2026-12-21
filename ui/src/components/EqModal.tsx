import React, { useEffect, useRef } from 'react';
import { RotateCcw, Sliders, X } from 'lucide-react';

const BAND_LABELS = ['31', '62', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'];

const PRESETS: Array<{ name: string; gains: number[] }> = [
  { name: 'Flat (Gốc)', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Bass / Phonk', gains: [6.5, 5.5, 3.5, 1.0, -0.5, 0.0, 1.5, 2.5, 3.0, 2.0] },
  { name: 'Electronic / EDM', gains: [5.0, 4.0, 1.5, 0.0, -1.5, 0.5, 2.0, 3.5, 4.5, 4.0] },
  { name: 'Vocal Clarity', gains: [-2.0, -1.5, 0.0, 2.0, 4.0, 4.5, 3.0, 1.5, 0.5, 0.0] },
  { name: 'Warm Lo-Fi', gains: [3.5, 4.0, 2.5, 1.0, 0.0, -1.0, -2.0, -3.0, -4.0, -5.0] },
];

interface EqModalProps {
  open: boolean;
  gains: number[];
  speed: number;
  onClose: () => void;
  onChangeGains: (next: number[]) => void;
  onChangeSpeed: (speed: number) => void;
}

export const EqModal: React.FC<EqModalProps> = ({
  open,
  gains,
  speed,
  onClose,
  onChangeGains,
  onChangeSpeed,
}) => {
  const faderRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const safeGains = gains.length === 10 ? gains : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

  const updateBandByY = (idx: number, clientY: number) => {
    const el = faderRefs.current[idx];
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const snapped = Math.round((-12 + ratio * 24) * 2) / 2;
    const next = [...safeGains];
    next[idx] = Math.max(-12, Math.min(12, snapped));
    onChangeGains(next);
  };

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl rounded-2xl bg-[#13161f] border border-white/10 shadow-2xl p-5 space-y-5"
      >
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-orange-400" />
            <h3 className="text-sm font-semibold text-white">
              10-Band Biquad Equalizer & Speed / Pitch DSP
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.name}
              onClick={() => onChangeGains([...p.gains])}
              className="px-2.5 py-1 rounded-lg bg-zinc-800/90 hover:bg-orange-500/20 border border-white/10 hover:border-orange-500/40 text-xs text-zinc-200 transition"
            >
              {p.name}
            </button>
          ))}
          <button
            onClick={() => {
              onChangeGains([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
              onChangeSpeed(1.0);
            }}
            className="ml-auto px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs text-zinc-400 flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>

        {/* 10 pointer-captured vertical faders */}
        <div className="grid grid-cols-10 gap-2 pt-2 pb-1 px-2 bg-zinc-950/60 rounded-xl border border-white/5 select-none">
          {safeGains.map((g, idx) => {
            const ratio = Math.max(0, Math.min(1, (g + 12) / 24));
            const thumbPct = ratio * 100;
            return (
              <div key={idx} className="flex flex-col items-center gap-2 py-2">
                <span className="text-[10px] font-mono text-orange-300">
                  {g > 0 ? `+${g.toFixed(1)}` : g.toFixed(1)}
                </span>
                <div
                  ref={(el) => {
                    faderRefs.current[idx] = el;
                  }}
                  onDoubleClick={() => {
                    const next = [...safeGains];
                    next[idx] = 0;
                    onChangeGains(next);
                  }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    updateBandByY(idx, e.clientY);
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons === 1) updateBandByY(idx, e.clientY);
                  }}
                  className="relative w-6 h-26 flex items-center justify-center cursor-ns-resize touch-none"
                >
                  <div className="relative w-1.5 h-full rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="absolute inset-x-0 bg-orange-500 rounded-full"
                      style={{
                        bottom: `${Math.min(50, thumbPct)}%`,
                        height: `${Math.abs(thumbPct - 50)}%`,
                      }}
                    />
                  </div>
                  <div
                    style={{ bottom: `calc(${thumbPct}% - 7px)` }}
                    className="pointer-events-none absolute w-3.5 h-3.5 rounded-full bg-white border-2 border-orange-500 shadow"
                  />
                </div>
                <span className="text-[10px] font-mono text-zinc-400">
                  {BAND_LABELS[idx]}
                </span>
              </div>
            );
          })}
        </div>

        {/* Speed / Pitch Controls (Slowed / Normal / Nightcore) */}
        <div className="bg-zinc-950/60 rounded-xl p-3.5 border border-white/5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-300">
              Tốc độ & Cao độ (Realtime Speed / Pitch)
            </span>
            <div className="flex items-center gap-1.5">
              {[
                { label: 'Slowed 0.85x', val: 0.85 },
                { label: '1.0x', val: 1.0 },
                { label: 'Sped Up 1.18x', val: 1.18 },
                { label: '1.5x', val: 1.5 },
              ].map((item) => (
                <button
                  key={item.label}
                  onClick={() => onChangeSpeed(item.val)}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono border transition ${
                    Math.abs(speed - item.val) < 0.02
                      ? 'bg-orange-500/25 border-orange-500 text-orange-300'
                      : 'bg-zinc-900 border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <input
            type="range"
            min={0.5}
            max={2.0}
            step={0.01}
            value={speed}
            onChange={(e) => onChangeSpeed(Number(e.target.value))}
            className="w-full accent-orange-500 h-1.5 cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
};
