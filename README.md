<div align="center">
  <img src="src-tauri/icons/icon_lineout.svg" alt="" width="84" height="84" />

  <h1>Auralune</h1>

  <p>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases">Changelog</a>
    ·
    <a href="#installation">Installation</a>
    ·
    <a href="#features">Features</a>
    ·
    <a href="#docs">Docs</a>
    ·
    <a href="README.pl.md">Polski</a>
  </p>

  <p>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/v3.0.1"><img src="https://img.shields.io/badge/version-3.0.1-f43f5e.svg?style=flat-square" alt="Version" /></a>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Das-Letzte-Kemonomimi/Aura-Lune/ci.yml?branch=main&style=flat-square&label=build" alt="Build" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-a855f7.svg?style=flat-square" alt="License" /></a>
  </p>

  <h3>A native music player for Linux and Windows</h3>

  <p>Real-time DSP, stem separation and a customizable anime look, for the music you own.</p>
</div>

<div align="center">
  <table>
    <tr>
      <td colspan="2">
        <img src="docs/media/demo_nowplaying.gif" alt="Now Playing with visualizers, the turntable and drifting sakura petals" width="100%" />
      </td>
    </tr>
    <tr>
      <td width="50%">
        <img src="docs/media/screenshot_library.png" alt="The music library with filters and Hi-Res badges" width="100%" />
      </td>
      <td width="50%">
        <img src="docs/media/screenshot_dsp_studio.png" alt="The DSP studio with pitch, tempo and engine controls" width="100%" />
      </td>
    </tr>
  </table>
  <sub>Playing <i>Skrzydła Białe</i> by Das Letzte Kemonomimi and <i>Pawane</i> by In Extremo. <a href="#gallery">More screenshots</a></sub>
  <br /><br />
</div>

Auralune plays your own music files and pairs the comfort of Poweramp with the flexibility of foobar2000. Change tempo and pitch live, tune the sound for your headphones, split songs into stems, or just watch the record spin. Your audio files are **never modified** unless you edit their tags or rename them yourself.

<a id="installation"></a>
<a id="quick-install"></a>
## Installation

### Linux

You need a 64-bit (x86_64) distribution with **glibc 2.39 or newer**, such as Ubuntu 24.04, Debian 13 or Fedora 40, and PipeWire or PulseAudio. Distributions based on musl are not supported.

#### One-line installer

```sh
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash
```

Installs the latest release into `~/.local` without root, checks its SHA-256 and adds Auralune to your app menu. Auralune then updates itself from **Settings → Updates**. Running the command again also updates it.

To install a specific release:

```sh
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash -s -- --version X.Y.Z
```

To uninstall (your library, settings and AI models are kept):

```sh
auralune --uninstall
```

#### Debian, Ubuntu, Linux Mint

Download the `.deb` from the [latest release](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest) and install it:

```sh
sudo apt install ./Auralune_*_amd64.deb
```

#### AppImage

Download it from the [latest release](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest), make it executable and run it:

```sh
chmod +x Auralune_*_amd64.AppImage
./Auralune_*_amd64.AppImage
```

This needs FUSE (`fusermount` or `fusermount3`). Without it, add `--appimage-extract-and-run`, or use the one-line installer, which does that for you.

#### Portable archive

Needs no FUSE and no extra packages. Download the `.tar.gz` from the [latest release](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest):

```sh
tar xzf auralune-*-x86_64.tar.gz
./auralune-*-x86_64/auralune
```

Run `install-desktop-entry.sh` from the same folder to add it to your app menu, or with `--uninstall` to remove it. To update, unpack a newer archive and delete the old folder.

<a id="flatpak"></a>
#### Flatpak

Auralune is not on Flathub yet, but you can [build the Flatpak yourself](packaging/flatpak/README.md) from a checkout:

```sh
packaging/flatpak/build.sh --install
```

<a id="gentoo"></a>
<details>
<summary><b>Gentoo and system-wide installs</b></summary>

There is no ebuild. Unpack the portable archive into `/opt`:

```sh
VERSION=X.Y.Z   # the version you downloaded
sudo tar xzf auralune-$VERSION-x86_64.tar.gz -C /opt
sudo ln -sfn /opt/auralune-$VERSION-x86_64 /opt/auralune
sudo ln -sf /opt/auralune/auralune /usr/local/bin/auralune
/opt/auralune/install-desktop-entry.sh   # menu entry for your user
```

To update, unpack the new archive, repeat the `ln -sfn` line with the new version and delete the old folder. The command and menu entry keep working.

For direct PipeWire output on Gentoo, enable `USE="gstreamer"` on `media-video/pipewire`. Otherwise Auralune uses PulseAudio or ALSA. To build from source, see the [Gentoo packages](#build-gentoo).

</details>

### Windows

For 64-bit Windows 10 and 11. Download one of these from the [latest release](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest):

- **Installer**: `Auralune_X.Y.Z_x64-setup.exe`. Installs for your user and updates itself.
- **Portable**: `Auralune_X.Y.Z_x64-portable.zip`. Unpack it anywhere and run `auralune-desktop.exe`.

The files are not code-signed, so Windows may show a SmartScreen warning.

### After installing

**YouTube Music and Import from URL** need `yt-dlp`, and YouTube also needs `deno`. Install both with one click in **Settings → External tools**.

To check a file you downloaded by hand, put `SHA256SUMS` from the same release next to it and run:

```sh
sha256sum -c SHA256SUMS --ignore-missing
```

<a id="features"></a>
## Features

- **Real-time DSP**: tempo and pitch, Rubber Band, SoundTouch or bit-perfect bypass, 10- and 32-band EQ, 160+ headphone profiles and harmonic Auto-DJ.
- **Audio output**: low-latency PipeWire on Linux and WASAPI on Windows, gapless hi-res playback, Bluetooth LDAC and aptX HD.
- **Library**: fast scanning, foobar2000-style columns, tag editor, MusicBrainz and AcoustID, synced lyrics with Romaji, web radio and a transcoder.
- **Music analysis**: spectrogram and loudness report, chords, piano roll with MIDI export, and stem separation with a mixer.
- **Looks**: glass themes, your own wallpapers, 24 visualizers, a turntable, a tape deck and VU meters.
- **Player tools**: A-B loop, bookmarks, sleep timer, mini-player, Big Screen, command palette (`Ctrl+K`) and listening stats.

The full list is in the [feature matrix](docs/FEATURE_MATRIX.md). Details by area:

<details>
<summary><b>Advanced Real-Time DSP Processor &amp; Sound Sculpting</b></summary>

- **Independent Parameter Control**:
  - **Tempo**: Adjust tempo smoothly from `0.15x` to `4.00x` without altering pitch.
  - **Pitch**: Transpose key in semitones (`-12.0 st` to `+12.0 st`) with cent-level precision.
  - **Playback Rate**: Simultaneous analog-style tempo and pitch scaling, plus **Tap Tempo** BPM detection & live DSP sync.
- **Swappable DSP Engines**:
  - **Direct Bit-Perfect Bypass**: Zero-overhead passthrough when DSP and EQ are off.
  - **Rubber Band**: Studio-grade phase vocoder, vocal formant preservation, high-fidelity time stretching.
  - **SoundTouch**: Ultra-low CPU overhead, instant real-time responsiveness.
- **On-The-Fly Seamless Switching**: Switch DSP engines and presets live during playback without dropouts, underruns, or clicks, with global, per-album, or per-track preset recall.
- **Equalization, AutoEQ & Dynamics**:
  - **10-Band Graphic EQ** (`31 Hz`–`16 kHz`) and **32-Band Parametric EQ Studio** with interactive frequency curve and **EqualizerAPO / AutoEQ** `.txt` import/export.
  - **160+ Built-in AutoEQ Headphone Profiles** (Harman Target, Sennheiser, Sony, Moondrop, Beyerdynamic, HiFiMAN, and more).
  - **Dynamics Studio** (Compressor, Tube/Tape/Overdrive Saturator, Clip Protector), **Mid-Side Stereo Widener**, **BS2B Crossfeed**, **Freeverb Spatial Reverb**, and **ReplayGain 2.0** (Track/Album + built-in scanner).
- **DJ Mixing & Harmonic Auto-DJ**: Beat-matched equal-power crossfades, **Camelot Wheel** harmonic compatibility assistant, and **Smart Auto-DJ / Infinity Queue**.

</details>

<details>
<summary><b>Pro Audio Architecture &amp; Linux Native Integration</b></summary>

- **PipeWire & GStreamer**: Direct low-latency output to PipeWire with adaptive ring buffering, ALSA/PulseAudio fallback, interactive **Audio Path Inspector**, **Linux Audio Health Check**, and **Smart Silence Trimming**.
- **Lossless FLAC & Hi-Res Support**: Gapless decoding and stutter-free playback of 24-bit/96kHz+ FLAC, WAV, Opus, Ogg Vorbis, MP3, and AAC/M4A.
- **Bluetooth Pro Audio Codecs**: Dynamic codec negotiation for high-definition wireless listening (`LDAC`, `aptX HD`, `AAC`, `SBC-XQ`).
- **Desktop, Ricing & Scrobbling**:
  - **MPRIS v2 (D-Bus)** integration and **System Tray** controls for KDE Plasma, GNOME, hardware media keys, and bars.
  - **Waybar / Hyprland / Sway Ricing IPC**: Atomic status JSON (`$XDG_RUNTIME_DIR/auralune/auralune.json`) plus FIFO & Unix socket control channels.
  - **Discord Rich Presence**, **Last.fm & ListenBrainz** scrobbling, **Two Volume Modes** (Instant / Smooth fade), and **Profile Portability Backup**.
- **In-App Updater**: Updates for the one-line installer and both Windows versions, with a release notes preview and SHA-256 verification.

</details>

<details>
<summary><b>Anime Aesthetics, Visualizers &amp; Localization</b></summary>

- **Acrylic Glassmorphism & Themes**: Translucent interface with adjustable blur and overlay tint, custom anime wallpapers with contrast protection, optional **Anime Ambience FX** (sakura petals, fireflies, rain, snow), switchable icon styles (*Classic* / *Lineout Neon*), **UI Scale** (`100%`–`130%` / Ultra Wide), and JSON theme import/export.
- **Interactive Visualizations**:
  - **4-Style Waveform Canvas**: Drag scrubbing with live time preview, smooth click-free seeking (shared with all progress sliders), and `[A]`/`[B]` loop & cue markers.
  - **24 Visualizers** (64 bands per channel at 60 Hz: Neon City, Fox Run, Great Wave, Ferrofluid, classic & fire analyzers, LED matrix, stereo split, peak meter, loudness meter (LUFS), oscilloscope, spectrogram, ridgeline, synthwave, sparks, Aqua Glass, Warp Tunnel, Acid Plasma, Hyperdrive, and more), **Analog Stereo VU-Meter**, plus interactive **Hi-Fi Vinyl Turntable** and **Retro Tape Deck** with Lo-Fi Vinyl/Tape noise simulator.
- **Multilingual UI**: Complete localization in **English (`en`)**, **Polski (`pl`)**, **Deutsch (`de`)**, **Suomi (`fi`)**, **Latina (`la`)**, **Español (`es`)**, **Português (Brasil) (`pt-BR`)**, **Français (`fr`)**, **Русский (`ru`)**, **日本語 (`ja`)**, and **简体中文 (`zh-CN`)**.

</details>

<details>
<summary><b>Library, Tagging, Lyrics, Radio &amp; Export</b></summary>

- **SQLite Library & Organization**: Fast incremental scanning (`sqlx` WAL), **foobar2000-style 3-column Facets** (Genre → Artist → Album), Smart Playlists, Duplicate Finder, M3U/M3U8 playlists, CUE sheets, and file-manager Drag & Drop.
- **Metadata & File Tools**: **foobar2000-style Tag Editor**, **MusicBrainz** lookup, **Chromaprint / AcoustID** acoustic fingerprinting, **Cover Art Archive** picker, and pattern-based **File Renamer**.
- **Synchronized LRC Lyrics**: Integrated viewer with live **LRCLIB** fetching, built-in timestamp editor, **Japanese furigana and romaji** (*Original* / *Furigana* / *Dual* / *Romaji*), and **Always-on-Top Desktop Lyrics Overlay**.
- **Radio, Soundscapes & Transcoder**: Web Radio (Anime/J-Pop/Lo-Fi + custom streams), **Soundscape Ambient Mixer**, background **Transcoder** (Opus, FLAC, WAV with optional baked DSP effects & A-B crop), URL importer (`yt-dlp`, one-click install in Settings → External tools), and **Download Hub**.

</details>

<details>
<summary><b>Music Analysis Studio</b></summary>

- **Chord Progression & Beat Grid**: Chronological chord detection synchronized to the beat grid; dynamic transposition with Pitch Shift; ChordPro, text, and JSON export; manual chord editing.
- **Polyphonic Note Transcription & Piano-Roll**: Rebuilt crisp HTML5 canvas piano-roll with follow/free navigation modes, time/row zoom, beat grid, live note highlights, interactive minimap, and Standard MIDI File (`.mid`) export.
- **Stem Separation & Stem Mixer**: 4-stem isolation (`Vocals`, `Drums`, `Bass`, `Other`) via mathematical STFT/HPSS or deep learning (**HTDemucs v4**); sample-accurate GStreamer `audiomixer` feeding the core DSP chain with individual solo/mute and Karaoke / Minus-One toggles.
- **Moises-Style Stem Projects Studio**: Fine-grained, multi-track cascaded stem projects (lead/backing vocals, drum pieces, bass, acoustic/electric guitars, piano/synths, orchestral strings/brass) with exact residual preservation ($\sum \text{stems} = \text{original} \pm 10^{-6}$); studio mixing console with 0–100% faders (`75%` default = `0 dB` unity gain, `+6 dB` headroom boost), instant presets, named mix recall in SQLite, FLAC/WAV mixdown, and ZIP project export.
- **Model Manager**: Offline-first, zero-telemetry AI model manager in Settings with SHA-256 integrity verification and GPU auto-detection (NVIDIA CUDA, AMD ROCm/Vulkan).

</details>

<details>
<summary><b>Player Tools</b></summary>

- **A-B Looper**: Seamlessly loop any track segment with millisecond precision.
- **Playback Bookmarks**: Save multiple named cue positions in tracks for 1-click resumption.
- **Flexible Sleep Timer**: Timed shutdown with quick presets, interactive slider, manual minute entry (`1–720 min`), and gentle volume fade-out.
- **Mini-Player (PiP) & Big Screen Mode (`F11`)**: Floating Picture-in-Picture window and fullscreen theater view with artwork, waveform, VU-Meter/FFT, and active chord badges.
- **Command Palette (`Ctrl+K`) & Auralune Recap**: Instant keyboard navigation and full-screen story / weekly / monthly / yearly listening statistics with soundtrack playback and shareable summary cards.

</details>

<a id="gallery"></a>
<details>
<summary><b>Screenshots and demos</b></summary>

<br />

<div align="center">
  <img src="docs/media/demo_visualizers.gif" alt="Auralune visualizers and Studio Tape Deck showcase playing Pawane by In Extremo" width="760" />
  <br />
  <sub><b>Visualizers &amp; Analog Decks in Motion:</b> <i>Pawane</i> (In Extremo, 1999) on the <b>Studio Tape Deck</b> cycling through <b>Hyperdrive</b>, <b>Aqua Glass</b>, <b>Warp Tunnel</b>, <b>Acid Plasma</b>, and <b>Sparks</b>.</sub>
</div>

<br />

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_skrzydla_biale.png" alt="Now Playing Skrzydła Białe by Das Letzte Kemonomimi" width="100%" />
      <br /><sub><b>Now Playing (<i>Skrzydła Białe</i>):</b> Hi-Res FLAC playback on PipeWire Bit-Perfect Bypass with Aqua Glass FFT bars and Mirror Spectrum waveform.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_pawane.png" alt="Now Playing Pawane by In Extremo on Hi-Fi Vinyl Turntable" width="100%" />
      <br /><sub><b>Hi-Fi Vinyl Turntable (<i>Pawane</i>):</b> Direct-drive turntable simulation (33⅓ / 45 RPM) paired with the Synthwave visualizer and Lo-Fi FX simulator.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_pawane_tape.png" alt="Studio Tape Deck and Hyperdrive starfield visualizer playing Pawane" width="100%" />
      <br /><sub><b>Studio Tape Deck &amp; Hyperdrive:</b> Reel-to-reel / cassette transport (FE-I, CR-II, METAL) with live Rubber Band DSP and the beat-reactive Hyperdrive starfield.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_peq.png" alt="32-Band Parametric EQ Studio with interactive frequency response curve" width="100%" />
      <br /><sub><b>Parametric EQ Studio (PEQ):</b> Interactive SVG biquad curve (up to 32 bands), safe headroom monitoring, and EqualizerAPO / AutoEQ import &amp; export.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_bigscreen_lyrics.png" alt="Big Screen F11 theater mode with synced LRC lyrics and Sparks visualizer" width="100%" />
      <br /><sub><b>Big Screen (<code>F11</code>) &amp; Synced Lyrics:</b> Fullscreen theater view playing <i>Omnia Sol Temperat</i> with local <code>.lrc</code> lyrics, Romaji support, and escaping Sparks.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_stats.png" alt="Auralune Recap and Music Statistics overview with 196h listening time and habits" width="100%" />
      <br /><sub><b>Auralune Recap &amp; Stats:</b> Full listening overview with top charts, streaks, completion/skip habits, and interactive Story mode.</sub>
    </td>
  </tr>
</table>

</details>

<details>
<summary><b>Recap, Sound DNA &amp; Library Analytics Deep-Dive</b></summary>

<br />

<table>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/media/stats_listening_rhythm.png" alt="Listening rhythm radial 24h clock and weekly heatmap" width="100%" />
      <br /><sub><b>Listening Rhythm:</b> 24-hour radial peak clock paired with a weekday-by-hour activity heatmap.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/stats_sound_dna.png" alt="Sound DNA Camelot Wheel and Genre Breakdown" width="100%" />
      <br /><sub><b>Sound DNA:</b> Interactive <b>Camelot Wheel</b> key distribution and time-weighted genre breakdown.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/stats_audio_quality.png" alt="Audio Quality format breakdown, sample rates, and DSP usage" width="100%" />
      <br /><sub><b>Audio Quality &amp; DSP Telemetry:</b> Format share (FLAC/WAV/Opus/MP3), Hi-Res ratio, sample rates, and active DSP time.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/stats_tempo_era.png" alt="Tempo Distribution BPM and Music by Era charts" width="100%" />
      <br /><sub><b>Tempo &amp; Era Distribution:</b> BPM histogram and release-decade breakdown across your listening history.</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/media/stats_library.png" alt="Library growth per month, formats breakdown, and forgotten gems" width="100%" />
      <br /><sub><b>Library Insights &amp; Forgotten Gems:</b> Monthly collection growth, codec totals, and rarely revisited tracks.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="docs/media/stats_heatmap_year.png" alt="Annual Listening Activity Heatmap" width="100%" />
      <br /><sub><b>Daily Activity Heatmap:</b> Full-year listening streak calendar with active-day and busiest-day counters.</sub>
    </td>
  </tr>
</table>

</details>

<a id="build"></a>
## Building from source

You need **Node.js 24 LTS** (24.15 or newer, npm only) and **Rust 1.100.1**, which `rust-toolchain.toml` selects for you.

### System Prerequisites

**Arch Linux**
```bash
sudo pacman -Syu --needed base-devel pkgconf openssl glib2 gtk3 webkit2gtk-4.1 \
  libappindicator-gtk3 librsvg gstreamer gst-plugins-base gst-plugins-good \
  gst-plugins-bad gst-plugins-ugly gst-libav gst-plugin-pipewire \
  rubberband soundtouch alsa-lib
```

<a id="build-gentoo"></a>
**Gentoo** (set `media-video/pipewire gstreamer` in `/etc/portage/package.use`; install Rust with [rustup](https://rustup.rs) so it matches `rust-toolchain.toml`)
```bash
sudo emerge --ask --noreplace virtual/pkgconfig dev-libs/openssl dev-libs/glib \
  x11-libs/gtk+:3 net-libs/webkit-gtk:4.1 dev-libs/libayatana-appindicator gnome-base/librsvg \
  media-libs/gstreamer media-libs/gst-plugins-base media-libs/gst-plugins-good \
  media-libs/gst-plugins-bad media-libs/gst-plugins-ugly media-plugins/gst-plugins-libav \
  media-plugins/gst-plugins-flac media-plugins/gst-plugins-opus media-plugins/gst-plugins-mpg123 \
  media-video/pipewire media-libs/rubberband media-libs/libsoundtouch media-libs/alsa-lib \
  net-libs/nodejs
```

*(Ubuntu/Debian, Fedora/RHEL, openSUSE Tumbleweed and Gentoo package lists are in [`DEVELOPMENT.md`](DEVELOPMENT.md#1-system-prerequisites).)*

### Step by Step
```bash
# 1. Clone the repository:
git clone https://github.com/Das-Letzte-Kemonomimi/Aura-Lune.git
cd Aura-Lune

# 2. Install frontend dependencies:
npm install

# 3. Link shared AI agent skills locally (offline, optional):
npm run skills:check || npm run skills:install

# 4. Launch the desktop app in development mode (Tauri 2 + Vite HMR):
npm run tauri dev
```

### Building Release Bundles (AppImage, `.deb` & portable `.tar.gz`)
```bash
npm run tauri build -- --bundles appimage,deb
# Portable tarball from the built AppImage:
bash packaging/portable/build-portable.sh target/release/bundle/appimage/Auralune_*_amd64.AppImage dist <version>
```
Generated bundles are placed under `target/release/bundle/appimage/` and `target/release/bundle/deb/`.

<details>
<summary><b>Testing &amp; Code Quality</b></summary>

Auralune includes a single **7-stage CI-parity verification runner** (`./tests/run_all_tests.sh`) alongside targeted checks:

```bash
# Full CI-parity suite (rustfmt -> oxlint + Vitest -> tsc + vite build -> clippy -> cargo test -> smoke test -> bash -n)
./tests/run_all_tests.sh --fix

# Fast mode (format, lint, typecheck, clippy — skips long audio playback tests)
./tests/run_all_tests.sh --fast

# Individual Rust workspace checks
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace -- --test-threads=1

# Individual frontend, script, and contract checks
npm run lint                  # oxlint
npm run typecheck             # tsc -b
npm test                      # Vitest (frontend + scripts/ tests)
npm run build                 # tsc -b && vite build
npm run gen:commands          # Regenerate src/api/commands.generated.ts after IPC changes
npm run changelog:validate    # Validate src/data/changelog/ schema & en + pl parity
npm run skills:check          # Verify Claude Code & Antigravity shared skills
```

</details>

<a id="architecture"></a>
<a id="docs"></a>
## Documentation and architecture

```mermaid
flowchart LR
    UI["React 19 + TypeScript + Tailwind v4<br/>(Views, Canvas Visualizers, Lazy Modals)"] -->|"Typed Tauri 2 IPC"| Host["Tauri 2 Native Host (auralune-desktop)<br/>Commands, Lifecycle, Ticker & Updater"]
    Host --> Engine["audio-engine (GStreamer 0.25)<br/>Lock-Free Real-Time Audio Thread"]
    Engine --> DSP["dsp-rubberband / dsp-soundtouch<br/>Tempo, Pitch, EQ, Dynamics & Stems"]
    Host --> Storage["storage (SQLite / SQLx WAL)<br/>Library, Playlists, Stats & Presets"]
    Host --> Meta["metadata & downloads<br/>MusicBrainz, AcoustID, LRCLIB, Models"]
    Host --> Desktop["desktop-integration<br/>MPRIS v2, Waybar JSON, FIFO/Socket, RPC"]
```

- **Setup, Toolchain & Build Guide**: [`DEVELOPMENT.md`](DEVELOPMENT.md)
- **Changelog Rules & Writing Guide**: [`CHANGELOG.md`](CHANGELOG.md) (entries live in [`src/data/changelog/`](src/data/changelog/) and inside **Settings → Updates & Changelog**)
- **Feature Matrix**: [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md)
- **Developer Documentation Index**: [`docs/developer/README.md`](docs/developer/README.md) (`architecture-guide.md`, `rust-architecture.md`, `tauri-commands.md`, `frontend-architecture.md`, `testing.md`)
- **Automated Pipelines**: [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md) (daily workflows) & [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) (`npm run release:prepare` + push-driven releases; overview in [`docs/RELEASING.md`](docs/RELEASING.md))
- **System Architecture Guide**: [`docs/architecture.md`](docs/architecture.md)

<details>
<summary><b>Architecture Decision Records (ADR 0001–0014)</b></summary>

- [ADR 0001: GStreamer Pipeline Integration & DSP Engines](docs/adr/0001-dsp-engine-integration.md)
- [ADR 0002: Bluetooth Pro Audio Codecs & File Safety](docs/adr/0002-pro-audio-bluetooth-codecs-and-file-safety.md)
- [ADR 0003: Library Scanner & SQLite Schema](docs/adr/0003-library-scanner-and-sqlite-schema.md)
- [ADR 0004: Rubber Band & SoundTouch DSP Adapters](docs/adr/0004-rubberband-soundtouch-dsp-engines.md)
- [ADR 0005: MPRIS D-Bus Desktop Integration](docs/adr/0005-mpris-dbus-desktop-integration.md)
- [ADR 0006: Anime Theming Engine & Secure Backgrounds](docs/adr/0006-anime-theme-engine-and-custom-backgrounds.md)
- [ADR 0007: MusicBrainz & Cover Art Archive](docs/adr/0007-musicbrainz-and-cover-art-archive.md)
- [ADR 0008: Playback Queue & Playlist Management](docs/adr/0008-playback-queue-and-playlists.md)
- [ADR 0009: Arch Linux Packaging (PKGBUILD) & AppImage](docs/adr/0009-packaging-arch-pkgbuild-and-appimage.md)
- [ADR 0010: Graphic Equalizer & FFT Visualizer](docs/adr/0010-equalizer-and-spectrum-visualizer.md)
- [ADR 0011: DSP Stability, Underrun Resilience & Unicode Safety](docs/adr/0011-dsp-stability-reverb-unicode-safety-and-recap.md)
- [ADR 0012: Music Analysis (Chords, Notes & Stem Separation)](docs/adr/0012-music-analysis-chords-notes-and-stem-separation.md)
- [ADR 0013: Moises-Style Stem Projects & Cascaded Separation](docs/adr/0013-stem-projects-fine-grained-cascaded-separation.md)
- [ADR 0014: AutoEQ Catalog & Engine Matching](docs/adr/0014-autoeq-catalog-and-engine-matching.md)

</details>

## Translations

The interface is fully translated into 11 languages: English, Polski, Deutsch, Suomi, Latina, Español, Português (Brasil), Français, Русский, 日本語 and 简体中文.

## From the author

- [**Das Letzte Kemonomimi**](https://dasletztekemonomimi.bandcamp.com/): original folk-rock and anime-style music by the creator of Auralune, including the starter track *Skrzydła Białe*.
- [**Sorta**](https://sortaofficial.lovable.app/): a web app for people with ADHD and AuDHD that breaks overwhelming tasks into small, gentle steps.

<a id="license"></a>
## License

Auralune is free software, released under the [GNU General Public License version 3 or later](LICENSE).

It links Rubber Band (GPL-2.0-or-later) and SoundTouch (LGPL-2.1-or-later). See [third-party licenses](docs/third-party-licenses.md).
