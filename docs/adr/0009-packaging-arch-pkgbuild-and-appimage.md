# ADR 0009: Packaging and distribution strategy (Arch PKGBUILD, AppImage and Smoke Test)

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Context**: MVP requirement: provide a repeatable release build process, an official package recipe for Arch/EndeavourOS/CachyOS (PKGBUILD), a universal Linux distribution format (AppImage/AppDir), and an automated smoke test procedure.

---

## 1. System dependencies and library separation

1. **Required dependencies (Runtime Depends)**:
   - `gstreamer` + `gst-plugins-base` + `gst-plugins-good`: the basic audio decoding and playback pipeline.
   - `pipewire`: the audio graph, devices and Pro Audio profiles.
   - `sqlite`: the local database of metadata, playlists, presets and themes.
   - `webkit2gtk-4.1` / `gtk3` / `glib2`: the Tauri 2 GUI shell for Linux.
   - `cairo` / `pango` / `openssl`: graphics rendering and secure network requests (MusicBrainz/CAA).
2. **Optional dependencies (Optdepends)**:
   - `gst-plugins-bad`: decoding of Opus containers and AAC/ALAC streams.
   - `gst-plugin-pipewire`: an optimised PipeWire sink.
   - `rubberband`: an advanced time-stretching and pitch-shifting engine (GPL-2.0-or-later).
   - `soundtouch`: a lightweight real-time DSP engine (LGPL-2.1-or-later).
   - `bluez-utils`: detection and switching of Bluetooth A2DP codecs (LDAC, aptX HD, AAC, SBC-XQ).
3. **Build-time dependencies (Build Depends)**:
   - `cargo` + `rust` (2024 edition).
   - `nodejs` + `npm` (React 19 + TypeScript + Vite).
   - `pkgconf` / `pkg-config`.

---

## 2. Package architecture

### A. Arch Linux package (`packaging/archlinux/PKGBUILD`)
- Prepared according to Arch User Repository (AUR) standards.
- Multi-stage build:
  1. `prepare()`: installs npm dependencies (`npm ci`).
  2. `build()`: compiles the frontend (`npm run build`), then a deterministic Rust build (`cargo build --release --locked -p auralune-desktop`).
  3. `package()`: installs the `/usr/bin/auralune` binary, the XDG Desktop entry `/usr/share/applications/auralune.desktop`, the hicolor icon set and the GPL-3.0 licence.

### B. AppImage / AppDir package (`packaging/appimage/`)
- A self-contained `AppDir` structure with a dedicated `AppRun` entry point.
- Configures `LD_LIBRARY_PATH` and `GST_PLUGIN_SYSTEM_PATH_1_0`.
- The `build-appimage.sh` assembly script prepares the image and optionally calls `appimagetool`.

---

## 3. Automated smoke test procedure (`packaging/smoke-test.sh`)

Every release and package is verified with a 6-point smoke test:
1. Check that the release binary exists and is executable.
2. Check the integrity of dynamic links (`ldd`) – no "not found".
3. Validate the format of the `.desktop` file (e.g. with `desktop-file-validate`).
4. Verify that the icon assets are present (128x128 and 512x512).
5. Build the `AppDir` structure and check its integrity.
6. Run the headless backend integration test (`desktop_smoke_test`).
