# Windows OS Support Plan

> **Goal:** Bring Aura-Lune natively to **Windows 10/11 (`x86_64-pc-windows-msvc`)** with full real-time DSP, audio quality, and security parity — with clean OS separation (traits + platform modules, zero `#[cfg]` sprawl in business logic) and a simplified single-channel release pipeline.

---

## 1. Scope, Simplifications & Architectural Decisions

Aura-Lune's core (**Tauri 2**, **React 19**, **Rust**, **SQLite/sqlx**, **GStreamer 0.25**, **lofty**, **reqwest + rustls**, **tract-onnx**) is already cross-platform, and `src-tauri/src/main.rs` (`windows_subsystem = "windows"`) plus `src-tauri/icons/icon.ico` are already in place.

To keep the port lean and maintainable long-term:

| Decision | Choice | Why |
|---|---|---|
| **Release model** | **Stable releases only (`main` → `vX.Y.Z`); retire rolling `dev-build` releases** | Post-2.0, `dev-build` CI/CD adds dual-channel updater code, `auralune-dev` side-by-side identity logic, and a ~1 GB cache family per OS with little payoff. `dev` stays the integration branch with fast lint/test checks; only `main` builds and publishes release bundles (Linux + Windows). |
| **Target ABI & installers** | **`x86_64-pc-windows-msvc`**, **NSIS `.exe`** + **Portable `.zip`** | Matches WebView2, GStreamer MSVC, and Tauri bundlers. Defer `aarch64` Windows and `.msi`. |
| **DSP native libs** | **`vcpkg` manifest (`x64-windows-static-md`)** for Rubber Band & SoundTouch | Statically links both C/C++ DSP engines into the binary — **zero extra DSP DLLs** to stage or ship. Only GStreamer runtime DLLs need bundling. |
| **Windows OS integration** | **GStreamer `wasapi2sink` + `GstDeviceMonitor`**, **`rfd`** for dialogs, and one slim **`windows`** crate | `GstDeviceMonitor` guarantees 1:1 device IDs with `wasapi2sink` (no COM device code); `rfd` keeps existing `dialogs.rs` IPC signatures intact; one `windows` crate covers `MessageBoxW`, `ShellExecuteW`, `SHOpenFolderAndSelectItems`, Known Folders, Credential Manager, DirectWrite fonts, DXGI GPU probe, and SMTC. |
| **WebView2 media protocol** | **`useHttpsScheme: true`** (`https://auralune-media.localhost/...`) | Keeps CSP strictly free of `http://` and prevents mixed-content/CORS friction for covers, wallpapers, and Recap audio/canvas. |

### Explicitly Deferred (Post-v1 Windows)
- Windows Named Pipe CLI control IPC (Waybar/FIFO/Unix socket are Linux tiling-WM features; clean no-ops on Windows).
- WASAPI Exclusive Mode (ship rock-solid WASAPI2 Shared Mode first; add Exclusive Mode after verifying sample-rate switching and device-busy recovery).
- Windows ARM64 (`aarch64-pc-windows-msvc`) and enterprise `.msi` bundles.

---

## 2. Platform Separation Architecture (Interfaces vs. Module Boundaries)

Avoid both extremes: **scattered `#[cfg(target_os = ...)]` inside business logic** (hard to read, easy to break the other OS) and **over-engineered Java-style `IPlatformService` god-objects** (unnecessary dynamic dispatch for stateless OS calls).

Following idiomatic Rust (`std::sys::pal` and Aura-Lune's own `PlaybackHostBridge` / `DownloadProvider` traits), enforce **one strict boundary rule**:

> **Rule:** Application logic (`app_init.rs`, `playback/*`, `desktop_sync.rs`, `status.rs`, `shutdown.rs`, `discord_rpc/worker.rs`, `commands/*`) must contain **zero** `#[cfg(target_os = ...)]` blocks. All OS differences live behind either a **trait** (when stateful, mockable, or runtime-optional) or a **platform module façade** (`mod.rs` + `linux.rs` / `windows.rs` with identical signatures).

### A. Where Traits ("Interfaces") Fit Best

Use Rust traits where there is **lifecycle state, runtime fallback, or testability value**:

1. **`MediaControls` trait (`crates/desktop-integration/src/media_controls/mod.rs`)**
   - Replaces `Option<Arc<MprisController>>` across `AppState`, `app_init.rs`, `desktop_sync.rs`, `radio_covers.rs`, `status.rs`, and `playback/mod.rs`.
   - Implementations:
     - `linux.rs` → `MprisMediaControls` (wraps existing D-Bus MPRIS controller)
     - `windows.rs` → `SmtcMediaControls` (WinRT `SystemMediaTransportControls` wired to `PlaybackHostBridge`)
     - `noop.rs` → `NoopMediaControls` (headless sessions, tests, unsupported OS)
   - `AppState` holds `pub media_controls: Arc<dyn MediaControls>` — callers never check `Option` or OS.
   - Contract: `update_track(&self, MediaTrackInfo)`, `update_playback_status(&self, PlaybackState)`, `update_volume(&self, f64)`, `emit_seeked(&self, u64)`, `is_active(&self) -> bool`, `backend_name(&self) -> &'static str`.
   - **Test benefit:** unit-test `desktop_sync` / `radio_covers` with a mock `MediaControls` without D-Bus.

2. **`SecretStore` trait (`src-tauri/src/platform/secrets/mod.rs`)**
   - Implementations:
     - `linux.rs` → `LinuxSecretService` (`dbus-secret-service`)
     - `windows.rs` → `WindowsCredentialManager` (`CredReadW`/`CredWriteW`/`CredDeleteW`)
     - Shared fallback → private `.secrets.json` when the OS store is unavailable.
   - Contract: `get(&self, key: &str) -> Option<String>`, `set(&self, key: &str, value: &str) -> bool`, `delete(&self, key: &str)`.
   - **Test benefit:** test `hydrate_and_migrate_provider_secrets` with an in-memory `MockSecretStore` on any OS.

3. **`DiscordIpcStream` transport boundary (`crates/desktop-integration/src/discord_rpc/transport/`)**
   - `worker.rs` becomes 100% OS-agnostic, operating on `AsyncRead + AsyncWrite + Unpin + Send`.
   - `transport/unix.rs` discovers `$XDG_RUNTIME_DIR` / Flatpak / Snap / `/run/user/<uid>` / `/tmp` sockets and connects `UnixStream`.
   - `transport/windows.rs` connects `\\.\pipe\discord-ipc-{0..9}` via `tokio::net::windows::named_pipe::ClientOptions`.

### B. Where Platform Module Façades (`mod.rs` + `linux.rs` + `windows.rs`) Fit Best

For stateless OS calls and compile-time-only backends, keep zero runtime overhead by exposing a fixed signature from `mod.rs` and selecting `#[cfg(target_os = "linux")] mod linux;` vs `#[cfg(target_os = "windows")] mod windows;` (each exporting the exact same items as `imp`):

```text
crates/audio-engine/src/
├── device/
│   ├── mod.rs          # Public DeviceManager façade + pure pactl/sink parsers (tested on all OSes)
│   ├── linux.rs        # pactl list cards/sinks, set-card-profile, Bluetooth codecs, Pro Audio
│   └── windows.rs      # gst::DeviceMonitor (Audio/Sink); unsupported errors for Linux card profiles
├── pipeline/sink/
│   ├── mod.rs          # build_audio_sink(), target_property(), active_output_device()
│   ├── linux.rs        # pulsesink -> pipewiresink -> autoaudiosink
│   └── windows.rs      # wasapi2sink -> wasapisink -> autoaudiosink
├── private_dir/
│   ├── mod.rs          # ensure_private_dir(), fallback_base_dir()
│   ├── unix.rs         # /proc/self UID + 0o700 verification
│   └── windows.rs      # %LOCALAPPDATA%\auralune directory verification
└── gpu/
    ├── mod.rs          # detect_acceleration_provider() (extracted from model_manager.rs)
    ├── linux.rs        # /dev/kfd, /proc/driver/nvidia/version, /dev/dri/renderD128
    └── windows.rs      # CUDA (nvcuda.dll) / DXGI adapter probe

crates/desktop-integration/src/
├── media_controls/     # MediaControls trait: mod.rs, linux.rs (MPRIS), windows.rs (SMTC), noop.rs
├── discord_rpc/        # worker.rs (portable) + transport/{mod.rs, unix.rs, windows.rs}
└── shell_ipc/          # Desktop bar & shell IPC façade:
    ├── mod.rs          # start_control_ipc(), write_status(), cleanup_status(), status_paths()
    ├── linux.rs        # runtime_dir, Waybar JSON, FIFO ctl, Unix domain socket
    └── stub.rs         # Clean no-ops on non-Linux (keeps execute_command_with_bridge portable)

src-tauri/src/platform/
├── mod.rs              # PlatformCapabilities, current_platform(), module re-exports
├── env/                # init_environment(), configure_webview(), host_command(), lower_child_priority()
│   ├── mod.rs          # + managed_tool_path(), find_executable_in_path()
│   ├── linux.rs        # AppImage env strip, WebKit2GTK, mallopt, nice/ioprio, GStreamer paths
│   └── windows.rs      # Bundled GStreamer PATH/';', CREATE_NO_WINDOW, .exe/PATHEXT, thread priority
├── paths/              # home_dir(), app_dirs(), default_music_dir(), default_downloads_dir()
│   ├── mod.rs
│   ├── linux.rs        # HOME + XDG_*
│   └── windows.rs      # USERPROFILE + LOCALAPPDATA/APPDATA + Win32 Known Folders
├── dialogs/            # pick_folder/files/image/save/custom, open_containing_folder, open_external_url, report_fatal_error
│   ├── mod.rs
│   ├── linux.rs        # kdialog / zenity / dolphin / dbus-send / xdg-open
│   └── windows.rs      # rfd + SHOpenFolderAndSelectItems + ShellExecuteW + MessageBoxW
├── secrets/            # SecretStore trait: mod.rs, linux.rs (D-Bus), windows.rs (Credential Manager)
├── fonts/              # list_system_fonts(): mod.rs (pure parser) + linux.rs (fc-list) + windows.rs (DirectWrite)
├── notifications/      # show_notification(): mod.rs + linux.rs (notify-send) + windows.rs (WinRT Toast)
├── icons/              # sync_os_desktop_identity(): mod.rs + linux.rs (hicolor/.desktop) + windows.rs (no-op)
├── health/             # probe_audio_backend(): mod.rs + linux.rs (pw-cli) + windows.rs (WASAPI/Gst)
├── browser/            # detect_default_browser(): mod.rs + linux.rs (xdg-*) + windows.rs (Registry ProgId)
└── updater/            # classify_install(), install_and_restart(): mod.rs + linux.rs (AppImage) + windows.rs (NSIS)
```

### C. Parameterized Pure Logic (Cross-Tested on Linux CI!)

Never hide pure business rules behind `#[cfg(windows)]` where Linux developers can't test them. Parameterize a tiny `TargetOs` / `PathFlavor` enum (`Linux` / `Windows`, defaulting to `TargetOs::CURRENT`) in:
- `crates/domain/src/paths.rs` — test Windows `C:\Windows`, `\\?\`, case-insensitive `.SECRETS.JSON`, and `CON`/`NUL` rules **directly on Linux CI**.
- `src-tauri/src/commands/tools/versions.rs` — `ytdlp_asset_name(os, arch)` and `deno_asset_name(os, arch)` unit-tested for both OSes on every run.
- `src-tauri/src/updater/check.rs` — `select_asset(assets, os, prefer_bazzite)` unit-tested for both `.AppImage` and `*-setup.exe` on every run.
- `src-tauri/src/media_protocol.rs` — `parse_media_route()` unit-tested for both `auralune-media://localhost/...` and `https://auralune-media.localhost/...`.

### D. Frontend Capability Contract (`src/utils/platform.ts`)

Expose a single `PlatformCapabilities` DTO from Rust (fetched once at startup alongside `get_build_info`), so React views check **capabilities**, never OS strings:
- `platform`: `'linux' | 'windows' | 'macos'`
- `audioBackendLabel`: `'PipeWire' | 'PulseAudio' | 'WASAPI'`
- `mediaControlsLabel`: `'MPRIS v2 D-Bus' | 'Windows SMTC'`
- `supportsCardProfiles`, `supportsBluetoothCodecs`, `supportsWaybarIpc`, `supportsFifoIpc`
- `mediaOrigin`: `'auralune-media://localhost' | 'https://auralune-media.localhost'`

---

## 3. Complete Blocker & Gap Inventory

### A. Compile-Time Blockers
| File(s) | Current Linux Coupling | Target Module |
|---|---|---|
| `crates/desktop-integration/Cargo.toml` | Unconditional `mpris-server`, `libc` | Guard `mpris-server` (`target_os = "linux"`), `libc` (`unix`) |
| `crates/desktop-integration/src/{control_ipc,waybar,runtime_dir,mpris}.rs` | `std::os::unix::*`, `UnixListener`, `mkfifo`, `libc::O_NONBLOCK`, `mpris_server` | Refactor into `media_controls/` trait + `shell_ipc/` façade |
| `crates/desktop-integration/src/discord_rpc/{socket,worker}.rs` | `UnixStream`, `XDG_RUNTIME_DIR`, `/tmp`, `MetadataExt::uid` | Extract `discord_rpc/transport/{unix,windows}.rs` |
| `crates/audio-engine/src/private_dir.rs` | `std::os::unix::fs::*`, `/proc/self`, `0o700` | Split into `private_dir/{mod,unix,windows}.rs` |
| `crates/dsp-rubberband/build.rs`, `crates/dsp-soundtouch/build.rs` | Hardcoded `/usr/include/soundtouch` & `pkg-config`-only lookup | Keep `pkg-config` on Unix; add `vcpkg` / MSVC lookup on Windows |
| `src-tauri/src/updater/install.rs` | `std::os::unix::fs::PermissionsExt`, `std::os::unix::process::CommandExt` | Move behind `platform/updater/{mod,linux,windows}.rs` |

### B. Runtime, Path & WebView2 Gaps
| Area | Existing File(s) | Target Abstraction & Windows Solution |
|---|---|---|
| **Audio sink** | `crates/audio-engine/src/pipeline/{graph,output}.rs` | `pipeline/sink/{linux,windows}.rs` → `wasapi2sink` → `wasapisink` → `autoaudiosink`; verify `device` property |
| **Audio devices** | `crates/audio-engine/src/device.rs` | `device/{mod,linux,windows}.rs` → `gst::DeviceMonitor` (`Audio/Sink`); empty `list_cards()` |
| **Path safety** | `crates/domain/src/paths.rs` | Pure `PathFlavor`: Windows system dirs, reserved names (`CON`/`NUL`/…), case-insensitive checks, `\\?\` stripping |
| **User/App dirs** | `commands/paths.rs`, `downloads/src/lib.rs`, `library/src/cover_finder.rs`, `audio-engine/src/model_manager.rs`, `commands/playback/mod.rs`, `commands/ytdlp_downloads/args.rs` | `platform/paths/{linux,windows}.rs` (`USERPROFILE`, `LOCALAPPDATA`, `APPDATA`, Known Folders `FOLDERID_Music`/`FOLDERID_Downloads`); keep models/caches in `%LOCALAPPDATA%` |
| **File URIs** | `crates/audio-engine/src/uri.rs`, `src/utils/mediaUrl.ts` | Strip `\\?\` verbatim prefix before URI/display; fix `file:///C:/...` leading slash |
| **Process env** | `src-tauri/src/setup/linux_env.rs` | `platform/env/{linux,windows}.rs`: bundled GStreamer `PATH`/plugin dir (`;` sep), `.exe` + `PATHEXT`, `CREATE_NO_WINDOW` (`0x0800_0000`) |
| **Fatal / Dialogs** | `src-tauri/src/setup/fatal.rs`, `src-tauri/src/commands/dialogs.rs` | `platform/dialogs/{linux,windows}.rs`: `rfd`, `SHOpenFolderAndSelectItems`, `ShellExecuteW`, `MessageBoxW` |
| **Icons / Sandbox** | `commands/system_icons.rs`, `setup/sandbox.rs` | `platform/icons/{linux,windows}.rs`; `is_flatpak()` → `false` on non-Linux |
| **Media protocol** | `media_protocol.rs`, `themes.rs`, `radio_covers.rs`, `desktop_sync.rs`, `mediaUrl.ts`, `tauri.conf.json`, `security_config_test.rs` | `useHttpsScheme: true` (`https://auralune-media.localhost/...`); centralized origin helper; scoped CSP (no plain `http://`) |
| **Media controls** | `crates/desktop-integration/src/mpris.rs`, `src-tauri/src/setup/app_init.rs` | `MediaControls` trait (`MprisMediaControls` / `SmtcMediaControls` / `NoopMediaControls`) |
| **Secrets** | `commands/integrations/search/secrets.rs` | `SecretStore` trait (`LinuxSecretService` / `WindowsCredentialManager`) |
| **Fonts / Toasts** | `commands/fonts.rs`, `commands/system.rs` | `platform/fonts/` (DirectWrite), `platform/notifications/` (WinRT Toast + `AppUserModelID`) |
| **External tools** | `commands/tools/{mod,versions,install}.rs`, `crates/metadata/src/acoustid.rs` | Parameterized `TargetOs` asset names (`yt-dlp.exe`, `deno-x86_64-pc-windows-msvc.zip` / `deno.exe`), `fpcalc.exe` + `CREATE_NO_WINDOW` |
| **Browser cookies** | `commands/integrations/search/auth_browser.rs` | `platform/browser/{linux,windows}.rs`: Registry `UserChoice\ProgId` + note Chrome/Edge v127+ ABE limitation |
| **GPU / Health / UI** | `model_manager.rs`, `commands/system.rs`, `AudioHealthCheckModal.tsx`, `AudioPathInspectorModal.tsx`, `PlayerToolbar.tsx`, `BigScreenHud.tsx`, `RadioView.tsx`, `AboutSettingsView.tsx`, `src/locales/*.json` | `gpu/{linux,windows}.rs`, `platform/health/{linux,windows}.rs`, `PlatformCapabilities` + 11-locale updates |

---

## 4. Execution Plan (4 Phases)

### Phase 0: Retire `dev-build` CI/CD & Validate Windows Native Toolchain

**Goal:** Simplify CI/updater to a single stable release track first, and prove Windows MSVC links GStreamer + Rubber Band + SoundTouch.

1. **Retire rolling `dev-build` releases (standalone cleanup PR on `dev`):**
   - `.github/workflows/ci.yml`: remove `build-dev-appimage` and `publish-dev-release` jobs, remove `build-dev-appimage` from `prune-caches.needs`, and drop dev-release notes steps. `dev` runs **checks only**; `main` builds and publishes stable `vX.Y.Z` releases.
   - `package.json`: remove `build:dev:remote`.
   - `src-tauri/src/updater/{mod,check,install}.rs` & `src-tauri/src/commands/updates.rs`: drop `DEV_RELEASE_TAG`, `DEV_APPIMAGE_NAME`, `dev`-channel commit checks, and `auralune-dev` target paths; keep single-channel semver checks against `releases/latest`.
   - `src-tauri/src/commands/system_icons.rs` & `crates/downloads/src/lib.rs`: remove `auralune-dev` dual-identity branches (keep `src/data/changelog.json`'s `"isDev": true` staging entry — `release:prepare` still uses it).
   - Update `docs/developer/release-pipeline.md`, `AGENTS.md`, and updater tests (`src/hooks/useUpdateManager.test.ts`, `src-tauri/tests/updates_test.rs`).
2. **Windows native dependency spike (local Windows 11 VM/PC or CI runner):**
   - Install VS Build Tools (MSVC x64), Rust (`1.100.1`, `x86_64-pc-windows-msvc`), Node 22, and GStreamer MSVC 64-bit (**runtime + devel** MSIs).
   - Run `gst-inspect-1.0.exe` to confirm required elements exist in the official MSVC build:
     - `wasapi2sink`, `wasapisink`, `uridecodebin`, `queue`, `audioconvert`, `audioresample`, `capsfilter`, `volume`, `equalizer-10bands`, `equalizer-nbands`, `audiodynamic`, `spectrum`, `rglimiter`, `freeverb`, `bs2b` (`graph.rs` already tolerates missing `freeverb`/`bs2b`; verify `rglimiter`), and decoders (`flacdec`, `mpg123audiodec`/`avdec_mp3`, `vorbisdec`, `opusdec`, `faad`/`avdec_aac`, `wavparse`).
   - Add `vcpkg.json` (`rubberband`, `soundtouch`) using `x64-windows-static-md` and update `crates/dsp-rubberband/build.rs` and `crates/dsp-soundtouch/build.rs` for MSVC linking (preserving `pkg-config` on Unix).
   - Audit bundled GStreamer plugin licenses (`gst-plugins-ugly`/`gst-libav`) against `GPL-3.0-or-later` and document in `docs/third-party-licenses.md`.

**Exit criteria:** Single-channel Linux CI is green; `dsp-rubberband` and `dsp-soundtouch` compile and link statically on Windows MSVC.

---

### Phase 1: Establish Platform Boundaries, Compile & Run Core App on Windows

**Goal:** Refactor Linux-only code into clean traits/platform modules (keeping Linux green at every commit), pass `cargo check --workspace --all-targets --all-features` on Windows, and play audio through WASAPI2 with full DSP and WebView2 media loading.

1. **Create crate & host platform boundaries (can be done & verified on Linux first!):**
   - `crates/desktop-integration`: guard `mpris-server`/`libc` in `Cargo.toml`; introduce `MediaControls` trait (`media_controls/{mod,linux,windows,noop}.rs`), `shell_ipc/{mod,linux,stub}.rs`, and `discord_rpc/transport/{mod,unix,windows}.rs`. Wire `AppState.media_controls: Arc<dyn MediaControls>`.
   - `crates/audio-engine`: split `device/{mod,linux,windows}.rs`, `pipeline/sink/{mod,linux,windows}.rs`, `private_dir/{mod,unix,windows}.rs`, and `gpu/{mod,linux,windows}.rs`; point `model_manager.rs` at `%LOCALAPPDATA%\auralune` on Windows.
   - `src-tauri/src/platform/`: introduce `env/`, `paths/`, `dialogs/`, `icons/`, `updater/` module boundaries so existing Linux logic moves into `linux.rs` files with zero behavioral change on Linux.
2. **Implement Windows core backends:**
   - `pipeline/sink/windows.rs` (`wasapi2sink` → `wasapisink` → `autoaudiosink`) + verify `pipeline/output.rs` device switching/unplug recovery.
   - `device/windows.rs` (`gst::DeviceMonitor` for `Audio/Sink`).
   - `platform/env/windows.rs`: bundled `<exe_dir>\gstreamer\` detection (`PATH`/plugin dir with `;` sep, `GST_PLUGIN_SCANNER_1_0`, versioned `GST_REGISTRY_1_0`), `.exe` + `PATHEXT`, `CREATE_NO_WINDOW` (`0x0800_0000`) on all child spawns.
   - `platform/paths/windows.rs`: `USERPROFILE`, `LOCALAPPDATA`, `APPDATA`, Win32 Known Folders (`FOLDERID_Music`, `FOLDERID_Downloads`).
   - `platform/dialogs/windows.rs`: `rfd` pickers, `SHOpenFolderAndSelectItems`, `ShellExecuteW`, Win32 `MessageBoxW` for fatal errors.
   - `platform/icons/windows.rs` (no-op for hicolor/`.desktop`) & `sandbox::is_flatpak()` (`false`).
3. **Cross-platform path & URI hardening:**
   - Add `strip_verbatim_prefix` (`\\?\C:\...` → `C:\...`, `\\?\UNC\...` → `\\...`) after `canonicalize()` in `commands/paths.rs`, `audio-engine/uri.rs`, and `metadata/acoustid.rs`.
   - Update `crates/domain/src/paths.rs` with `PathFlavor` (Windows system dirs, reserved names, case-insensitive matching) + unit tests running on Linux CI.
   - Fix `file:///C:/...` in `crates/audio-engine/src/uri.rs` and `src/utils/mediaUrl.ts`.
   - Audit filename sanitization in renamer/downloads (`< > : " / \ | ? *`, trailing dots/spaces) and verify GStreamer releases file handles on `State::Null` before tag edits/renames (`ERROR_SHARING_VIOLATION`).
4. **WebView2 custom protocol (`auralune-media`) & CSP:**
   - Enable `useHttpsScheme: true` (`https://auralune-media.localhost/...`) on Windows; centralize origin construction in `media_protocol.rs` and `src/utils/mediaUrl.ts`.
   - Update `parse_media_route`, `themes.rs`, `radio_covers.rs`, `desktop_sync.rs`, `queueTrackMeta.ts`, and `useRecapSoundtrack.ts`.
   - Update CSP and `src-tauri/tests/security_config_test.rs` to permit `https://auralune-media.localhost` while forbidding bare `http://`.
   - Verify `visible: false` + `reveal_main_window` (no white flash), Recap canvas/WebAudio CORS, and 125%/150% DPI scaling.

**Exit criteria:** Linux suite stays 100% green; Windows dev build (`npm run tauri dev`) plays FLAC/MP3/Opus/WAV with Rubber Band, SoundTouch, EQ, covers, wallpapers, and native dialogs.

---

### Phase 2: Windows Desktop Parity & Capability-Driven UI

**Goal:** Fill in the remaining Windows platform module implementations behind the Phase 1 interfaces and adapt UI copy cleanly.

1. **Media controls & Discord RPC:**
   - `media_controls/windows.rs`: WinRT `SystemMediaTransportControls` attached to the main window `HWND` (play/pause/stop/next/prev/seek + artwork/timeline).
   - `discord_rpc/transport/windows.rs`: verify named-pipe handshake, `SET_ACTIVITY`, seeking, loop reset, and reconnect backoff against Windows Discord.
2. **Credentials, fonts, notifications, GPU & priority:**
   - `platform/secrets/windows.rs`: `WindowsCredentialManager` (`CredReadW`/`CredWriteW`/`CredDeleteW` under `com.auralune.player:<key>`).
   - `platform/fonts/windows.rs`: DirectWrite `IDWriteFactory::GetSystemFontCollection`.
   - `platform/notifications/windows.rs`: WinRT Toast notifications (`AppUserModelID = com.auralune.player`).
   - `audio-engine/src/gpu/windows.rs`: CUDA (`nvcuda.dll`) / DXGI adapter detection.
   - `platform/env/windows.rs` & `sound_analysis.rs`: optional `BELOW_NORMAL_PRIORITY_CLASS` / `THREAD_PRIORITY_BELOW_NORMAL`.
3. **External tools & browser cookies:**
   - `commands/tools/{mod,versions,install}.rs`: parameterized `TargetOs` asset names (`yt-dlp.exe`, `deno-x86_64-pc-windows-msvc.zip` with entry `deno.exe`), SHA-256 checks, graceful file-in-use retry on update.
   - `crates/metadata/src/acoustid.rs`: `fpcalc.exe`, `CREATE_NO_WINDOW`, stripped `\\?\` paths.
   - `platform/browser/windows.rs`: Registry `UserChoice\ProgId` + Windows profile dirs; surface a clear UI hint when Chrome/Edge v127+ App-Bound Encryption blocks cookie decryption (recommend Firefox or manual cookie sign-in).
4. **Health check & capability-driven frontend:**
   - `platform/health/{linux,windows}.rs` + extend `AudioSystemHealthDto` & `BuildInfo` (`tauri-ipc-feature` skill + `npm run gen:commands`) with `PlatformCapabilities`.
   - Replace hardcoded PipeWire/Dolphin/Waybar/MPRIS/AppImage UI strings in `AudioHealthCheckModal.tsx`, `AudioPathInspectorModal.tsx`, `PlayerToolbar.tsx`, `BigScreenHud.tsx`, `RadioView.tsx`, `AboutSettingsView.tsx`, `SettingsModal.tsx`, and all 11 locales (`src/locales/*.json` via `i18n-and-changelog` skill).
   - Gate PipeWire-only card profile / Bluetooth codec controls via `caps.supportsCardProfiles` / `caps.supportsBluetoothCodecs`.

**Exit criteria:** SMTC, Discord RPC, Tray, Toasts, Credential Manager, DirectWrite fonts, external tools, and platform-adaptive UI all work natively on Windows.

---

### Phase 3: Self-Contained Packaging, Single-Channel Updater & CI/Release

**Goal:** Ship self-contained Windows installers and portable `.zip` builds from `main` alongside Linux, guarded by Windows CI.

1. **Windows Tauri config (`src-tauri/tauri.windows.conf.json`):**
   - Merged automatically by Tauri 2 on Windows; inherits `version` from `tauri.conf.json` (zero extra work for `bump-version.sh` / `release.mjs`).
   - Configure `bundle.targets: ["nsis"]`, `nsis.installMode: "currentUser"`, `webviewInstallMode: { "type": "downloadBootstrapper" }`, `installerIcon: "icons/icon.ico"`, `fileAssociations` (`.flac`, `.mp3`, `.wav`, `.ogg`, `.opus`, `.m4a`, `.aac`, `.wv`, `.ape`, `.aiff`), `AppUserModelID`, and `<longPathAware>true</longPathAware>` manifest.
2. **GStreamer staging & clean-machine verification:**
   - `packaging/windows/stage-deps.ps1`: copy only allow-listed GStreamer runtime DLLs, required plugin DLLs, `gst-plugin-scanner.exe`, and VC++ runtime DLLs into bundle resources (Rubber Band & SoundTouch are statically linked).
   - `packaging/windows/verify-bundle.ps1`: mirror `verify-appimage.sh` — probe staged binary with `PATH` cleared to `C:\Windows\System32` only.
   - Produce both **NSIS installer** (`Auralune_<ver>_x64-setup.exe`) and **Portable `.zip`** (`Auralune_<ver>_x64-portable.zip`).
3. **Single-channel Windows updater (`platform/updater/windows.rs`):**
   - Add `InstallKind::WindowsNsis` and `InstallKind::WindowsPortable`.
   - `check.rs`: pick `*-setup.exe` on Windows (`releases/latest` only).
   - `platform/updater/windows.rs`: verify GitHub HTTPS + SHA-256 + PE `MZ` header, download to `%LOCALAPPDATA%\auralune\updates\`, launch NSIS detached, and exit Aura-Lune cleanly so single-instance and exe handles release before upgrade.
4. **Test portability & GitHub Actions (`.github/workflows/ci.yml`):**
   - Audit `crates/*/tests/` and `src-tauri/tests/` for `/tmp`/`HOME`/`XDG_RUNTIME_DIR` and gate Unix-only tests (`pactl`, `mkfifo`, `UnixStream`, `PermissionsExt`) with `#[cfg(unix)]`.
   - Add **`windows-check`** job (`runs-on: windows-latest`): cached GStreamer MSVC + vcpkg + `Swatinem/rust-cache@v2` → `cargo clippy --workspace --all-targets --all-features --profile ci -- -D warnings` → `cargo nextest run` (initially `continue-on-error: true` during Phase 1, required once green).
   - Add **`build-stable-windows`** job (only on `main` when `verify-stable-release.outputs.should_publish == 'true'`): stage GStreamer DLLs → `tauri build --bundles nsis` → `verify-bundle.ps1` → portable `.zip` → upload artifact.
   - Merge Linux + Windows artifacts in `publish-stable-release` into one unified `SHA256SUMS` and single GitHub Release (`vX.Y.Z`); update `prune-caches` for Windows cache families.
5. **Code signing & docs:**
   - Evaluate **Azure Trusted Signing** or **SignPath Foundation** before non-beta launch to avoid SmartScreen warnings; document temporary SmartScreen notice for beta.
   - Update `DEVELOPMENT.md`, `README.md`, and add listener-facing notes in `src/data/changelog.json` (`en` + `pl`) via `npm run changelog:add`.

**Exit criteria:** Clean Windows 10 & 11 VMs (no GStreamer/Rust/vcpkg installed) pass the QA checklist below, and `main` publishes Linux + Windows assets in one release.

---

## 5. Clean-VM Verification Checklist (Windows 10 & 11)

Run on a **clean Windows machine with no GStreamer, Rust, or vcpkg installed**:

- [ ] **Install & launch:** Non-admin NSIS install succeeds; Start Menu icon appears; first launch shows no console flash and no white WebView2 flash; single-instance focus works.
- [ ] **Fatal error UX:** Renaming a core GStreamer DLL triggers Win32 `MessageBoxW` instead of silent exit.
- [ ] **Audio & devices:** FLAC/MP3/OGG/Opus/WAV/M4A/ALAC/AIFF play cleanly on `wasapi2sink`; switching USB DAC ↔ Headphones ↔ Speakers moves audio without crash.
- [ ] **DSP chain:** Rubber Band pitch/tempo, SoundTouch, 10-band EQ, PEQ, dynamics, reverb, crossfeed, and bypass run stutter-free.
- [ ] **Library & Explorer:** Folders with spaces, Unicode (Japanese/Polish), and >260-char paths scan cleanly; double-clicking `.flac`/`.mp3` in Explorer plays in Aura-Lune; tag edit & rename succeed without `ERROR_SHARING_VIOLATION`.
- [ ] **WebView2 protocol & CORS:** Album covers, animated wallpapers, and Recap soundtrack + share-card canvas export work with zero CSP/CORS errors at 100%, 125%, and 150% DPI.
- [ ] **Native integrations:** Dialogs (`rfd`), Explorer file select, SMTC media keys & Win11 flyout, Tray menu, Discord RPC named pipe, Toast notifications, DirectWrite font list, Credential Manager secrets.
- [ ] **External tools:** `yt-dlp.exe`, `deno.exe`, and `fpcalc.exe` install/run with SHA-256 verification and no console window flash.
- [ ] **Security:** Path guard blocks `C:\Windows\...`, `CON`/`NUL`, case-variant `.SECRETS.JSON`, and `auralune_library.db` overwrites.
- [ ] **Updater & uninstall:** In-app upgrade `N → N+1` verifies SHA-256, runs NSIS cleanly, and restarts; uninstall removes binaries cleanly.

---

## 6. Top Risks & Mitigations

| Risk | Mitigation |
|---|---|
| **Missing transitive GStreamer DLLs on clean PC** | Allow-list required plugins + `dumpbin /dependents` + `verify-bundle.ps1` with stripped `PATH` |
| **WebView2 `auralune-media` origin / CORS issues** | Validate `useHttpsScheme: true` + Recap canvas/audio early in Phase 1 |
| **`\\?\` canonical paths breaking URIs or prefix checks** | Centralize `strip_verbatim_prefix` and unit-test Windows path formats on Linux CI via `PathFlavor` |
| **Windows file locking (`ERROR_SHARING_VIOLATION`)** | Ensure GStreamer transitions to `State::Null` before tag writes/renames; handle in-use tool updates gracefully |
| **SmartScreen / AV warnings on unsigned `.exe`** | Set up Azure Trusted Signing or SignPath Foundation prior to non-beta Windows release |
| **Chrome/Edge v127+ App-Bound Encryption** | Detect and show a clear UI hint recommending Firefox or manual cookie import |
| **GitHub Actions 10 GB cache cap** | Retiring `dev-build` eliminates duplicate release caches; keep `prune-caches` covering Windows cache families |
