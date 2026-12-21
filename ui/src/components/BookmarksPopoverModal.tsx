import React, { useEffect, useState } from 'react';
import { Bookmark, ClipboardPaste, Moon, Plus, Repeat, Trash2, X } from 'lucide-react';
import { formatDurationMs, scApi } from '../api';
import type { ScTrack, TrackBookmark } from '../types';

interface BookmarksPopoverModalProps {
  open: boolean;
  track: ScTrack | null;
  positionMs: number;
  abLoopA?: number | null;
  abLoopB?: number | null;
  sleepRemainingSec?: number | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const BookmarksPopoverModal: React.FC<BookmarksPopoverModalProps> = ({
  open,
  track,
  positionMs,
  abLoopA,
  abLoopB,
  sleepRemainingSec,
  onClose,
  onNotify,
}) => {
  const [bookmarks, setBookmarks] = useState<TrackBookmark[]>([]);
  const [labelInput, setLabelInput] = useState('');
  const [pasteBoxOpen, setPasteBoxOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !track) return;
    void scApi.getBookmarks(track.id).then(setBookmarks).catch(() => {});
  }, [open, track?.id]);

  if (!open) return null;

  const handleAddCurrent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!track) return;
    const isRange =
      abLoopA != null && abLoopB != null && Math.abs(abLoopB - abLoopA) > 800;
    const start = isRange ? Math.min(abLoopA!, abLoopB!) : positionMs;
    const end = isRange ? Math.max(abLoopA!, abLoopB!) : null;
    const next = await scApi.addBookmark(
      track.id,
      start,
      end,
      labelInput.trim() || (isRange ? 'Đoạn Loop A-B' : `Mốc ${formatDurationMs(positionMs)}`)
    );
    setBookmarks(next);
    setLabelInput('');
    onNotify('Đã lưu mốc thời gian cho bài nhạc!');
  };

  const handleBulkPaste = async () => {
    if (!track || !pasteText.trim()) return;
    const next = await scApi.importTracklistBookmarks(track.id, pasteText);
    setBookmarks(next);
    setPasteText('');
    setPasteBoxOpen(false);
    onNotify(`Đã nhập ${next.length} mốc Tracklist!`);
  };

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-view-enter w-full max-w-md rounded-3xl bg-[#131621] border border-white/15 p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-orange-400" />
            <h3 className="text-sm font-extrabold text-white">
              Đánh dấu mốc · Lặp đoạn A–B · Hẹn giờ tắt
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sleep Timer Bar */}
        <div className="p-3 rounded-2xl bg-white/[0.035] border border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-zinc-200 flex items-center gap-1.5">
              <Moon className="w-3.5 h-3.5 text-amber-300" />
              Hẹn giờ tự động tạm dừng nhạc
            </span>
            {sleepRemainingSec != null && (
              <span className="text-[11px] font-mono text-orange-300">
                Còn {formatDurationMs(sleepRemainingSec * 1000)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {[15, 30, 45, 60].map((m) => (
              <button
                key={m}
                onClick={() => {
                  void scApi.setSleepTimer(m);
                  onNotify(`Đã hẹn giờ tắt nhạc sau ${m} phút`);
                }}
                className="px-2.5 py-1 rounded-xl bg-white/[0.06] hover:bg-orange-500/25 border border-white/10 hover:border-orange-500/40 text-[11px] font-semibold text-zinc-200 transition"
              >
                {m} phút
              </button>
            ))}
            {sleepRemainingSec != null && (
              <button
                onClick={() => {
                  void scApi.setSleepTimer(null);
                  onNotify('Đã hủy hẹn giờ tắt nhạc');
                }}
                className="px-2.5 py-1 rounded-xl bg-red-500/20 text-[11px] font-semibold text-red-300 hover:bg-red-500/30 transition"
              >
                Hủy hẹn giờ
              </button>
            )}
          </div>
        </div>

        {/* A-B Loop Controls */}
        {track && (
          <div className="p-3 rounded-2xl bg-white/[0.035] border border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-zinc-200 flex items-center gap-1.5">
                <Repeat className="w-3.5 h-3.5 text-orange-400" />
                Lặp đoạn A–B chính xác (hiện tại: {formatDurationMs(positionMs)})
              </span>
              {(abLoopA != null || abLoopB != null) && (
                <button
                  onClick={() => void scApi.setAbLoop(null, null)}
                  className="text-[11px] text-red-300 hover:text-red-200"
                >
                  Xóa A–B
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void scApi.setAbLoop(positionMs, abLoopB ?? null)}
                className={`flex-1 py-1.5 rounded-xl text-xs font-mono font-bold border transition ${
                  abLoopA != null
                    ? 'bg-orange-500/20 text-orange-300 border-orange-500/45'
                    : 'bg-white/[0.05] text-zinc-200 border-white/10 hover:bg-white/10'
                }`}
              >
                Đặt điểm A {abLoopA != null ? `(${formatDurationMs(abLoopA)})` : ''}
              </button>
              <button
                onClick={() =>
                  void scApi.setAbLoop(abLoopA ?? Math.max(0, positionMs - 5000), positionMs)
                }
                className={`flex-1 py-1.5 rounded-xl text-xs font-mono font-bold border transition ${
                  abLoopB != null
                    ? 'bg-orange-500/20 text-orange-300 border-orange-500/45'
                    : 'bg-white/[0.05] text-zinc-200 border-white/10 hover:bg-white/10'
                }`}
              >
                Đặt điểm B {abLoopB != null ? `(${formatDurationMs(abLoopB)})` : ''}
              </button>
            </div>
          </div>
        )}

        {/* Per-Track Timestamp Bookmarks */}
        {track ? (
          <div className="space-y-2.5">
            <form onSubmit={handleAddCurrent} className="flex items-center gap-2">
              <input
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder={`Nhãn mốc tại ${formatDurationMs(positionMs)} (VD: Drop căng, Chorus)...`}
                className="flex-1 rounded-xl bg-zinc-950 border border-white/10 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-orange-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-xs font-bold text-white flex items-center gap-1 shrink-0 transition"
              >
                <Plus className="w-3.5 h-3.5" /> Lưu mốc
              </button>
              <button
                type="button"
                onClick={() => setPasteBoxOpen((v) => !v)}
                className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-white/12 text-zinc-300 transition"
                title="Dán Tracklist hàng loạt (00:00 Intro...)"
              >
                <ClipboardPaste className="w-4 h-4" />
              </button>
            </form>

            {pasteBoxOpen && (
              <div className="space-y-2 p-2.5 rounded-2xl bg-black/35 border border-white/10">
                <textarea
                  rows={3}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={`00:00 Intro\n01:30 - 02:45 Drop 1\n04:10 Vocal`}
                  className="w-full rounded-xl bg-zinc-950 border border-white/10 p-2 text-xs font-mono text-zinc-200 focus:outline-none resize-none"
                />
                <button
                  type="button"
                  onClick={() => void handleBulkPaste()}
                  className="w-full py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white transition"
                >
                  Nhập danh sách mốc vào bài nhạc này
                </button>
              </div>
            )}

            <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
              {bookmarks.length > 0 ? (
                bookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.06] text-xs"
                  >
                    <button
                      onClick={() => void scApi.seekMs(bm.time_ms)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                    >
                      <span className="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 font-mono text-[10px] shrink-0">
                        {formatDurationMs(bm.time_ms)}
                        {bm.end_time_ms ? `–${formatDurationMs(bm.end_time_ms)}` : ''}
                      </span>
                      <span className="text-zinc-100 font-medium truncate">{bm.label}</span>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {bm.end_time_ms && (
                        <button
                          onClick={() => {
                            void scApi.setAbLoop(bm.time_ms, bm.end_time_ms!);
                            void scApi.seekMs(bm.time_ms);
                            onNotify(`Đã bật lặp A–B: ${bm.label}`);
                          }}
                          className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-orange-500/25 text-[10px] text-orange-300 font-mono"
                          title="Bật lặp đoạn A–B cho khoảng này"
                        >
                          A–B
                        </button>
                      )}
                      <button
                        onClick={async () => {
                          const next = await scApi.removeBookmark(track.id, bm.id);
                          setBookmarks(next);
                        }}
                        className="p-1 text-zinc-500 hover:text-red-400 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-[11px] text-zinc-500 text-center py-4">
                  Chưa có mốc thời gian nào cho "{track.title}". Phím tắt nhanh: nhấn <span className="text-zinc-300 font-mono">B</span> khi đang nghe.
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-xs text-zinc-500 text-center py-3">
            Hãy phát một bài nhạc để đánh dấu mốc & lặp đoạn A–B.
          </p>
        )}
      </div>
    </div>
  );
};
