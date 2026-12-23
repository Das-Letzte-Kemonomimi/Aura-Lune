# ADR 0012: Architecture of the Music Analysis Suite (Chord Detection, Note Transcription and Stem Separation)

- **Status**: Accepted
- **Date**: 2026-11-14
- **Authors**: Kitsune Player / Auralune Team
- **Update (2026-12-23)**: the `analysis-ml` Cargo flag was removed. No code was ever compiled behind it: stem models run through the external worker, and downloaded models are checked at run time. `get_analysis_capabilities` reports the GPU and the models only.
- **Context**: Auralune is growing into an advanced music player for audiophiles, producers and music enthusiasts on Linux. The user asked for a comprehensive set of music analysis tools:
  1. Real-time chord detection and a progression timeline aligned with the beat grid and with playback.
  2. Polyphonic note transcription with an interactive Piano-Roll view and export to MIDI.
  3. Separation of a track into instruments/stems (Vocals, Drums, Bass, Other), with independent mixing, vocal muting (Karaoke mode) and soloing.
  4. Safe management of machine learning models (without cluttering the git repository and install packages with neural network weights).

---

## 1. Architectural options considered

### Option 1: Bundling ONNX models monolithically in the package and building them into the audio path
- **Description**: include the Demucs and Basic Pitch model weights in the AppImage binary artifact and run inference directly in the player process.
- **Disadvantages**:
  - The AppImage would grow from 47 MB to more than 1.5–2.5 GB.
  - Every user would need the CUDA/ROCm/ONNX Runtime libraries at install time, even if they only want to listen to music.
  - Risk of audio dropouts (xruns) when audio threads and inference processes share resources.

### Option 2: Hybrid architecture with the `analysis-ml` Cargo flag, an offline worker and a synchronous Stem Mixer (Chosen)
- **Description**:
  1. **Functional split**:
     - **Classic DSP core (always active, zero weights)**: Krumhansl-Schmuckler and Harte chromagram template matching with HMM/Viterbi smoothing for chords, and spectral salience analysis for notes. It works 100% locally, instantly and without downloading any files from the network.
     - **ML module (`analysis-ml`)**: optional advanced deep models (HTDemucs for stem separation, Spotify Basic Pitch for polyphonic transcription) through `ort` or a dedicated external sidecar process.
  2. **Model Manager**:
     - Model weights are **never** included in the git repository or the AppImage.
     - Models are downloaded only at the user's explicit request in Settings, with SHA-256 checksum verification, and stored in `~/.local/share/auralune/models/`.
  3. **Separation and Stem Mixer in the audio path**:
     - Separation runs in the background as an asynchronous, low-priority (nice) job (`AnalysisJobQueue`) without disturbing the audio thread.
     - Separated stems are saved as lossless FLAC in `~/.cache/auralune/stems/<hash>/`.
     - The stem mixer (`StemMixer`) sums samples synchronously on the fly with sample accuracy and passes the result to `queue_in -> AuraluneDsp`. This makes Rubber Band, SoundTouch, the equalizer and the limiter work identically on the mixed stems, without clock desynchronisation.

---

## 2. Design decisions

1. **Cargo flag**: create the `analysis-ml` flag for the `audio-engine` and `auralune-desktop` crates.
2. **Environment capabilities**: the Tauri command `get_analysis_capabilities` returns the hardware capabilities and model status, so the interface can hide or enable the relevant features.
3. **SQLite database**: additive migrations that create these tables:
   - `track_chords` (stores the beat grid, chords and any user corrections),
   - `track_transcriptions` (stores the extracted MIDI notes),
   - `stem_tracks` (paths to the generated FLAC files for each stem),
   - `ai_models` (registry of installed models with SHA-256 checksums and licences).
4. **User interface**:
   - `ChordTimelineView`: a responsive chord timeline synchronised with the track position, with transposition on Pitch Shift changes and export to ChordPro/MIDI.
   - `PianoRollCanvas`: a piano-roll view on an HTML5 Canvas, with navigation by clicking a note and export to a `.mid` file.
   - `StemMixerModal`: a 4-stem mixer (Vocals, Drums, Bass, Other) with volume control, solo/mute and a quick Karaoke mode.
   - `ModelManager`: a panel in Settings for downloading and importing models, with SHA-256 checksum verification.

---

## 3. Consequences and benefits

- **Package size stays safe**: the AppImage keeps its light size (~47 MB).
- **GPL-3.0 compliance**: the licence of every model is verified (e.g. Apache-2.0 for Spotify Basic Pitch, MIT/CC for the Demucs models).
- **Clean isolation of the audio thread**: the audio callback performs no memory allocation, SQL queries or network requests.
- **Smooth changes on the fly**: the user can change tempo (Rubber Band/SoundTouch) and key in real time, and the detected chords and notes are transposed automatically in the interface.

