# ADR 0031: Stem separation runs the built-in DSP only

- **Status**: Accepted in practice. Differs from ADR 0012 and ADR 0013, which describe neural models run by an external worker.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The app offers HTDemucs and other separation models for download, but no code in this repository loads or runs them, and no trace of such code was found in the commit history (see also [ADR 0023](0023-in-process-sound-similarity-model.md)). Whether this is a deliberate choice or unfinished work: **rationale unknown**.

## Decision

Every separation uses the in-house harmonic/percussive algorithm (HPSS) with filters. The selected model only labels the result.

## Consequences

- Separation works offline with nothing to download.
- Downloading a separation model does not change the result, although the README and feature matrix present HTDemucs as an available engine.
- Results are labelled with a model name that did not produce them.

## Sources

- **Files**: `crates/audio-engine/src/stem_separator/mod.rs`, `crates/audio-engine/src/stem_separator/project.rs`, `crates/audio-engine/src/model_manager.rs`, `src-tauri/src/commands/stems/models.rs`
- **Commits**: `78af7a5` (HPSS separation and model downloads); `4ecc62c` (cascaded separation and model packs)
