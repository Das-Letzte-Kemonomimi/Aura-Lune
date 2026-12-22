<div align="center">
  <p>
    <strong>🇬🇧 English</strong> &nbsp;|&nbsp; <a href="README.pl.md">🇵🇱 Polski</a>
  </p>

  <img src="docs/media/banner.png" alt="Auralune — Kitsune Music Player Banner" width="880" />

  <h1>Auralune (Kitsune Player) 🌸🎧</h1>
  <p><strong>A native, deeply customizable Linux &amp; Windows music player marrying the ergonomics of Poweramp, the flexibility of foobar2000, swappable real-time DSP engines, AI stem separation, and an anime glassmorphism aesthetic.</strong></p>

  <p>
    <a href="https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/v2.7.0"><img src="https://img.shields.io/badge/version-2.7.0_“Downloads_%26_Playlists”-f43f5e.svg?style=for-the-badge" alt="Version" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--or--later-a855f7.svg?style=for-the-badge" alt="License" /></a>
    <a href="#"><img src="https://img.shields.io/badge/platform-Linux_%7C_Windows_10%2F11-06b6d4.svg?style=for-the-badge" alt="Platform" /></a>
    <a href="#"><img src="https://img.shields.io/badge/backend-Rust_%7C_Tauri_2-fb923c.svg?style=for-the-badge" alt="Rust Tauri 2" /></a>
    <a href="#"><img src="https://img.shields.io/badge/audio-PipeWire_%7C_WASAPI_%7C_GStreamer-3b82f6.svg?style=for-the-badge" alt="PipeWire WASAPI GStreamer" /></a>
  </p>

  <p>
    <a href="#gallery"><b>Gallery</b></a> ·
    <a href="#quick-install"><b>Quick Install</b></a> ·
    <a href="#features"><b>Features</b></a> ·
    <a href="#installation"><b>Installation</b></a> ·
    <a href="#build"><b>Build</b></a> ·
    <a href="#architecture"><b>Architecture</b></a> ·
    <a href="#docs"><b>Docs</b></a> ·
    <a href="#license"><b>License</b></a>
  </p>

  <br />

  <img src="docs/media/demo_nowplaying.gif" alt="Auralune live playback demo playing Skrzydła Białe with Aqua Glass FFT visualizer and Sakura ambience" width="820" />
  <br />
  <sub><b>Live Playback Showcase:</b> <i>Skrzydła Białe</i> (Das Letzte Kemonomimi) running on PipeWire Bit-Perfect output with the <b>Aqua Glass</b> FFT visualizer, <b>Mirror Spectrum</b> waveform, and drifting <b>Sakura</b> ambience particles.</sub>
</div>

---

## 🌟 About The Project

**Auralune** (working title *Kitsune Player*) is a modern desktop music player built natively for Linux. Crafted for audiophiles, sound-sculpting tinkerers, and enthusiasts of refined anime aesthetics and acrylic glassmorphism.

The application pairs a modular **Rust** workspace and **Tauri 2** host with a responsive **React 19 + TypeScript + Tailwind CSS v4 + Vite** frontend, strictly isolating the real-time **GStreamer / PipeWire** audio thread from the UI, **SQLite** database, and network I/O. Available in **11 languages** (English, Polish, German, Finnish, Latin, Spanish, Brazilian Portuguese, French, Russian, Japanese, Simplified Chinese), while treating your audio files as **strictly read-only** outside explicit tag edits or file renames.

---

## 💖 Author & Related Projects

| Project | Description | Link |
| :--- | :--- | :--- |
| **🎵 Das Letzte Kemonomimi** | Original music by the creator of Auralune (including the official starter track *“Skrzydła Białe”*, folk-rock / anime soundtrack). Listen and support independent music! | [**Visit Bandcamp**](https://dasletztekemonomimi.bandcamp.com/) |
| **🧠 Sorta (AuDHD Focus)** | Web application designed specifically for people with **AuDHD & ADHD**. Breaks through executive dysfunction and task paralysis into stress-free micro-steps, declutters mental chaos, and provides gentle, empathetic accountability without overwhelm. | [**Try Sorta App**](https://sortaofficial.lovable.app/) |

---

<a id="gallery"></a>
## 📸 Screenshots & Live Demos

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
      <img src="docs/media/screenshot_library.png" alt="SQLite Music Library with smart filters and Hi-Res quality badges" width="100%" />
      <br /><sub><b>SQLite Music Library:</b> Fast incremental scanning, foobar2000-style 3-column Facets, smart playlists, duplicate filter, and customizable columns.</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/media/screenshot_dsp_studio.png" alt="Real-Time DSP Studio with Rubber Band R3, Pitch Shift and Tempo Stretch" width="100%" />
      <br /><sub><b>Real-Time DSP Studio:</b> Hot-swappable <b>Bypass</b>, <b>Rubber Band R3</b>, and <b>SoundTouch</b> engines with independent pitch, tempo, rate, and Freeverb.</sub>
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

<details open>
<summary><b>📊 Recap, Sound DNA &amp; Library Analytics Deep-Dive</b></summary>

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

---

<a id="quick-install"></a>
## ⚡ Quick Install

| Your system | Recommended | Command |
| :--- | :--- | :--- |
| **Any Linux distribution** | One-line installer (rootless, auto-updates) | `curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh \| bash` |
| **Arch / CachyOS / EndeavourOS / Manjaro** | AUR | `yay -S auralune-bin` |
| **Debian / Ubuntu / Mint / Pop!_OS** | `.deb` package | `sudo apt install ./auralune_*_amd64.deb` |
| **Fedora / openSUSE / Bazzite / Steam Deck** | AppImage or one-line installer | `chmod +x Auralune_*_amd64.AppImage && ./Auralune_*_amd64.AppImage` |
| **Gentoo** | Portable tarball ([details](#gentoo)) | `tar xzf auralune-*-x86_64.tar.gz && ./auralune-*-x86_64/auralune` |
| **No FUSE / immutable / containers** | Portable tarball | `tar xzf auralune-*-x86_64.tar.gz && ./auralune-*-x86_64/auralune` |

Downloads: **[latest release](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest)** · Requires an **x86_64 glibc** distribution (musl is not supported) with **PipeWire** or **PulseAudio**. Full steps, uninstalling and checksums: [Installation](#installation).

---

<a id="features"></a>
## ✨ Key Features

<table>
  <tr>
    <td width="33%" valign="top"><b>🎛️ Real-Time DSP</b><br/>Independent tempo &amp; pitch, Rubber Band / SoundTouch / bit-perfect bypass, 10- &amp; 32-band EQ, 160+ AutoEQ headphone profiles, dynamics and harmonic Auto-DJ.</td>
    <td width="33%" valign="top"><b>🔊 Pro Audio &amp; Linux</b><br/>Low-latency PipeWire output, gapless hi-res FLAC, Bluetooth LDAC / aptX HD, MPRIS, tray, Waybar / Hyprland IPC, Discord and scrobbling.</td>
    <td width="33%" valign="top"><b>🌸 Anime Aesthetics</b><br/>Acrylic glassmorphism themes, custom wallpapers, ambience FX, 19 FFT visualizers, VU-meter, vinyl turntable and tape deck. 11 UI languages.</td>
  </tr>
  <tr>
    <td valign="top"><b>📚 Library &amp; Tagging</b><br/>Fast SQLite library with foobar2000-style facets, tag editor, MusicBrainz / AcoustID, synced LRC lyrics with Romaji, web radio and transcoder.</td>
    <td valign="top"><b>🎼 Music Analysis</b><br/>Chord detection, piano-roll transcription with MIDI export, 4-stem separation (HTDemucs v4) and Moises-style stem projects.</td>
    <td valign="top"><b>⏱️ Player Tools</b><br/>A-B looper, bookmarks, sleep timer, mini-player, Big Screen mode, command palette (<code>Ctrl+K</code>) and Auralune Recap.</td>
  </tr>
</table>

<details>
<summary><b>🎛️ Advanced Real-Time DSP Processor &amp; Sound Sculpting</b></summary>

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
<summary><b>🔊 Pro Audio Architecture &amp; Linux Native Integration</b></summary>

- **PipeWire & GStreamer**: Direct low-latency output to PipeWire with adaptive ring buffering, ALSA/PulseAudio fallback, interactive **Audio Path Inspector**, **Linux Audio Health Check**, and **Smart Silence Trimming**.
- **Lossless FLAC & Hi-Res Support**: Gapless decoding and stutter-free playback of 24-bit/96kHz+ FLAC, WAV, Opus, Ogg Vorbis, MP3, and AAC/M4A.
- **Bluetooth Pro Audio Codecs**: Dynamic codec negotiation for high-definition wireless listening (`LDAC`, `aptX HD`, `AAC`, `SBC-XQ`).
- **Desktop, Ricing & Scrobbling**:
  - **MPRIS v2 (D-Bus)** integration and **System Tray** controls for KDE Plasma, GNOME, hardware media keys, and bars.
  - **Waybar / Hyprland / Sway Ricing IPC**: Atomic status JSON (`$XDG_RUNTIME_DIR/auralune/auralune.json`) plus FIFO & Unix socket control channels.
  - **Discord Rich Presence**, **Last.fm & ListenBrainz** scrobbling, **Two Volume Modes** (Instant / Smooth fade), and **Profile Portability Backup**.
- **In-App Updater**: Managed AppImage updates with separate `stable` and `dev` channels, release notes preview, and SHA-256 verification.

</details>

<details>
<summary><b>🌸 Anime Aesthetics, Visualizers &amp; Localization</b></summary>

- **Acrylic Glassmorphism & Themes**: Translucent interface with adjustable blur and overlay tint, custom anime wallpapers with contrast protection, optional **Anime Ambience FX** (sakura petals, fireflies, rain, snow), switchable icon styles (*Classic* / *Lineout Neon*), **UI Scale** (`100%`–`130%` / Ultra Wide), and JSON theme import/export.
- **Interactive Visualizations**:
  - **4-Style Waveform Canvas**: Drag scrubbing with live time preview, smooth click-free seeking (shared with all progress sliders), and `[A]`/`[B]` loop & cue markers.
  - **19 FFT Spectrum Visualizers** (32 bands per channel at 20 Hz: classic & fire analyzers, LED matrix, stereo split, peak meter, spectrogram, ridgeline, synthwave, sparks, Aqua Glass, Warp Tunnel, Acid Plasma, Hyperdrive, and more), **Analog Stereo VU-Meter**, plus interactive **Hi-Fi Vinyl Turntable** and **Retro Tape Deck** with Lo-Fi Vinyl/Tape noise simulator.
- **Multilingual UI**: Complete localization in **English (`en`)**, **Polski (`pl`)**, **Deutsch (`de`)**, **Suomi (`fi`)**, **Latina (`la`)**, **Español (`es`)**, **Português (Brasil) (`pt-BR`)**, **Français (`fr`)**, **Русский (`ru`)**, **日本語 (`ja`)**, and **简体中文 (`zh-CN`)**.

</details>

<details>
<summary><b>📚 Library, Tagging, Lyrics, Radio &amp; Export</b></summary>

- **SQLite Library & Organization**: Fast incremental scanning (`sqlx` WAL), **foobar2000-style 3-column Facets** (Genre → Artist → Album), Smart Playlists, Duplicate Finder, M3U/M3U8 playlists, CUE sheets, and file-manager Drag & Drop.
- **Metadata & File Tools**: **foobar2000-style Tag Editor**, **MusicBrainz** lookup, **Chromaprint / AcoustID** acoustic fingerprinting, **Cover Art Archive** picker, and pattern-based **File Renamer**.
- **Synchronized LRC Lyrics**: Integrated viewer with live **LRCLIB** fetching, built-in timestamp editor, **Japanese Romaji** engine (*Original* / *Romaji* / *Dual*), and **Always-on-Top Desktop Lyrics Overlay**.
- **Radio, Soundscapes & Transcoder**: Web Radio (Anime/J-Pop/Lo-Fi + custom streams), **Soundscape Ambient Mixer**, background **Transcoder** (Opus, FLAC, WAV with optional baked DSP effects & A-B crop), URL importer (`yt-dlp`, one-click install in Settings → External tools), and **Download Hub**.

</details>

<details>
<summary><b>🎼 Music Analysis Studio</b></summary>

- **Chord Progression & Beat Grid**: Chronological chord detection synchronized to the beat grid; dynamic transposition with Pitch Shift; ChordPro, text, and JSON export; manual chord editing.
- **Polyphonic Note Transcription & Piano-Roll**: Rebuilt crisp HTML5 canvas piano-roll with follow/free navigation modes, time/row zoom, beat grid, live note highlights, interactive minimap, and Standard MIDI File (`.mid`) export.
- **Stem Separation & Stem Mixer**: 4-stem isolation (`Vocals`, `Drums`, `Bass`, `Other`) via mathematical STFT/HPSS or deep learning (**HTDemucs v4**); sample-accurate GStreamer `audiomixer` feeding the core DSP chain with individual solo/mute and Karaoke / Minus-One toggles.
- **Moises-Style Stem Projects Studio**: Fine-grained, multi-track cascaded stem projects (lead/backing vocals, drum pieces, bass, acoustic/electric guitars, piano/synths, orchestral strings/brass) with exact residual preservation ($\sum \text{stems} = \text{original} \pm 10^{-6}$); studio mixing console with 0–100% faders (`75%` default = `0 dB` unity gain, `+6 dB` headroom boost), instant presets, named mix recall in SQLite, FLAC/WAV mixdown, and ZIP project export.
- **Model Manager**: Offline-first, zero-telemetry AI model manager in Settings with SHA-256 integrity verification and GPU auto-detection (NVIDIA CUDA, AMD ROCm/Vulkan).

</details>

<details>
<summary><b>⏱️ Player Tools</b></summary>

- **A-B Looper**: Seamlessly loop any track segment with millisecond precision.
- **Playback Bookmarks**: Save multiple named cue positions in tracks for 1-click resumption.
- **Flexible Sleep Timer**: Timed shutdown with quick presets, interactive slider, manual minute entry (`1–720 min`), and gentle volume fade-out.
- **Mini-Player (PiP) & Big Screen Mode (`F11`)**: Floating Picture-in-Picture window and fullscreen theater view with artwork, waveform, VU-Meter/FFT, and active chord badges.
- **Command Palette (`Ctrl+K`) & Auralune Recap**: Instant keyboard navigation and full-screen story / weekly / monthly / yearly listening statistics with soundtrack playback and shareable summary cards.

</details>

---

<a id="installation"></a>
## 📦 Installation

All packages and a `SHA256SUMS` file are on **[GitHub Releases](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/latest)**. Rolling development builds are under **[GitHub Pre-releases (tag: `dev-build`)](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/dev-build)**. To check a download:
```bash
sha256sum -c SHA256SUMS --ignore-missing
```

> **YouTube Music and Import from URL** need `yt-dlp` (and `deno` for YouTube). They are not bundled with any package: install them with one click in **Settings → External tools**, which also keeps them up to date. Copies from your package manager work too.

### 1. One-line installer (any distribution)
Installs or updates Auralune under `~/.local`, without root:
```bash
curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/install.sh | bash
```
The installer downloads the latest AppImage, installs icons, desktop entry (`auralune.desktop`), and a smart launcher with automatic FUSE 2 fallback and host GStreamer plugin detection. This is the only install method that updates itself from inside the app. Uninstall with `auralune --uninstall` (your library and settings are kept).

<details>
<summary>🧪 <sub>Optional: Rolling Development Build (Pre-releases)</sub></summary>

> [!NOTE]
> Development builds install side-by-side into `~/.local/bin/auralune-dev` with their own icon and profile directory without overwriting your stable config or library. Intended for testers and contributors.
> ```bash
> curl -fsSL https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/dev/install.sh | bash -s -- --dev
> ```
> Standalone development packages are built on demand from `dev` and published under **[GitHub Pre-releases (tag: `dev-build`)](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/releases/tag/dev-build)**.
</details>

### 2. AppImage (any distribution)
```bash
chmod +x Auralune_*_amd64.AppImage
./Auralune_*_amd64.AppImage
```
Needs FUSE 2 (`libfuse.so.2`). If it is missing, use the portable tarball or the one-line installer, which falls back automatically.

### 3. Debian / Ubuntu / Linux Mint / Pop!_OS (`.deb`)
```bash
sudo apt install ./auralune_*_amd64.deb
sudo apt remove auralune   # uninstall
```

### 4. Portable tarball (any distribution, no FUSE or extra packages)
```bash
tar xzf auralune-*-x86_64.tar.gz
./auralune-*-x86_64/auralune
./auralune-*-x86_64/install-desktop-entry.sh             # optional: add it to your app menu
ln -s "$PWD"/auralune-*-x86_64/auralune ~/.local/bin/    # optional: run `auralune` from anywhere
```
Self-contained (bundles WebKitGTK and GStreamer). Updates are manual: unpack a newer tarball, run its `auralune` and delete the old folder (re-run `install-desktop-entry.sh` if you use it; `install-desktop-entry.sh --uninstall` removes the menu entry).

### 5. Arch Linux / EndeavourOS / CachyOS (AUR)
```bash
# Using your preferred AUR helper:
yay -S auralune-bin
# or
paru -S auralune-bin
```

<a id="gentoo"></a>
### 6. Gentoo
There is no ebuild. The **portable tarball** is the recommended way and needs nothing extra from Portage. A system-wide install in `/opt`:
```bash
VERSION=X.Y.Z   # the version you downloaded
sudo tar xzf auralune-$VERSION-x86_64.tar.gz -C /opt
sudo ln -sfn /opt/auralune-$VERSION-x86_64 /opt/auralune
sudo ln -sf /opt/auralune/auralune /usr/local/bin/auralune
/opt/auralune/install-desktop-entry.sh   # menu entry for your user
```
To update, unpack the new tarball into `/opt`, re-run the `ln -sfn` line with the new version and delete the old folder. The command, menu entry and icon all go through `/opt/auralune`, so they keep working. Notes:
- **glibc profiles only.** The binaries are built against glibc, so musl profiles cannot run them.
- **AppImage or one-line installer** instead: install FUSE 2 first with `sudo emerge --ask sys-fs/fuse:0`.
- **PipeWire output**: enable `USE="gstreamer"` on `media-video/pipewire` for the direct PipeWire sink. Otherwise Auralune falls back to PulseAudio / ALSA.
- **Building from source**: see the [Gentoo dependency list](#build-gentoo) below.

<a id="flatpak"></a>
### 7. Flatpak (build it yourself)
Auralune is not on Flathub yet, but you can build the Flatpak from a checkout:
```bash
packaging/flatpak/build.sh --install
flatpak run com.auralune.player
```
It keeps its own library and settings, Flatpak handles its updates, and it can read `~/Music`, `~/Downloads` and removable drives. Required runtimes, other music folders and differences from the other packages: [packaging/flatpak/README.md](packaging/flatpak/README.md).

---

<a id="build"></a>
## 🔧 Building from Source (Development)

Requires **Node.js 22 LTS** (≥ 22.0, `.nvmrc`, **npm only**) and **Rust 1.100.1** (`rust-toolchain.toml` with `rustfmt` and `clippy`).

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
<summary><b>🧪 Testing &amp; Code Quality</b></summary>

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
npm run changelog:validate    # Validate src/data/changelog.json schema & en + pl parity
npm run skills:check          # Verify Claude Code & Antigravity shared skills
```

</details>

---

<a id="architecture"></a>
<a id="docs"></a>
## 📐 Documentation, Pipelines & Architecture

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
- **Changelog Rules & Writing Guide**: [`CHANGELOG.md`](CHANGELOG.md) (entries live in [`src/data/changelog.json`](src/data/changelog.json) and inside **Settings → Updates & Changelog**)
- **Feature Matrix**: [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md)
- **Developer Documentation Index**: [`docs/developer/README.md`](docs/developer/README.md) (`architecture-guide.md`, `rust-architecture.md`, `tauri-commands.md`, `frontend-architecture.md`, `testing.md`)
- **Automated Pipelines**: [`docs/developer/agent-pipelines.md`](docs/developer/agent-pipelines.md) (daily workflows) & [`docs/developer/release-pipeline.md`](docs/developer/release-pipeline.md) (`npm run release:prepare` + push-driven releases; overview in [`docs/RELEASING.md`](docs/RELEASING.md))
- **System Architecture Guide**: [`docs/architecture.md`](docs/architecture.md)

<details>
<summary><b>Architecture Decision Records (ADR 0001–0013)</b></summary>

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

</details>

---

<a id="license"></a>
## 📜 License

This project is licensed under the terms of the **GNU General Public License v3.0 or later** ([`LICENSE`](LICENSE)), in accordance with the licensing requirements of linked DSP components (Rubber Band under GPL-2.0-or-later, SoundTouch under LGPL-2.1-or-later).

**Author**: Das Letzte Kemonomimi 🌸  
*Crafted with passion for music, high-resolution audio, and free open-source software.*
