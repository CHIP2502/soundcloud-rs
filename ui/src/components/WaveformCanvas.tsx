import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ScComment } from '../types';
import { formatDurationMs } from '../api';

interface WaveformCanvasProps {
  samples: number[];
  progressRatio: number;
  durationMs: number;
  height?: number;
  comments?: ScComment[];
  interactive?: boolean;
  onSeekRatio?: (ratio: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  samples,
  progressRatio,
  durationMs,
  height = 56,
  comments = [],
  interactive = true,
  onSeekRatio,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [hoveredComment, setHoveredComment] = useState<ScComment | null>(null);

  const normalizedSamples = useMemo(() => {
    if (samples && samples.length > 10) return samples;
    return Array.from({ length: 140 }, (_, i) => {
      const wave = Math.sin((i / 140) * Math.PI);
      const pseudo = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
      return Math.max(0.14, Math.min(0.95, 0.25 + pseudo * 0.65 * wave));
    });
  }, [samples]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = container.getBoundingClientRect();
      const w = Math.max(120, rect.width);
      const h = height;

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const barGap = 2;
      const barWidth = 2.4;
      const totalBars = Math.max(24, Math.floor(w / (barWidth + barGap)));
      const midY = h * 0.64;

      for (let i = 0; i < totalBars; i++) {
        const sampleIdx = Math.min(
          normalizedSamples.length - 1,
          Math.floor((i / totalBars) * normalizedSamples.length)
        );
        const amp = normalizedSamples[sampleIdx] ?? 0.3;
        const barRatio = i / totalBars;

        const topH = Math.max(3, amp * (midY - 4));
        const bottomH = Math.max(1.5, amp * (h - midY - 4) * 0.55);
        const x = i * (barWidth + barGap);

        const isPlayed = barRatio <= progressRatio;
        const isHovered =
          hoverRatio !== null &&
          ((barRatio > progressRatio && barRatio <= hoverRatio) ||
            (barRatio <= progressRatio && barRatio >= hoverRatio));

        if (isPlayed) {
          const grad = ctx.createLinearGradient(0, midY - topH, 0, midY);
          grad.addColorStop(0, '#ff7b29');
          grad.addColorStop(1, '#ff4800');
          ctx.fillStyle = grad;
        } else if (isHovered) {
          ctx.fillStyle = 'rgba(255, 130, 60, 0.62)';
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        }

        ctx.beginPath();
        ctx.roundRect(x, midY - topH, barWidth, topH, 1.2);
        ctx.fill();

        // Subtle SoundCloud mirror reflection below baseline
        ctx.fillStyle = isPlayed
          ? 'rgba(255, 85, 0, 0.32)'
          : 'rgba(255, 255, 255, 0.08)';
        ctx.beginPath();
        ctx.roundRect(x, midY + 1.5, barWidth, bottomH, 1);
        ctx.fill();
      }

      if (hoverRatio !== null && interactive) {
        const hx = hoverRatio * w;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.fillRect(hx - 0.5, 2, 1, h - 4);
      }

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [normalizedSamples, progressRatio, hoverRatio, height, interactive]);

  const pinnedComments = useMemo(() => {
    if (!comments.length || durationMs <= 0) return [];
    const buckets = new Set<number>();
    const selected: Array<{ comment: ScComment; leftPct: number }> = [];
    for (const c of comments) {
      if (c.timestamp == null) continue;
      const pct = Math.max(2, Math.min(97, (c.timestamp / durationMs) * 100));
      const bucket = Math.round(pct / 7);
      if (!buckets.has(bucket) && selected.length < 10) {
        buckets.add(bucket);
        selected.push({ comment: c, leftPct: pct });
      }
    }
    return selected;
  }, [comments, durationMs]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || !onSeekRatio || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeekRatio(ratio);
  };

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    setHoverRatio(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
  };

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      onMouseMove={handleMove}
      onMouseLeave={() => {
        setHoverRatio(null);
        setHoveredComment(null);
      }}
      className={`relative w-full ${interactive ? 'cursor-pointer' : ''}`}
      style={{ height }}
    >
      <canvas ref={canvasRef} className="w-full h-full block" />

      {hoverRatio !== null && interactive && durationMs > 0 && (
        <div
          className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded bg-zinc-900/95 border border-white/15 px-1.5 py-0.5 text-[10px] font-mono text-orange-300 shadow-lg z-20"
          style={{ left: `${hoverRatio * 100}%` }}
        >
          {formatDurationMs(hoverRatio * durationMs)}
        </div>
      )}

      {pinnedComments.map(({ comment, leftPct }) => (
        <button
          key={comment.id}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (onSeekRatio && comment.timestamp != null && durationMs > 0) {
              onSeekRatio(comment.timestamp / durationMs);
            }
          }}
          onMouseEnter={() => setHoveredComment(comment)}
          onMouseLeave={() => setHoveredComment(null)}
          style={{ left: `${leftPct}%` }}
          className="absolute bottom-0.5 -translate-x-1/2 w-4 h-4 rounded-full border border-orange-400/90 overflow-hidden bg-zinc-800 hover:scale-125 transition-transform shadow-md z-10"
          title={`${comment.user.username}: ${comment.body}`}
        >
          {comment.user.avatar_url ? (
            <img
              src={comment.user.avatar_url}
              alt=""
              className="w-full h-full object-cover"
            />
          ) : (
            <span className="text-[8px] font-bold text-orange-300">
              {comment.user.username.slice(0, 1).toUpperCase()}
            </span>
          )}
        </button>
      ))}

      {hoveredComment && (
        <div className="pointer-events-none absolute -top-11 left-1/2 -translate-x-1/2 max-w-xs truncate rounded-lg bg-zinc-900/95 border border-orange-500/40 px-2.5 py-1 text-xs text-zinc-100 shadow-xl z-30">
          <span className="text-orange-400 font-semibold mr-1.5">
            @{hoveredComment.user.username}
          </span>
          {hoveredComment.timestamp != null && (
            <span className="text-zinc-400 font-mono text-[10px] mr-1.5">
              [{formatDurationMs(hoveredComment.timestamp)}]
            </span>
          )}
          <span>{hoveredComment.body}</span>
        </div>
      )}
    </div>
  );
};
