# Third-Party Licenses and Dependency Review

The **Auralune (Kitsune Player)** project is released under the **GNU General Public License v3.0 or later (GPL-3.0-or-later)**.
The register below documents the licences of the key system dependencies, libraries and AI models used by the application, with particular attention to the **Music Analysis** module.

---

## 1. Audio Engine and System Libraries

| Component / Dependency | Role in the project | Licence | GPL-3.0 compatibility |
| :--- | :--- | :--- | :--- |
| **GStreamer** | Main multimedia framework, demuxing, decoding, `audiomixer` | **LGPL-2.1-or-later** | Fully compatible (the LGPL allows linking with GPL-3.0) |
| **PipeWire** | Linux sound server, low-latency audio output | **MIT** | Fully compatible |
| **WASAPI (`wasapi2sink`)** | System audio API of Windows 10/11 | **System OS API (Windows)** | Fully compatible (an operating system component, not bundled) |
| **GStreamer Plugins (Windows bundle)** | `gst-plugins-base`, `gst-plugins-good`, `gst-plugins-bad` (`wasapi2`, `bs2b`, `freeverb`), `gst-plugins-ugly`, `gst-libav` (FFmpeg) | **LGPL-2.1-or-later / GPL-2.0-or-later** | Fully compatible with GPL-3.0 (the `ugly`/`libav` plugins under GPL-2.0+ are compatible with GPL-3.0-or-later; dynamically linked DLLs) |
| **Rubber Band Library** | Advanced time-stretching & pitch-shifting engine (Linux: system lib, Windows: `vcpkg` `x64-windows`) | **GPL-2.0-or-later** | Fully compatible with GPL-3.0 |
| **SoundTouch** | Alternative tempo/pitch/rate processor (Linux: system lib, Windows: `vcpkg` `x64-windows`) | **LGPL-2.1-or-later** | Fully compatible with GPL-3.0 |
| **SQLite / SQLx** | Local database of metadata, history and analyses | **Public Domain / MIT / Apache-2.0** | Fully compatible |

---

## 2. AI Models and Dependencies of the Music Analysis Module

| Component | Provider / Source | Code / Model Licence | Distribution notes |
| :--- | :--- | :--- | :--- |
| **Spotify Basic Pitch** | Spotify Audio Intelligence Lab | **Apache-2.0** | Commercial and non-commercial use allowed; compatible with GPL-3.0. The model is not bundled in git or in the AppImage. Earlier versions offered it for download, but the app never ran it and no longer offers it. |
| **HTDemucs v4** | Meta AI Research | **MIT (code) / CC-BY-NC 4.0 (weights)** | Non-commercial use of the weights in the default version. The model is not bundled in git or in the AppImage. Earlier versions offered it for download, but the app never ran it and no longer offers it: separation always uses the built-in DSP. |
| **Open-Unmix** | Inria / Sony CSL | **MIT** | A fully open alternative for 4-stem separation with open weights. |
| **Classic DSP Engine (Chords, Notes, Stems)** | Auralune Native (original Rust code) | **GPL-3.0-or-later** | Our own implementation based on Goertzel algorithms, Viterbi HMM and Linkwitz-Riley filters, without external ML libraries. |
| **`tract`** | Sonos | **MIT / Apache-2.0** | ONNX inference library written in Rust, compiled into the app. It runs the CLAP sound similarity model. |

---

## 3. AI Model Distribution Rules
1. The git repository and binary packages (AUR `auralune-bin`, AppImage) **contain no deep learning model weights**.
2. Weights are downloaded only by the built-in `Model Manager` at the user's direct request and stored locally in the XDG user data directory (`~/.local/share/auralune/models/`).
3. Every model in the catalog has an explicitly stated licence, source address and SHA-256 checksum.

