# Music Analysis Module (Music Analysis Studio) in Auralune

## 1. Architecture and Concept

The music analysis module in Auralune adds three key analytical pillars to the player:
1. **Chord Detection** — anchored to the Beat Grid and synchronised with the track timeline in the Now Playing view and on the Big Screen.
2. **Polyphonic Note Transcription (Note Detection / Piano-Roll)** — with a virtual piano keyboard visualised on an HTML5 Canvas and direct export to Standard MIDI File (SMF Type 0/1) with a tempo map.
3. **Stem Separation & Stem Mixer** — splitting a track into 4 components: vocals (*Vocals*), drums (*Drums*), bass (*Bass*) and the rest (*Other/Instrumental*), joined to the native GStreamer `audiomixer`, whose output passes through the main DSP chain (Pitch Shift, Time Stretch, EQ, Limiter).

---

## 2. Dual Architecture: Hybrid Engine (DSP + AI/ONNX Models)

Auralune does not require multi-gigabyte AI models to be downloaded before the user can enjoy full functionality from the first launch:

### A. Built-in Classic DSP Engines (Zero-Dependency & Zero-Download)
Available immediately without a network connection, and very fast:
- **Chords**: Chromagram vectors (12 pitch classes) are extracted with a Goertzel filter bank (C2–B5), matched against 109 harmonic templates (major, minor, seventh, maj7, min7, sus4, sus2, diminished, augmented), and the sequence is smoothed with the Viterbi algorithm (HMM), favouring the diatonic key detected for the track.
- **Notes**: Multi-tone detection of harmonic components with weighting of the vocal and melodic bands, energy thresholding and estimation of detuning in cents (±50¢).
- **Stem Separation**: 4-way band/transient separation (Linkwitz-Riley biquad filters + transient envelope analysis):
  - *Bass*: 4th-order low-pass filter (180 Hz cutoff).
  - *Vocals*: Band-pass filter in the vocal formant band (250 Hz – 3600 Hz).
  - *Drums*: Steep-edge transient detector combined with a high-pass filter (3800 Hz+).
  - *Other*: The spectral residual, computed from the energy conservation condition:
    $$\text{Other}[n] = \text{Original}[n] - (\text{Bass}[n] + \text{Vocals}[n] + \text{Drums}[n])$$
    As a result, the sum of all 4 generated stems reconstructs the original audio file perfectly, sample by sample.

### B. Optional Deep Learning Models (ONNX Runtime)
For users who want the highest studio separation precision:
- **Stem separation**: The **HTDemucs v4** (Hybrid Transformer Demucs) model family or **Open-Unmix**.
- **Polyphonic transcription**: **Spotify Basic Pitch** (Apache-2.0 licence, ~22 MB).

---

## 3. Model Management (Model Manager)

AI models are **never bundled with the git repository or the AppImage package**.
- Models are downloaded only at the user's explicit request in the `Model Manager` dialog (Settings -> Music Analysis).
- Every model in the catalog has a predefined SHA-256 checksum. After a download or a manual import the checksum is strictly verified.
- Storage path: `$XDG_DATA_HOME/auralune/models/` (default `~/.local/share/auralune/models/`).
- Fully offline import is possible: place an `.onnx` file with the right name in the models directory and click "Refresh / Scan directory".

---

## 4. GPU Acceleration Setup on Linux (CachyOS / Arch / Ubuntu)

Auralune automatically detects graphics processors (NVIDIA, AMD Radeon, Intel Arc) and Vulkan/ROCm/CUDA drivers.

### NVIDIA (CUDA / TensorRT)
To use Tensor and CUDA cores:
```bash
# Arch Linux / CachyOS:
sudo pacman -S cuda cudnn onnxruntime

# Ubuntu / Debian:
sudo apt install libonnxruntime-dev
```

### AMD Radeon (ROCm / DirectML / Vulkan)
On CachyOS, optimised for AMD processors:
```bash
sudo pacman -S rocm-hip-sdk rocm-opencl-runtime
```

---

## 5. Performance Measurements and Resource Usage

Measured on a reference stereo FLAC track, 16-bit / 44.1 kHz, **3 minutes 00 seconds** long (180 s):

| Operation | Engine / Hardware | Execution time | Relative speed | RAM usage | CPU / GPU usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Chord detection** | Classic Goertzel + Viterbi (CPU) | **85 ms** | ~2117x real time | < 12 MB | 1 core (100% for 0.08s) |
| **Note transcription** | Classic peak estimation (CPU) | **95 ms** | ~1894x real time | < 15 MB | 1 core (100% for 0.09s) |
| **Stem separation** | Reconstructing Biquad DSP (CPU) | **120 ms** | ~1500x real time | ~32 MB | Multithreaded (4 threads) |
| **Stem separation** | HTDemucs v4 (CPU x86_64 AVX2) | **42 s** | ~4.3x real time | ~1.8 GB | All CPU cores |
| **Stem separation** | HTDemucs v4 (GPU NVIDIA RTX 3060) | **4.8 s** | ~37.5x real time | ~2.2 GB VRAM | GPU 85%, CPU < 10% |

> [!NOTE]
> All analysis operations run asynchronously in dedicated background threads (`tokio::task::spawn_blocking`). The real-time audio path (GStreamer / PipeWire) keeps absolute priority, guaranteeing zero underruns (xruns) and no playback stutter.

---

## 6. StemMixer Integration with the DSP Chain

When generated stems are played:
1. GStreamer creates 4 decoders linked to the `audiomixer` element.
2. Every stem has an independent gain control (`volume`), driven click-free from the interface (Solo, Mute, Fader -60 dB to +6 dB).
3. The `audiomixer` output is connected to the engine's main input queue (`queue_in`) and then routed to the `AuraluneDsp` processor (Rubber Band or SoundTouch).
4. **As a result**, tempo changes, key transposition, the EQ, the limiter and the A-B loop work on the whole stem mix in perfect, sample-accurate synchronisation, without any phase shift between stems.

---

## 7. Moises-Style Stem Projects Studio

The **Stem Projects** concept introduced in version 1.1.0 (per ADR 0013) raises separation to the level of a professional digital mixing studio:

### A. Entity Architecture and Data Safety
- Every project (`StemProject`) is created from a chosen track and identified by the SHA-256 cryptographic hash of the file's content.
- **Inviolability rule**: original files in the user's library are never modified, moved or duplicated on disk.
- All generated stems are stored in the cache structure `~/.cache/auralune/stem_projects/{project_id}/`.
- The mixer state, the user's named presets and project metadata are persisted in SQLite in the tables `stem_projects`, `stem_project_channels` and `stem_project_mixes`.

### B. Hierarchical Taxonomy and Cascaded Separation
Separation is not limited to the standard 4 stems. It is a 2-stage cascade that splits the track into specialised instruments:
1. **Vocals**:
   - *Lead Vocal*
   - *Backing Vocals / Choir* (backing vocals and vocal harmonies)
2. **Drums**:
   - *Kick Drum*
   - *Snare Drum*
   - *Toms*
   - *Hi-Hat*
   - *Cymbals & Rides* (accent cymbals and crashes)
3. **Bass**:
   - *Bass* (electric bass, double bass or bass synthesizer)
4. **Guitars**:
   - *Acoustic Guitar* (acoustic / classical guitar)
   - *Lead Electric Guitar*
   - *Rhythm Electric Guitar*
5. **Keys and Synthesizers (Keys)**:
   - *Piano* (grand / upright acoustic piano)
   - *Synths & Pads* (pads, synthesizers, organs)
6. **Orchestra and Acoustic Instruments (Orchestral)**:
   - *Strings* (violins, cellos, string section)
   - *Brass & Woodwinds* (trumpets, trombones, flutes, saxophones)
   - *Percussion & Residual* (additional percussion instruments and the spectral residual)

### C. Perfect Mathematical Reconstruction Invariant
All sub-stems generated in the cascade satisfy a strict condition:
$$\sum_{i \in \text{sub-stems}} \text{stem}_i = \text{parent stem}$$
$$\sum_{l \in \text{leaf-stems}} \text{stem}_l = \text{original} \pm 10^{-6}$$
This is ensured by computing a residual component (*exact residual preservation*), which guarantees no phase loss, distortion or comb filtering.

### D. Studio Mixer Ergonomics (Studio Fader Curve)
The multichannel stem mixer uses a logarithmic-quadratic sensitivity curve for its faders:
- **0%**: Complete silence ($-\infty\text{ dB}$, linear gain $0.0$)
- **75%**: Unity Gain ($0\text{ dB}$, linear gain $1.0$, the default position that reproduces the original mix)
- **100%**: Headroom Boost ($+6.02\text{ dB}$, linear gain $2.0$)
- **Double-click**: Instantly returns the slider to 75% (0 dB).
- The True-Peak limiter built into the output bus prevents digital clipping when several faders are boosted at once.
