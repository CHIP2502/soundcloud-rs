# Kế hoạch Kiến trúc & Triển khai: SoundCloud Desktop Client (`soundcloud-rs`)

## 1. Chiến lược Kiến trúc: Cá nhân dùng trước -> Mở rộng Cộng đồng sau

Để tối ưu cho **1 người code & dùng cá nhân ngay** nhưng không phải đập đi xây lại khi **public cho cộng đồng (GitHub / Open-source)**, phương án tối ưu nhất là **100% Local-First Client (Zero Backend Server)** dùng **Tauri v2 + Rust Core Engine + React/TypeScript (Vite + Tailwind)**:

1. **Không phụ thuộc Server trung gian**:
   - Mọi request (tự lấy `client_id`, stream HLS, tải nhạc, OCR tìm nhạc) chạy trực tiếp từ máy người dùng.
   - Khi dùng cá nhân: không tốn tiền nuôi VPS, chạy dạng Portable `.exe` duy nhất.
   - Khi tung ra cộng đồng: không bị nghẽn băng thông, không bị SoundCloud chặn IP hàng loạt trên server chung, mỗi user tự dùng IP và session riêng của họ.
2. **Tách lõi Rust thành Workspace Crate độc lập (`sc-core`)**:
   - Đóng gói toàn bộ API v2, Audio Player, Downloader và Image Search vào crate `sc-core`, còn `src-tauri` chỉ làm cầu nối IPC mỏng.
   - Lợi ích: dễ bảo trì một mình, dễ viết test CLI nhanh trước khi gắn UI, và sau này cộng đồng dễ đóng góp thêm UI theme/plugin hoặc build bản Linux/macOS mà không đụng vào lõi.
3. **Tauri v2 thay vì Pure Rust GUI (Iced/egui)**:
   - Làm UI âm nhạc hiện đại (animation mượt, blur glassmorphism, custom waveform, drag-drop playlist) trên Web stack nhanh gấp 4–5 lần Iced/egui khi làm 1 mình.
   - Vẫn giữ nguyên ưu thế của Rust: khi bấm đóng cửa sổ chạy nền, **hủy hoàn toàn tiến trình WebView**, chỉ giữ Rust Audio Daemon chạy dưới Tray tốn ~25 MB RAM.

```text
soundcloud-rs/
├── Cargo.toml                  # Cargo Workspace
├── crates/
│   └── sc-core/                # Pure Rust Core (tách biệt hoàn toàn khỏi UI)
│       └── src/
│           ├── api/            # SoundCloud API v2, dynamic client_id, OAuth/cookie
│           ├── audio/          # symphonia + cpal engine, 10-band EQ, gapless queue
│           ├── downloader/     # Tải nhạc về máy, ghép HLS, gắn tag ID3/artwork
│           ├── vision_search/  # OCR + pHash cover art + bộ lọc duration_ms
│           └── storage/        # rusqlite: local library, offline index, config
├── src-tauri/                  # Tauri v2 Shell, System Tray, SMTC Media Keys, Global Hotkeys
└── ui/                         # React 19 + TypeScript + TailwindCSS + Canvas Waveform
```

---

## 2. Stack Kỹ thuật Chi tiết

| Thành phần | Công nghệ / Crate | Cơ chế kỹ thuật |
| :--- | :--- | :--- |
| **App Shell & Chạy nền** | `tauri` v2 + `tauri::tray` + `single-instance` | Cửa sổ frameless, đóng UI giải phóng WebView RAM, bật lại tức thì từ Tray hoặc phím tắt. |
| **Audio Engine** | `symphonia` + `cpal` | Giải mã native MP3 / AAC / Opus từ HLS stream, seek chính xác tới từng mili-giây, crossfade, 10-band biquad EQ. |
| **OS Media Controls** | `souvlaki` + `global-hotkey` | Kết nối Windows SMTC (hiện overlay nhạc của Windows khi bấm phím media cứng trên bàn phím/tai nghe). |
| **Downloader & Tagging** | `tokio` + `m3u8-rs` + `aes` + `lofty` | Tải song song HLS segments, giải mã `AES-128` (nếu có), ghép stream gốc không re-encode, nhúng bìa nét nhất (`t500x500` / `original`) và metadata bằng `lofty`. |
| **Tìm nhạc Ảnh + Độ dài** | `Windows.Media.Ocr` (fallback `ocrs`) + `image_hasher` | OCR siêu nhẹ có sẵn trong nhân Windows (không làm phình size `.exe`) + perceptual hash so khớp ảnh bìa + lọc theo `duration_ms`. |
| **Bảo mật & Cấu hình** | `keyring` + `rusqlite` | Lưu token cá nhân trong Windows Credential Locker (an toàn tuyệt đối khi sau này share app cho cộng đồng), dữ liệu cục bộ lưu SQLite. |

---

## 3. Đầy đủ Chức năng Gốc + Chạy Nền

1. **Xác thực linh hoạt 2 chế độ**:
   - **Guest Mode (không cần đăng nhập)**: Tự động cào `client_id` mới nhất từ bundle web SoundCloud để nghe, tìm kiếm, xem chart và tải các bài public ngay lập tức.
   - **Account Mode**: Đăng nhập lấy session/OAuth lưu vào Windows Credential Manager để đồng bộ Stream Feed, Likes, Playlists, Reposts, Follow, Timed Comments và Listening History.
2. **Trải nghiệm SoundCloud gốc nâng cấp**:
   - Thanh **Interactive Waveform 60fps** kèm bình luận chạy theo mốc giây (Timed Comments).
   - Autoplay Station / Related Tracks khi hết danh sách phát.
   - Điều chỉnh tốc độ (`0.5x–2.0x`) + Pitch (hỗ trợ nghe kiểu Nightcore / Slowed trực tiếp không cần tải bản remix).
3. **True Background Daemon**:
   - Thu gọn xuống System Tray giải phóng toàn bộ WebView; điều khiển qua menu chuột phải ở Tray, phím tắt toàn cục, hoặc **Floating Mini-Player** (`Always-on-top` nhỏ gọn khi chơi game/code).

---

## 4. Module Tải Nhạc Về Máy (`downloader/`)

Thiết kế chuyên sâu cho cấu trúc stream thực tế của SoundCloud API v2:

1. **Ưu tiên luồng chất lượng cao nhất (`media.transcodings`)**:
   - Tự động dò và chọn stream theo thứ tự ưu tiên chất lượng: `Original Download` (nếu nghệ sĩ mở nút download gốc WAV/FLAC/MP3 320kbps) -> `HQ Opus / AAC HLS (160–256kbps)` -> `MP3 Standard (128kbps HLS / Progressive)`.
2. **Ghép luồng HLS nguyên bản (Lossless Remux / Concat)**:
   - Tải đa luồng (4–6 worker đồng thời cho các segment `.ts` / `.m4s` / `.mp3` trong playlist `.m3u8`).
   - Nếu playlist có khóa `#EXT-X-KEY:METHOD=AES-128`, tự tải key 16-byte và giải mã AES-CBC trực tiếp trên RAM bằng crate `aes` + `cbc`.
   - Ghép trực tiếp bitstream gốc ra file `.mp3` hoặc `.m4a` / `.opus` **không qua encode lại** (giữ 100% chất lượng âm thanh gốc và tốc độ tải chỉ mất 1–3 giây/bài, không cần bắt người dùng cài `ffmpeg.exe` ngoài).
3. **Nhúng Metadata & Ảnh bìa chuẩn (`lofty` crate)**:
   - Tự động nâng cấp URL ảnh bìa từ `-large.jpg` (100×100) lên `-original` hoặc `-t500x500.jpg`.
   - Ghi đầy đủ ID3v2.4 / MP4 Ilst tags: `Title`, `Artist`, `Album/Playlist`, `Genre`, `Year`, `BPM`, `Comment (SoundCloud permalink URL)`, và `Cover Art`.
4. **Quản lý Tải hàng loạt & Nghe Offline**:
   - Hỗ trợ tải lẻ 1 bài, tải trọn bộ **Playlist / Likes / toàn bộ nhạc của 1 Artist** với hàng đợi (Download Queue), tự giãn nhịp (`jitter/backoff`) để không dính lỗi `429 Too Many Requests`.
   - Đặt mẫu tên file tùy chỉnh (ví dụ: `{artist} - {title}.mp3`).
   - Tự liên kết file đã tải vào thư viện Local của app: khi mất mạng hoặc bài nhạc sau này bị nghệ sĩ xóa/ẩn trên SoundCloud, app tự động chuyển sang phát từ file đã lưu trên ổ cứng.

---

## 5. Module Tìm Nhạc qua Ảnh + Độ dài (`vision_search/`)

```text
[Paste Ctrl+V / Kéo thả ảnh] + [Độ dài mục tiêu MM:SS ± Δs (tùy chọn)]
       │
       ├─► 1. WinRT Native OCR (`windows::Media::Ocr`)
       │      - Trích xuất chữ cực nhanh (< 50ms, dùng sẵn engine Windows 10/11, tốn 0 MB dung lượng app).
       │      - Bắt tên bài/artist ứng viên + tự nhận diện luôn mốc tổng thời gian trên ảnh chụp player (vd `1:05 / 3:28` -> điền tự động `03:28`).
       │
       ├─► 2. Cover Art Crop & Reverse Lookup
       │      - Phát hiện khung vuông ảnh bìa trong screenshot.
       │      - Băm `pHash` 64-bit đối chiếu DB cục bộ + truy vấn ngược thực thể ảnh bìa để tìm tên bài khi ảnh chỉ có hình, không có chữ.
       │
       └─► 3. SoundCloud Candidate Ranking (`matcher.rs`)
              - Tìm ứng viên trên SoundCloud `/search/tracks`, tải thumbnail tính `pHash` và chấm điểm kết hợp:
                * Độ khớp tên/nghệ sĩ (Jaro-Winkler)
                * Độ giống ảnh bìa (`1 - HammingDistance/64`)
                * Độ khớp thời lượng `duration_ms` trong biên độ sai số `±Δs` (loại bỏ chính xác các bản Sped Up / Slowed / Preview 30s / Mix dài).
```

---

## 6. Lộ trình Phát triển Thực dụng (Cá nhân -> Cộng đồng)

- **Giai đoạn 1 — Bản Cá Nhân Cốt Lõi (MVP dùng hàng ngày ngay)**:
  1. Dựng `sc-core`: tự lấy `client_id`, tìm kiếm, giải mã & phát HLS bằng `symphonia` + `cpal`.
  2. Dựng khung Tauri v2 + UI mới (Player bar, Waveform, Search, Queue) + chạy nền System Tray + phím Media Windows (`souvlaki`).
  3. Hoàn thiện **Module Tải Nhạc Về Máy** (tải bài lẻ + playlist, ghép HLS, gắn full tag + cover art 500×500, nghe offline).
- **Giai đoạn 2 — Hoàn thiện Tài khoản & Tính năng Độc quyền**:
  4. Đăng nhập tài khoản cá nhân (Feed, Likes, Playlists CRUD, Timed Comments, Artist Page, Mini-Player nổi).
  5. Hoàn thiện **Tìm nhạc qua Ảnh (`Ctrl+V`) + Lọc Độ dài** bằng Windows Native OCR + `image_hasher`.
- **Giai đoạn 3 — Chuẩn hóa cho Cộng đồng (Public Release)**:
  6. Hệ thống Settings đầy đủ (chọn thư mục tải, mẫu đặt tên file, 10-band EQ, đổi theme/accent color, đa ngôn ngữ VI/EN).
  7. Tích hợp `tauri-plugin-updater` (tự động cập nhật từ GitHub Releases), đóng gói installer `.exe` (NSIS) gọn nhẹ (~8–12 MB).
