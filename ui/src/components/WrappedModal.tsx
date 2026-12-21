import React, { useEffect, useState } from 'react';
import { Award, Download, Loader2, X } from 'lucide-react';
import { scApi } from '../api';
import type { WrappedSummary } from '../types';

interface WrappedModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const WrappedModal: React.FC<WrappedModalProps> = ({ open, onClose, onNotify }) => {
  const [summary, setSummary] = useState<WrappedSummary | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!open) return;
    void scApi.getWrappedSummary().then(setSummary).catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  // Renders a crisp 1080x1350 Shareable Poster PNG locally via HTML5 2D Canvas and saves via Rust!
  const handleExportPng = async () => {
    if (!summary) return;
    setExporting(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1350;
      const ctx = canvas.getContext('2d')!;

      // Background gradient
      const bg = ctx.createLinearGradient(0, 0, 1080, 1350);
      bg.addColorStop(0, '#0b0e18');
      bg.addColorStop(0.5, '#191124');
      bg.addColorStop(1, '#090b12');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1080, 1350);

      // Glowing radial accent orb
      const orb = ctx.createRadialGradient(880, 220, 20, 880, 220, 520);
      orb.addColorStop(0, 'rgba(255, 95, 25, 0.42)');
      orb.addColorStop(1, 'rgba(255, 95, 25, 0)');
      ctx.fillStyle = orb;
      ctx.fillRect(0, 0, 1080, 1350);

      // Border card
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 3;
      ctx.strokeRect(48, 48, 984, 1254);

      // Header
      ctx.fillStyle = '#ff7b29';
      ctx.font = 'bold 28px "Segoe UI", sans-serif';
      ctx.fillText('SOUNDCLOUD RS · LISTENING WRAPPED', 96, 128);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 64px "Segoe UI", sans-serif';
      ctx.fillText(summary.listener_name.slice(0, 24), 96, 206);

      // 3 Big Stat Boxes
      const stats = [
        { label: 'TOTAL PLAYS', val: `${summary.total_plays}` },
        { label: 'MINUTES LISTENED', val: `${summary.total_minutes}` },
        { label: 'TOP VIBE', val: summary.top_genre.slice(0, 16) },
      ];
      stats.forEach((st, idx) => {
        const bx = 96 + idx * 304;
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(bx, 255, 280, 150);
        ctx.fillStyle = '#a1a1aa';
        ctx.font = 'bold 20px monospace';
        ctx.fillText(st.label, bx + 24, 300);
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 44px "Segoe UI", sans-serif';
        ctx.fillText(st.val, bx + 24, 368);
      });

      // Top Tracks
      ctx.fillStyle = '#ff944d';
      ctx.font = 'bold 26px monospace';
      ctx.fillText('TOP TRACKS', 96, 476);

      summary.top_tracks.slice(0, 5).forEach((tr, i) => {
        const y = 538 + i * 74;
        ctx.fillStyle = '#ff6a1a';
        ctx.font = 'bold 30px monospace';
        ctx.fillText(`0${i + 1}`, 96, y);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 30px "Segoe UI", sans-serif';
        ctx.fillText(tr.title.slice(0, 34), 160, y);
        ctx.fillStyle = '#a1a1aa';
        ctx.font = '24px "Segoe UI", sans-serif';
        ctx.fillText(`${tr.artist.slice(0, 26)} · ${tr.plays} plays`, 160, y + 30);
      });

      // Top Artists
      ctx.fillStyle = '#ff944d';
      ctx.font = 'bold 26px monospace';
      ctx.fillText('TOP CREATORS', 96, 956);

      summary.top_artists.slice(0, 4).forEach((ar, i) => {
        const y = 1014 + i * 58;
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 28px "Segoe UI", sans-serif';
        ctx.fillText(`#${i + 1}  ${ar.artist.slice(0, 28)}`, 96, y);
        ctx.fillStyle = '#fdba74';
        ctx.font = '24px monospace';
        ctx.fillText(`${ar.minutes} min`, 840, y);
      });

      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.font = '22px monospace';
      ctx.fillText('Generated 100% locally by SoundCloud RS Desktop', 96, 1265);

      const dataUrl = canvas.toDataURL('image/png');
      const res = await scApi.saveWrappedPng(dataUrl);
      onNotify(`Đã lưu thẻ Wrapped PNG: ${res.path}`);
    } catch (err) {
      onNotify(`Lỗi xuất PNG: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-view-enter w-full max-w-xl rounded-[30px] bg-gradient-to-br from-[#121524] via-[#1a1124] to-[#0d1018] border border-white/20 p-6 space-y-5 shadow-[0_30px_90px_rgba(0,0,0,0.9)] max-h-[88vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-orange-400" />
            <span className="text-xs font-mono font-extrabold uppercase tracking-wider text-orange-300">
              SOUNDCLOUD RS · WRAPPED RECEIPT
            </span>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-zinc-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {summary ? (
          <>
            <div>
              <h2 className="text-2xl font-black text-white">{summary.listener_name}</h2>
              <p className="text-xs text-zinc-400">
                Thống kê tổng hợp 100% cục bộ trên máy tính của bạn (0% Telemetry)
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-2xl bg-white/[0.06] border border-white/10">
                <div className="text-[10px] font-mono text-zinc-400">LƯỢT PHÁT</div>
                <div className="text-2xl font-black text-white mt-0.5">{summary.total_plays}</div>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/[0.06] border border-white/10">
                <div className="text-[10px] font-mono text-zinc-400">PHÚT NGHE</div>
                <div className="text-2xl font-black text-orange-300 mt-0.5">
                  {summary.total_minutes}
                </div>
              </div>
              <div className="p-3.5 rounded-2xl bg-white/[0.06] border border-white/10">
                <div className="text-[10px] font-mono text-zinc-400">NGHỆ SĨ</div>
                <div className="text-2xl font-black text-emerald-300 mt-0.5">
                  {summary.unique_artists}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-black/30 border border-white/10 space-y-2.5">
                <div className="text-xs font-mono font-bold text-orange-300">
                  TOP TRACKS
                </div>
                {summary.top_tracks.length > 0 ? (
                  summary.top_tracks.map((tr, idx) => (
                    <div key={tr.track_id} className="flex items-center gap-2.5 text-xs">
                      <span className="font-mono font-bold text-orange-400 w-4">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-white truncate">{tr.title}</div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {tr.artist} · {tr.plays} lần
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-zinc-500">Hãy nghe vài bài để tạo bảng xếp hạng!</p>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-black/30 border border-white/10 space-y-2.5">
                <div className="text-xs font-mono font-bold text-orange-300">
                  TOP CREATORS
                </div>
                {summary.top_artists.length > 0 ? (
                  summary.top_artists.map((ar, idx) => (
                    <div
                      key={ar.artist}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-white truncate">
                        #{idx + 1} {ar.artist}
                      </span>
                      <span className="font-mono text-[11px] text-orange-200 shrink-0">
                        {ar.minutes}p
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-zinc-500">Chưa có dữ liệu nghệ sĩ.</p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                onClick={() => void handleExportPng()}
                disabled={exporting}
                className="btn-shimmer px-5 py-2.5 rounded-full bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 text-xs font-extrabold text-white flex items-center gap-2 shadow-lg transition"
              >
                {exporting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                Xuất thẻ Wrapped PNG (1080×1350)
              </button>
            </div>
          </>
        ) : (
          <div className="py-12 flex justify-center">
            <Loader2 className="w-6 h-6 text-orange-400 animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
};
