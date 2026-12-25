# ADR 0023: The sound similarity model runs inside the app with `tract`

- **Status**: Accepted
- **Date**: 2026-12-10
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

Song radio and Autoplay should find songs that sound alike, not only songs with similar tags. That needs a machine learning model. [ADR 0012](0012-music-analysis-chords-notes-and-stem-separation.md) already decided that models are optional downloads.

## Decision

The CLAP model runs inside the app, on the processor, with `tract`, an ONNX library written in Rust. The user downloads the model on request. The library is then analysed by one low-priority background thread, and the resulting vectors are stored in SQLite.

- **Why inside the app**: stated only as "no Python" and as sending nothing out of the computer.
- **Why `tract` and not ONNX Runtime, and why CLAP**: rationale unknown.

## Consequences

- No Python, graphics card driver or separate process is needed for this feature.
- Analysis uses one processor thread, so a large library takes a while. It can be paused.
- Without the model, or before a song is analysed, radio and Autoplay use the tags as before.
- Changing the model means analysing the library again, because each stored vector belongs to one model.
- `tract` is the only library in the workspace that runs machine learning models. ADR 0012 mentions an external worker for stem models, but the code at the time of recording contains none.

## Evidence

- [`crates/sound-embed/src/lib.rs`](../../crates/sound-embed/src/lib.rs), [`crates/sound-embed/src/model.rs`](../../crates/sound-embed/src/model.rs), [`crates/audio-engine/src/sound_models.rs`](../../crates/audio-engine/src/sound_models.rs), [`src-tauri/src/setup/sound_analysis.rs`](../../src-tauri/src/setup/sound_analysis.rs), [`crates/storage/src/embeddings.rs`](../../crates/storage/src/embeddings.rs), [`docs/FEATURE_MATRIX.md`](../../docs/FEATURE_MATRIX.md)
- [`ff5fcb6c`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/ff5fcb6cc69188b1841324c6f1d233523033033a) (2026-12-10): adds the model, the analysis and song radio
