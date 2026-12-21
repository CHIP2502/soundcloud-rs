import React, { useEffect, useState } from 'react';
import { Import, Loader2, Sparkles, X } from 'lucide-react';
import { scApi } from '../api';
import type { ImportPlaylistResult } from '../types';

interface ImportPlaylistModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: ImportPlaylistResult) => void;
}

export const ImportPlaylistModal: React.FC<ImportPlaylistModalProps> = ({
  open,
  onClose,
  onImported,
}) => {
  const [rawInput, setRawInput] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rawInput.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await scApi.importExternalPlaylist(
        rawInput.trim(),
        customTitle.trim() || undefined
      );
      setRawInput('');
      setCustomTitle('');
      onImported(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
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
        className="animate-view-enter w-full max-w-lg rounded-3xl bg-[#12151f] border border-white/15 p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-orange-500/20 border border-orange-500/35 flex items-center justify-center">
              <Import className="w-4 h-4 text-orange-400" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-white">
                Nhập Playlist Đa Nền Tảng
              </h3>
              <p className="text-[11px] text-zinc-400">
                Spotify · YouTube · Apple Music · Deezer · hoặc dán danh sách "Nghệ sĩ - Tên bài"
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-zinc-300">
              Tên Playlist lưu trên máy (Tùy chọn)
            </label>
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Để trống sẽ tự lấy tên Playlist gốc..."
              className="w-full rounded-xl bg-zinc-950/90 border border-white/10 px-3.5 py-2 text-xs text-white focus:outline-none focus:border-orange-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-zinc-300">
              Link Playlist HTTPS công khai HOẶC danh sách bài hát / CSV
            </label>
            <textarea
              rows={6}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder={`Ví dụ 1: https://open.spotify.com/playlist/...\nVí dụ 2: https://www.deezer.com/playlist/...\nHoặc dán nhiều dòng:\nSơn Tùng M-TP - Chạy Ngay Đi\nHoàng Thùy Linh - See Tình\nAlan Walker - Faded`}
              className="w-full rounded-2xl bg-zinc-950/90 border border-white/10 p-3.5 text-xs font-mono text-zinc-100 focus:outline-none focus:border-orange-500 resize-none"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/35 text-xs text-red-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-zinc-500 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-orange-400" />
              Tự động đối chiếu & nạp vào Playlists Cục bộ
            </span>

            <button
              type="submit"
              disabled={loading || !rawInput.trim()}
              className="btn-shimmer px-5 py-2.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 disabled:opacity-50 text-xs font-bold text-white flex items-center gap-2 shadow-lg shadow-orange-500/25 transition"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Đang quét & ghép nhạc...
                </>
              ) : (
                <>
                  <Import className="w-3.5 h-3.5" />
                  Bắt đầu Nhập Playlist
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
