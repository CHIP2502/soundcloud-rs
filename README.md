<div align="center">

<img src="docs/assets/logo.svg" alt="SoundCloud RS Logo" width="108" height="108" />

# SoundCloud RS (`soundcloud-rs`)

**Native Rust Desktop SoundCloud Client cho Windows — Liquid Glass UI, iOS Dynamic Island, Vision OCR & Seekable M4A Offline Downloader.**

<sub>Unofficial open-source SoundCloud desktop client written in Rust (`sc-core` + `tao`/`wry` + `rodio`/`symphonia`) & React 19 + TailwindCSS v4.</sub>

<p>
  <a href="https://github.com/CHIP2502/soundcloud-rs/releases/tag/v0.9.0-rc.3"><img src="https://img.shields.io/badge/Windows%20x64%20Build-Passing-10B981?style=for-the-badge&labelColor=141824&logo=github" alt="Windows x64 Build Passing" /></a>
  <a href="https://github.com/CHIP2502/soundcloud-rs/releases/tag/v0.9.0-rc.3"><img src="https://img.shields.io/github/v/release/CHIP2502/soundcloud-rs?include_prereleases&style=for-the-badge&label=Release&labelColor=141824&color=FF5500&logo=soundcloud&logoColor=white" alt="Release v0.9.0-rc.3" /></a>
  <img src="https://img.shields.io/badge/Rust-100%25%20Audio%20%26%20Core-F74C00?style=for-the-badge&labelColor=141824&logo=rust&logoColor=white" alt="Built with Rust" />
  <img src="https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20(x64)-0284C7?style=for-the-badge&labelColor=141824&logo=windows11&logoColor=white" alt="Windows 10/11 x64" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-10B981?style=for-the-badge&labelColor=141824" alt="MIT License" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Binary%20Size-10.5%20MB%20Portable-8B5CF6?style=flat-square&labelColor=141824" alt="10.5 MB Portable" />
  <img src="https://img.shields.io/badge/Tray%20RAM-WebView2%20Released%20%2B%20Working--Set%20Trim-16A34A?style=flat-square&labelColor=141824" alt="Low Background RAM" />
  <img src="https://img.shields.io/badge/Privacy-Zero%20Telemetry%20%E2%80%A2%20Windows%20Vault-0EA5E9?style=flat-square&labelColor=141824" alt="Zero Telemetry" />
  <img src="https://img.shields.io/badge/Integrity-FIPS%20180--4%20SHA--256%20CLI-F59E0B?style=flat-square&labelColor=141824" alt="SHA-256 Verified" />
</p>

[**Tải xuống bản Portable**](#-tải-xuống-v090-rc3) · [**Tính năng nổi bật**](#-tính-năng-nổi-bật) · [**Thư viện ảnh giao diện**](#-thư-viện-ảnh-giao-diện-screenshots) · [**Phím tắt**](#-bảng-phím-tắt-keyboard-shortcuts) · [**Kiến trúc hệ thống**](#-kiến-trúc-kỹ-thuật) · [**Build từ mã nguồn**](#-build--chạy-từ-mã-nguồn)

</div>

---

<p align="center">
  <img src="docs/screenshots/hero-discover.png" alt="SoundCloud RS — Liquid Glass Discover, Daily Mix, Wave Stream & Floating Player Capsule" width="100%" />
</p>

**SoundCloud RS** là trình phát nhạc SoundCloud chuyên sâu cho Windows kết hợp **nhân âm thanh thuần Rust** (`rodio` + `symphonia` + `cpal`, không phụ thuộc `ffmpeg` ngoài) với **giao diện Liquid Glass 9 chủ đề**, **WebGL2 `32×32` Living Light Karaoke**, **viên nang iOS Dynamic Island ghim đỉnh màn hình**, **tìm nhạc qua ảnh chụp màn hình (`Windows.Media.Ocr` + `dHash` + lọc độ dài `MM:SS`)** và **trình tải nhạc Offline `.m4a` / `.mp3` tua mượt độc lập kèm ảnh bìa `500×500`**.

---

## 📦 Tải xuống (`v0.9.0-rc.3`)

| Nền tảng | Tải trực tiếp (GitHub Releases) | Dung lượng | Ghi chú |
| :--- | :--- | :--- | :--- |
| **Windows 10 / 11 (`x64`)** | [**`soundcloud-rs.exe`**](https://github.com/CHIP2502/soundcloud-rs/releases/download/v0.9.0-rc.3/soundcloud-rs.exe) · [`SHA256SUMS.txt`](https://github.com/CHIP2502/soundcloud-rs/releases/download/v0.9.0-rc.3/SHA256SUMS.txt) | `10.52 MiB` | Bản Portable 1 file thực thi duy nhất — chạy ngay không cần cài đặt hay quyền Admin |

---

## ✨ Tính năng nổi bật

### 1. Phát nhạc & Xử lý Âm thanh Thuần Rust (`crates/sc-core`)
- **Luồng phát Progressive & HLS độ trễ cực thấp (`< 400ms`):** Giải mã trực tiếp `AAC / fMP4 (ftypiso5)`, `MP3`, `Ogg` và luồng `HLS AES-128-CBC` ngay trong bộ nhớ Rust; hỗ trợ tua tức thì theo phân đoạn trên các DJ Mixset dài 2–3 tiếng.
- **Tự động bỏ qua bài khóa Go+ / DRM & Nhãn `PREVIEW 30S`:** Ưu tiên luồng Full HQ (`256kbps` / `160kbps`); tự động skip các bài khóa vùng/Go+ khi Shuffle hoặc chuyển bài tự động (có chốt chặn chống lặp vô hạn `50` bài) và hỗ trợ phát mượt bản nghe thử chính thức kèm nhãn `PREVIEW 30S`.
- **10-Band RBJ Biquad Equalizer + Auto-Headroom + Speed/Pitch (`0.5x – 2.0x`):** 10 cần gạt tần số (`31Hz – 16kHz`) phản hồi thời gian thực không khựng nhạc, có bộ tiền khuếch đại chống vỡ tiếng (`Auto-Headroom`), lưu preset riêng và nghe trực tiếp `Slowed + Reverb` / `Nightcore`.
- **YouTube-Style Mid-Track Progress & Kéo Chuột Phải Lặp `A–B`:** Tự động vẽ vạch tiến độ màu cam dưới mỗi bài đang nghe dở (chuyển xanh ngọc khi hoàn tất `>= 97%`), tự nhớ đúng giây phát tiếp; kéo chuột phải trực tiếp trên thanh tua để khoanh vùng lặp `A–B` và gắn mốc `Tracklist Bookmarks`.

### 2. Ba Tính Năng Độc Quyền Của `soundcloud-rs`
- **iOS Dynamic Island Cố Định Đỉnh Màn Hình (`island_win32.rs`):** Viên nang Always-On-Top ghim chính giữa mép trên màn hình với nội suy khung hình Win32 `60fps` mượt tuyệt đối (không biến dạng góc bo). Rê chuột tự động mở rộng thanh sóng âm tương tác; bấm vào thân viên nang khi app đang thu nhỏ sẽ đánh thức ngay cửa sổ chính.
- **Tìm Nhạc Qua Ảnh + Độ Dài (`vision_search.rs` — `Ctrl + I`):** Dán thẳng (`Ctrl + V`) ảnh chụp màn hình TikTok / Reels / Story / trình phát nhạc. Hệ thống kết hợp **Windows Native OCR (`Windows.Media.Ocr`)**, tự động cắt khung vuông ảnh bìa tính **64-bit Perceptual Hash (`dHash`) + RGB Histogram**, và chấm điểm chéo với thanh trượt **Độ dài mục tiêu (`MM:SS ± Δs`)**.
- **Tải Nhạc Offline `.m4a` / `.mp3` Độc Lập Tua Mượt 100% (`mp4_muxer.rs` + `downloader.rs`):** Bộ defragmenter Rust tự động tái cấu trúc phân đoạn HLS `fMP4` (`ftypiso5` + `moof`/`mdat`) thành container chuẩn Apple `M4A (ftypM4A)` có bảng chỉ mục seek `stts / stsc / stsz / stco` hoàn chỉnh, nhúng thẳng bìa `500×500` và thẻ ID3v2.4 / MP4 Ilst qua `lofty`.

### 3. Trải Nghiệm Thị Giác & Tích Hợp Sâu Windows 10/11
- **WebGL2 `32×32` Apple Music Living Light & Karaoke Từng Chữ (4 Nguồn):** Shader GLSL `#version 300 es` siêu nhẹ (`4 KB` VRAM, `0` FBO phụ, tự giữ độ tương phản chữ `>= 8:1` và xả sạch GPU khi đóng) kết hợp tìm lời đồng bộ từ `LRCLib`, `NetEase YRC`, `Lyrist` và `Lyrics.ovh` (timeout `12s` + `AbortHandle` hủy tức thì).
- **9 Chủ Đề Liquid Glass & Chế Độ `Ultra-Lite 2D`:** Chuyển đổi tức thì giữa `Liquid Obsidian`, `Apple Pearl Light`, `Apple Music Velvet`, `Deezer Dark`, `OLED Pitch Black`, `Midnight Navy`, `Nord Arctic`, `Rosé Pine` và `Flat Minimal`, cùng 3 bố cục toàn cục **`List` · `Grid` · `Wave`**.
- **Chạy Nền Siêu Nhẹ & Windows Taskbar Media Controls (`ITaskbarList3`):** Đóng cửa sổ xuống **System Tray** sẽ hủy toàn bộ tiến trình WebView2 và gọi `K32EmptyWorkingSet` xả RAM nền trong khi nhạc vẫn phát không gián đoạn. Hỗ trợ 3 nút `Prev | Play/Pause | Next` ngay trên khung xem trước dưới thanh Taskbar Windows, `SMTC Media Overlay`, `Floating Miniplayer` (`Ctrl + M` kèm chế độ thu mảnh **Winamp Windowshade**), **Discord Rich Presence** và xuất thẻ thống kê **SoundCloud Wrapped `1080×1350` PNG**.
- **Đồng Bộ Tài Khoản & Nhập Playlist 8 Nền Tảng (SSRF-Guarded):** Hỗ trợ dùng ngay không cần đăng nhập (**Guest Mode**) hoặc đăng nhập lưu khóa an toàn trong **Windows Credential Vault** (hỗ trợ cả Web JWT `eyJ...`, Cookie và lệnh `cURL`), cuộn vô tận **Infinite Scroll** trên `Liked Tracks`, đồng bộ CRUD Playlists SoundCloud, đồng bộ lịch sử nghe đa thiết bị và nhập playlist công khai từ `Spotify`, `YouTube`, `YouTube Music`, `Apple Music`, `Deezer`, `Tidal`, `Amazon Music`, `Resso` hoặc danh sách `Nghệ sĩ - Tên bài`.

---

## 🖼️ Thư viện ảnh giao diện (Screenshots)

### 1. Now Playing — WebGL2 `32×32` Living Light & Karaoke Chạy Từng Chữ
<p align="center">
  <img src="docs/screenshots/nowplaying-karaoke.png" alt="Now Playing — Apple Music 32x32 Living Light Shader & Word-by-Word Karaoke Lyrics" width="100%" />
</p>

### 2. Native Desktop Overlays — iOS Dynamic Island & Floating Miniplayer (`Windowshade`)
<p align="center">
  <img src="docs/screenshots/dynamic-island-miniplayer.png" alt="Fixed Top-Center Dynamic Island & Floating Miniplayer Windowshade" width="100%" />
</p>

### 3. Tìm Nhạc Qua Ảnh OCR + Độ Dài (`Ctrl + I`) & Tải Nhạc Offline `.M4A` / `.MP3`
| Tìm nhạc qua Ảnh chụp màn hình (`Windows.Media.Ocr` + `dHash`) | Tải nhạc Offline HQ (`500×500` Cover + Seekable `M4A`/`MP3`) |
| :---: | :---: |
| <img src="docs/screenshots/vision-ocr-search.png" alt="Vision OCR & Duration Search" width="100%" /> | <img src="docs/screenshots/offline-downloads.png" alt="Standalone Seekable M4A/MP3 Offline Downloads" width="100%" /> |

### 4. Studio Equalizer 10 Băng Tần, 9 Chủ Đề (`Apple Pearl Light`) & So Sánh Phiên Bản
| 10-Band RBJ Biquad Equalizer + Auto-Headroom | 9 Chủ đề Liquid Glass (`Apple Pearl Light`) |
| :---: | :---: |
| <img src="docs/screenshots/studio-equalizer.png" alt="10-Band RBJ Biquad Equalizer" width="100%" /> | <img src="docs/screenshots/themes-pearl-light.png" alt="9 Themes including Apple Pearl Light" width="100%" /> |

<details>
<summary><b>Xem thêm: Hộp thoại What's New & So sánh Phiên bản Cũ ↔ Mới (<code>v0.9.0-rc.3</code>)</b></summary>
<br />
<p align="center">
  <img src="docs/screenshots/whats-new-compare.png" alt="In-App What's New & Old-vs-New Version Comparison Modal" width="92%" />
</p>
</details>

---

## ⌨️ Bảng phím tắt (Keyboard Shortcuts)

| Phím tắt | Chức năng |
| :--- | :--- |
| `Space` | Phát / Tạm dừng nhạc |
| `←` / `→` hoặc `J` / `L` | Tua nhanh `-5 giây` / `+5 giây` |
| `Ctrl + ←` / `Ctrl + →` | Chuyển bài trước / Bài tiếp theo |
| `K` | Mở sân khấu **Now Playing & Karaoke chạy từng chữ** |
| `B` | Đánh dấu nhanh mốc thời gian hiện tại vào **Tracklist Bookmarks** |
| `Kéo chuột phải trên thanh tua` | Khoanh vùng lặp đoạn **`A–B Loop`** *(bấm chuột phải đơn để hủy lặp)* |
| `M` / `Cuộn chuột trên biểu tượng Loa` | Tắt tiếng nhanh / Tăng giảm âm lượng mượt `±5%` |
| `Ctrl + V` *(ở bất kỳ đâu)* | Tự động nhận diện, phân giải & phát ngay link SoundCloud từ Clipboard |
| `Ctrl + I` | Mở cửa sổ **Tìm nhạc qua Ảnh + Độ dài (Vision OCR)** |
| `Ctrl + K` | Đưa con trỏ vào ô Tìm kiếm nhanh |
| `Ctrl + M` | Chuyển sang **Floating Miniplayer** *(góc dưới-phải màn hình)* |
| `?` | Mở bảng tra cứu phím tắt nhanh |
| `Ctrl + Alt + D` *(Toàn cục)* | Bật / Tắt viên nang **Dynamic Island** từ mọi ứng dụng |
| `Ctrl + Alt + Space / ← / →` *(Toàn cục)* | Phát-Tạm dừng / Bài trước / Bài kế tiếp ngay cả khi đang chơi game hoặc ẩn dưới Tray |

---

## 🏗️ Kiến trúc kỹ thuật

```text
soundcloud-rs/
├── crates/sc-core/             # Nhân xử lý trung tâm thuần Rust (UI-agnostic)
│   ├── src/api.rs              # SoundCloud API v2 client, __sc_hydration client_id rotation, HLS AES-128
│   ├── src/audio.rs            # Luồng âm thanh rodio/cpal, Go+/DRM auto-skip, A-B loop, Sleep Timer
│   ├── src/stream_source.rs    # Bộ đệm ProgressiveAudioBuffer & giải mã Symphonia đa định dạng
│   ├── src/eq.rs               # Ngân hàng lọc số 10-band RBJ Biquad + Auto-Headroom chống clip
│   ├── src/mp4_muxer.rs        # Bộ giải phân mảnh fMP4 (moof/mdat) -> M4A độc lập có bảng seek stco/stsz
│   ├── src/downloader.rs       # Tải hàng loạt đa luồng + nhúng ảnh bìa 500x500 & thẻ ID3/MP4 (lofty)
│   ├── src/vision_search.rs    # Windows.Media.Ocr + 64-bit dHash + RGB Histogram + Duration scorer
│   ├── src/lyrics.rs           # Bộ hợp nhất Karaoke 4 nguồn (12s timeout + AbortHandle)
│   ├── src/importer.rs         # Nhập playlist công khai 8 nền tảng có khóa chống SSRF tuyệt đối
│   └── src/storage.rs          # Lưu trữ nguyên tử, Windows Credential Vault, SHA-256 & Working-Set trim
├── src-app/                    # Desktop Shell & Tích hợp Hệ điều hành Windows
│   ├── src/main.rs             # Quản lý đa cửa sổ (Main / Miniplayer / Dynamic Island / OAuth) & CLI
│   ├── src/island_win32.rs     # Bộ biến hình khung cửa sổ Win32 60fps cho Dynamic Island cố định đỉnh
│   ├── src/win_taskbar.rs      # COM ITaskbarList3 Thumbnail Media Buttons & tính toán vùng rcWork
│   ├── src/tray_media.rs       # System Tray, Windows SMTC Media Controls & Global Hotkeys
│   └── src/rpc.rs              # Giao thức nội bộ http://sc.localhost/api/* có kiểm tra Origin nghiêm ngặt
└── ui/                         # Giao diện React 19 + TypeScript + TailwindCSS v4 (nhúng tĩnh qua rust-embed)
    └── src/components/         # LivingLightCanvas (WebGL2), CinemaVisualizer, SettingsStudio, VisionSearch...
```

---

## 🔒 Quyền riêng tư & Kiểm định toàn vẹn (`--verify-sha256`)

- **Zero Telemetry:** Không thu thập dữ liệu người dùng, không quảng cáo, không tự động tải file thực thi ngầm.
- **Bảo mật khóa đăng nhập:** `oauth_token` được cất trong **Windows Credential Vault (`PasswordVault`)** và luôn bị lược bỏ (`oauth_token: null`) khỏi mọi gói tin RPC trả về tầng giao diện. Các dịch vụ phụ trợ (tìm lời Karaoke, nhập Playlist 8 nền tảng, Discord RPC) tuyệt đối không bao giờ nhận token SoundCloud của bạn.
- **Kiểm định chữ ký FIPS 180-4 SHA-256 độc lập:** Mọi bản build của `soundcloud-rs.exe` có thể tự tính và đối chiếu mã băm nhị phân trực tiếp từ dòng lệnh (hoặc xem ngay tại `Settings → About & Wrapped`):

```powershell
# In mã băm SHA-256 của file thực thi hiện tại
Start-Process -FilePath '.\target\release\soundcloud-rs.exe' -ArgumentList '--verify-sha256' -RedirectStandardOutput "$env:TEMP\sha256.txt" -Wait -NoNewWindow
Get-Content "$env:TEMP\sha256.txt"

# Hoặc đối chiếu trực tiếp với tệp SHA256SUMS.txt
.\target\release\soundcloud-rs.exe --verify-sha256 .\target\release\soundcloud-rs.exe .\SHA256SUMS.txt
```

---

## 🚀 Build & Chạy từ mã nguồn

### Yêu cầu môi trường
- **Hệ điều hành:** Windows 10 hoặc Windows 11 (`x86_64`, có sẵn Microsoft Edge WebView2 Runtime).
- **Công cụ build:** [Rust stable](https://rustup.rs/) (`1.80+`, MSVC hoặc GNU toolchain) và [Node.js](https://nodejs.org/) (`20+` / `22+`).

### Biên dịch & Khởi chạy 1 lệnh
```powershell
git clone https://github.com/CHIP2502/soundcloud-rs.git
cd soundcloud-rs

# Đóng gói giao diện React (ui/dist), biên dịch nhị phân Release tối ưu LTO và khởi chạy
.\build.ps1 -Run
```

### Chạy bộ kiểm thử tự động QA & Security Pentest (11 Suites)
```powershell
cargo run --release -p sc-core --example qa_pentest_v09
```

---

## 📄 Giấy phép (License)

Dự án độc lập phục vụ mục đích học tập & trải nghiệm cá nhân, không liên kết chính thức với SoundCloud. Phát hành theo giấy phép [MIT License](LICENSE).
