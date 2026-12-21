import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Clock,
  Download,
  Image as ImageIcon,
  Loader2,
  Play,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { formatDurationMs, highResArt, scApi } from '../api';
import type { ScTrack, VisionSearchResult } from '../types';

interface VisionSearchModalProps {
  open: boolean;
  onClose: () => void;
  onPlayTrack: (track: ScTrack, queue: ScTrack[]) => void;
  onDownloadTrack: (track: ScTrack) => void;
}

function parseMmSsToSec(raw: string): number | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (/^\d+$/.test(clean)) {
    const v = Number(clean);
    return v > 0 ? v : null;
  }
  const parts = clean.split(':').map((s) => Number(s.trim()));
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function secToMmSs(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const VisionSearchModal: React.FC<VisionSearchModalProps> = ({
  open,
  onClose,
  onPlayTrack,
  onDownloadTrack,
}) => {
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [durationText, setDurationText] = useState<string>('');
  const [toleranceSec, setToleranceSec] = useState<number>(4);
  const [manualHint, setManualHint] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<VisionSearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const runSearch = useCallback(
    async (b64: string, durInput: string, tol: number, hint: string) => {
      setLoading(true);
      setError(null);
      try {
        const targetSec = parseMmSsToSec(durInput);
        const res = await scApi.visionSearch({
          image_base64: b64,
          target_duration_sec: targetSec,
          tolerance_sec: tol,
          manual_hint: hint.trim() ? hint.trim() : null,
        });
        setResult(res);
        if (!durInput.trim() && res.detected_duration_sec) {
          setDurationText(secToMmSs(res.detected_duration_sec));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const loadFileAsBase64 = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (dataUrl) {
          setImagePreview(dataUrl);
          void runSearch(dataUrl, durationText, toleranceSec, manualHint);
        }
      };
      reader.readAsDataURL(file);
    },
    [durationText, toleranceSec, manualHint, runSearch]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            loadFileAsBase64(f);
            break;
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
    };
  }, [open, loadFileAsBase64, onClose]);

  if (!open) return null;

  const candidateTracks = result?.candidates.map((c) => c.track) ?? [];

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl rounded-2xl bg-[#12151d] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-white/[0.02]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-orange-500/15 border border-orange-500/30 flex items-center justify-center text-orange-400">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Tìm Nhạc qua Ảnh + Độ dài (Vision & Duration Matcher)
              </h2>
              <p className="text-xs text-zinc-400">
                Bấm <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-zinc-200 font-mono text-[10px]">Ctrl+V</kbd> để dán ảnh chụp màn hình TikTok/Spotify/Player hoặc kéo-thả ảnh bìa
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Image Dropzone / Preview */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f && f.type.startsWith('image/')) loadFileAsBase64(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="md:col-span-5 relative rounded-xl border border-dashed border-orange-500/40 bg-zinc-900/60 hover:bg-zinc-900 transition cursor-pointer min-h-[190px] flex flex-col items-center justify-center p-3 overflow-hidden"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) loadFileAsBase64(f);
                }}
              />
              {imagePreview ? (
                <div className="w-full flex flex-col items-center gap-2">
                  <div className="relative rounded-lg overflow-hidden border-2 border-orange-500/80 shadow-lg max-h-36">
                    <img
                      src={result?.cropped_preview_base64 || imagePreview}
                      alt="Preview"
                      className="h-32 w-32 object-cover"
                    />
                  </div>
                  <span className="text-[11px] text-orange-300 font-medium">
                    Auto-Crop Artwork • Click hoặc Ctrl+V đổi ảnh
                  </span>
                </div>
              ) : (
                <div className="text-center space-y-2 px-2">
                  <Upload className="w-8 h-8 text-orange-400 mx-auto" />
                  <p className="text-xs font-medium text-zinc-200">
                    Dán ảnh (Ctrl+V) hoặc chọn file ảnh
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Tự động bóc chữ Windows OCR & băm pHash ảnh bìa
                  </p>
                </div>
              )}
            </div>

            {/* OCR Chips + Duration Filter Controls */}
            <div className="md:col-span-7 flex flex-col justify-between gap-3 bg-zinc-900/50 rounded-xl p-4 border border-white/5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-orange-400" />
                    Từ khóa OCR & Gợi ý bổ sung
                  </span>
                  {result?.detected_duration_sec && (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-300 border border-orange-500/30">
                      Tự nhận diện thời lượng: {secToMmSs(result.detected_duration_sec)}
                    </span>
                  )}
                </div>

                {result && result.ocr_lines.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 max-h-16 overflow-y-auto">
                    {result.ocr_lines.slice(0, 8).map((line, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setManualHint(line)}
                        className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-800 hover:bg-orange-500/20 border border-white/10 text-zinc-200 transition truncate max-w-[210px]"
                      >
                        {line}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-zinc-500">
                    Các dòng chữ nhận diện trên ảnh sẽ hiện ở đây (hoặc tìm thuần bằng ảnh bìa + độ dài).
                  </p>
                )}

                <input
                  type="text"
                  value={manualHint}
                  onChange={(e) => setManualHint(e.target.value)}
                  placeholder="Gợi ý thêm tên/nghệ sĩ nếu ảnh bị mờ (tùy chọn)..."
                  className="w-full rounded-lg bg-zinc-950/80 border border-white/10 px-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-orange-500"
                />
              </div>

              {/* Target Duration Bar */}
              <div className="space-y-2 pt-2 border-t border-white/5">
                <div className="flex items-center justify-between gap-3">
                  <label className="text-xs font-medium text-zinc-300 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-orange-400" />
                    Độ dài mục tiêu (MM:SS)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={durationText}
                      onChange={(e) => setDurationText(e.target.value)}
                      placeholder="vd: 03:28"
                      className="w-24 rounded-lg bg-zinc-950 border border-white/15 px-2.5 py-1 text-xs font-mono text-orange-300 text-center focus:outline-none focus:border-orange-500"
                    />
                    <span className="text-xs font-mono text-zinc-400 w-14 text-right">
                      ± {toleranceSec}s
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={1}
                    max={30}
                    value={toleranceSec}
                    onChange={(e) => setToleranceSec(Number(e.target.value))}
                    className="flex-1 accent-orange-500 h-1.5 cursor-pointer"
                  />
                  <button
                    type="button"
                    disabled={!imagePreview || loading}
                    onClick={() => {
                      if (imagePreview) {
                        void runSearch(imagePreview, durationText, toleranceSec, manualHint);
                      }
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 disabled:opacity-40 text-xs font-semibold text-white shadow-md transition flex items-center gap-1.5"
                  >
                    {loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ImageIcon className="w-3.5 h-3.5" />
                    )}
                    Quét & Lọc lại
                  </button>
                </div>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Ranked Match Results */}
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-zinc-400">
              <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
              <span className="text-xs">
                Đang chạy Windows OCR, băm pHash ảnh bìa và đối chiếu thời lượng trên SoundCloud...
              </span>
            </div>
          ) : result && result.candidates.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Kết quả khớp cao nhất ({result.candidates.length})
              </h3>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {result.candidates.map((cand) => (
                  <div
                    key={cand.track.id}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={highResArt(cand.track)}
                        alt=""
                        className="w-11 h-11 rounded-lg object-cover border border-white/10 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-white truncate">
                          {cand.track.title}
                        </div>
                        <div className="text-xs text-zinc-400 truncate">
                          {cand.track.user.username}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/30">
                            {cand.total_score.toFixed(0)}% Match
                          </span>
                          <span className="text-[11px] text-zinc-400 truncate">
                            {cand.matched_reason}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono text-zinc-400 mr-1">
                        {formatDurationMs(cand.track.duration)}
                      </span>
                      <button
                        onClick={() => {
                          onPlayTrack(cand.track, candidateTracks);
                          onClose();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-orange-500 hover:bg-orange-400 text-xs font-semibold text-white flex items-center gap-1 transition"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Play
                      </button>
                      <button
                        onClick={() => onDownloadTrack(cand.track)}
                        className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-white/10 transition"
                        title="Tải về máy"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : result ? (
            <div className="py-6 text-center text-xs text-zinc-400">
              Không tìm thấy bài khớp. Thử nhập thêm 1–2 từ gợi ý hoặc nới rộng thanh trượt sai số độ dài (±s).
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
