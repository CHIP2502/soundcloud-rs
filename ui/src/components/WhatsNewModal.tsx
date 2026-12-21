import React, { useEffect, useState } from 'react';
import { AudioLines, Check, ShieldCheck, X } from 'lucide-react';

export const CURRENT_RELEASE_VERSION = '0.9.0-rc.3';

interface WhatsNewModalProps {
  open: boolean;
  showOnUpdate: boolean;
  onToggleShowOnUpdate: (next: boolean) => void;
  onClose: () => void;
}

type ChangeKind = 'NEW' | 'IMPROVED' | 'FIXED' | 'SECURITY';

interface ReleaseEntry {
  version: string;
  shortLabel: string;
  date: string;
  title: string;
  items: Array<{ kind: ChangeKind; text: string }>;
}

const RELEASES: ReleaseEntry[] = [
  {
    version: '0.9.0-rc.3',
    shortLabel: 'v0.9.0-rc.3 (Mới nhất)',
    date: '2026-12-18',
    title:
      'WebGL2 32×32 Living Light, Windows Taskbar Controls, Infinite Likes, Go+ Auto-Skip & Lower Tray RAM',
    items: [
      {
        kind: 'NEW',
        text: 'Shader WebGL2 Living Light 32×32 chuẩn Apple Music trong Now Playing (Cover Focus, Lyrics, Up Next): chỉ 4 KB VRAM, 0 FBO phụ, tự bảo vệ độ tương phản >= 8:1 cho chữ Karaoke và tự xả sạch tài nguyên GPU khi đóng.',
      },
      {
        kind: 'NEW',
        text: 'Windows Taskbar Thumbnail Media Controls (ITaskbarList3): Thêm trực tiếp 3 nút Trước / Phát-Tạm dừng / Kế tiếp ngay trên khung xem trước khi rê chuột vào biểu tượng dưới thanh Taskbar Windows.',
      },
      {
        kind: 'NEW',
        text: 'Infinite Scroll trên Liked Tracks (List / Grid / Wave) nạp trang kế tiếp mượt trước đáy 360px + Tự động bỏ qua bài khóa Go+/DRM khi Shuffle/Auto-advance (kèm nhãn PREVIEW 30S cho bản nghe thử chính thức).',
      },
      {
        kind: 'NEW',
        text: 'Playback Progress & Exact Mid-Track Resume kiểu YouTube (vạch tiến độ cam dưới bài đang nghe dở, tự nhớ đúng giây cho DJ Set dài) + Kéo chuột phải trực tiếp trên thanh tua để khoanh vùng lặp A–B 1 chạm.',
      },
      {
        kind: 'IMPROVED',
        text: 'Ghi nhớ thông minh vị trí kéo Miniplayer (tự neo góc dưới phải cách Taskbar 20px lần đầu) & khôi phục chính xác kích thước/trạng thái Maximized của cửa sổ chính; đồng bộ lịch sử nghe đa thiết bị SoundCloud Web.',
      },
      {
        kind: 'FIXED',
        text: 'Giới hạn timeout tìm lời Karaoke 12 giây kèm AbortHandle hủy tức thì khi chuyển bài/ẩn Tray; xả Working-Set RAM (K32EmptyWorkingSet) khi thu nhỏ xuống Taskbar hoặc đóng xuống System Tray.',
      },
      {
        kind: 'SECURITY',
        text: 'Tích hợp chế độ kiểm định chữ ký toàn vẹn nhị phân độc lập (--verify-sha256) và hiển thị trực tiếp mã băm SHA-256 của file .exe ngay trong Settings → About.',
      },
    ],
  },
  {
    version: '0.8.0',
    shortLabel: 'v0.8.0 QA & Pentest',
    date: '2026-12-18',
    title: 'Global View Switcher Isolation, Custom Studio EQ Faders & SSRF/RPC Hardening',
    items: [
      {
        kind: 'FIXED',
        text: 'Cô lập hoàn toàn cụm nút [List | Grid | Wave] khỏi vùng kéo frameless titlebar, lưu bền vững cả 3 chế độ xem và chống ghi đè nhầm âm lượng/EQ đang phát.',
      },
      {
        kind: 'IMPROVED',
        text: '10 thanh trượt EQ dọc Pointer-Capture 120fps, giữ nguyên đường cong dB khi bật/tắt bypass và kích hoạt bộ tiền khuếch đại Auto-Headroom chống vỡ tiếng.',
      },
      {
        kind: 'SECURITY',
        text: 'Chặn toàn bộ vector SSRF (http://, file://, IP nội bộ, custom port) trên bộ nhập Playlist 8 nền tảng, kiểm tra Origin tuyệt đối trên sc.localhost và xác thực magic bytes PNG.',
      },
    ],
  },
  {
    version: '0.7.0',
    shortLabel: 'v0.7.0 Liquid Glass',
    date: '2026-12-18',
    title: '6-Tab Settings Studio, 9 Themes, 4-Source Karaoke, Wrapped PNG & Remote Playlists',
    items: [
      {
        kind: 'NEW',
        text: '6-Tab Settings Studio, 9 chủ đề (kèm Apple Pearl Light), đồng bộ tạo/sửa/xóa Playlists SoundCloud trực tuyến, trang Nghệ sĩ 5 tab & xuất thẻ SoundCloud Wrapped 1080×1350 PNG.',
      },
    ],
  },
  {
    version: '0.4.0',
    shortLabel: 'v0.4.0 Dynamic Island',
    date: '2026-12-17',
    title: 'Fixed Top-Center iOS Dynamic Island, Vision OCR & Seekable M4A Downloader',
    items: [
      {
        kind: 'NEW',
        text: 'Win32 GDI 120fps Dynamic Island khóa cố định đỉnh màn hình, Tìm nhạc qua Ảnh + Độ dài (Windows Native OCR + dHash) & tải file .m4a / .mp3 độc lập tua mượt 100%.',
      },
    ],
  },
  {
    version: '0.1.0',
    shortLabel: 'v0.1.0 Foundation',
    date: '2026-12-17',
    title: 'Native Rust Symphonia + CPAL Audio Engine & System Tray Playback',
    items: [
      {
        kind: 'NEW',
        text: 'Luồng giải mã âm thanh thuần Rust Symphonia + CPAL + Windows SMTC Media Keys.',
      },
    ],
  },
];

const BADGE_STYLE: Record<ChangeKind, string> = {
  NEW: 'bg-orange-500/20 border-orange-500/40 text-orange-300',
  IMPROVED: 'bg-sky-500/20 border-sky-500/40 text-sky-300',
  FIXED: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
  SECURITY: 'bg-purple-500/20 border-purple-500/40 text-purple-300',
};

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  open,
  showOnUpdate,
  onToggleShowOnUpdate,
  onClose,
}) => {
  const [tab, setTab] = useState<'latest' | 'compare' | 'all'>('compare');
  const [newIdx, setNewIdx] = useState(0);
  const [oldIdx, setOldIdx] = useState(2);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const safeNewIdx = Math.min(newIdx, RELEASES.length - 2);
  const safeOldIdx = Math.max(safeNewIdx + 1, Math.min(oldIdx, RELEASES.length - 1));

  const displayedReleases =
    tab === 'latest'
      ? [RELEASES[0]]
      : tab === 'compare'
      ? RELEASES.slice(safeNewIdx, safeOldIdx)
      : RELEASES;

  const countKind = (k: ChangeKind) =>
    displayedReleases.reduce(
      (acc, r) => acc + r.items.filter((i) => i.kind === k).length,
      0
    );

  return (
    <div
      data-force-dark="true"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-view-enter w-full max-w-2xl rounded-[28px] bg-[#121620]/98 backdrop-blur-3xl border border-white/[0.16] shadow-[0_30px_90px_rgba(0,0,0,0.88)] p-6 space-y-4 max-h-[88vh] flex flex-col"
      >
        {/* Header (`preview-changelog.png`) */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-orange-500/20 border border-orange-500/40 flex items-center justify-center text-orange-400">
              <AudioLines className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-white">
                What's New in SoundCloud RS ({RELEASES[0].shortLabel})
              </h2>
              <p className="text-xs text-zinc-400 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Liquid Glass + WebGL2 Living Light + Dynamic Island & Vision OCR · 0 KB idle heap when closed
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/[0.07] hover:bg-white/15 flex items-center justify-center text-zinc-300 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3 Mode Pills */}
        <div className="flex items-center gap-2 flex-wrap">
          {[
            { id: 'latest' as const, label: 'Có gì mới (Latest)' },
            { id: 'compare' as const, label: 'So sánh Bản cũ ↔ Bản mới' },
            { id: 'all' as const, label: 'Toàn bộ lịch sử' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition ${
                tab === t.id
                  ? 'bg-orange-500 text-white shadow-md shadow-orange-500/30'
                  : 'bg-white/[0.06] hover:bg-white/12 text-zinc-300 border border-white/10'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Old vs New Any-Version Selector Bar */}
        {tab === 'compare' && (
          <div className="p-3.5 rounded-2xl bg-white/[0.035] border border-white/[0.08] space-y-2.5 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-zinc-400 w-20 shrink-0">Từ bản cũ:</span>
              {RELEASES.slice(1).map((r, i) => {
                const idx = i + 1;
                const active = safeOldIdx === idx;
                return (
                  <button
                    key={r.version}
                    onClick={() => {
                      setOldIdx(idx);
                      if (newIdx >= idx) setNewIdx(idx - 1);
                    }}
                    className={`px-3 py-1 rounded-full font-bold transition ${
                      active
                        ? 'bg-white/18 text-white border border-white/25'
                        : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                    }`}
                  >
                    v{r.version}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-zinc-400 w-20 shrink-0">→ Lên bản:</span>
              {RELEASES.slice(0, safeOldIdx).map((r, idx) => {
                const active = safeNewIdx === idx;
                return (
                  <button
                    key={r.version}
                    onClick={() => setNewIdx(idx)}
                    className={`px-3 py-1 rounded-full font-extrabold transition ${
                      active
                        ? 'bg-orange-500 text-white shadow'
                        : 'bg-white/[0.04] text-zinc-400 hover:text-white'
                    }`}
                  >
                    v{r.version}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Summary Counters */}
        <div className="flex items-center gap-2 flex-wrap text-xs font-bold text-white">
          <span>{displayedReleases.length} phiên bản:</span>
          {(['NEW', 'IMPROVED', 'FIXED', 'SECURITY'] as ChangeKind[]).map((k) => {
            const c = countKind(k);
            if (c === 0) return null;
            return (
              <span
                key={k}
                className={`px-2.5 py-0.5 rounded-full border text-[11px] ${BADGE_STYLE[k]}`}
              >
                +{c} {k}
              </span>
            );
          })}
        </div>

        {/* Release Cards Scroll Area */}
        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {displayedReleases.map((rel) => (
            <div
              key={rel.version}
              className="p-4 rounded-2xl bg-white/[0.028] border border-orange-500/25 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-white">{rel.title}</h3>
                <span className="text-[11px] font-mono text-orange-300 shrink-0">
                  v{rel.version} · {rel.date}
                </span>
              </div>
              <div className="space-y-2">
                {rel.items.map((it, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded-md border font-mono text-[10px] font-extrabold shrink-0 mt-0.5 ${BADGE_STYLE[it.kind]}`}
                    >
                      {it.kind}
                    </span>
                    <span className="text-zinc-200 leading-relaxed">{it.text}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Footer: Opt-out Auto-Show Checkbox + Got it */}
        <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onToggleShowOnUpdate(!showOnUpdate)}
            className="inline-flex items-center gap-2 text-xs text-zinc-300 hover:text-white cursor-pointer"
          >
            <span
              className={`w-4 h-4 rounded flex items-center justify-center border transition ${
                !showOnUpdate
                  ? 'bg-orange-500 border-orange-400 text-white'
                  : 'bg-white/5 border-white/25 text-transparent'
              }`}
            >
              <Check className="w-3 h-3" />
            </span>
            <span>Không tự hiện lại sau các lần cập nhật kế tiếp</span>
          </button>

          <button
            onClick={onClose}
            className="px-6 py-2 rounded-full bg-orange-500 hover:bg-orange-400 text-xs font-extrabold text-white shadow-lg transition"
          >
            Đã hiểu (Got it)
          </button>
        </div>
      </div>
    </div>
  );
};
