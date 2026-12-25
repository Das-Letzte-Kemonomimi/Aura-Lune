# ADR 0031: Stem separation runs the built-in DSP only

- **Status**: Accepted in practice. Differs from ADR 0012 and ADR 0013, which describe neural models run by an external worker.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The app offered HTDemucs and other separation models for download, but no code in this repository loads or runs them, and no trace of such code was found in the commit history (see also [ADR 0023](0023-in-process-sound-similarity-model.md)). Whether this is a deliberate choice or unfinished work: **rationale unknown**.

## Decision

Every separation uses the in-house harmonic/percussive algorithm (HPSS) with filters. Models that nothing runs are not offered for download.

## Consequences

- Separation works offline with nothing to download.
- New results are labelled with the built-in engine. Results from before this change keep the model name that they were saved with.
- A model downloaded by an earlier version stays listed as unused until the user deletes it.

## Sources

- **Files**: `crates/audio-engine/src/stem_separator/mod.rs`, `crates/audio-engine/src/stem_separator/project.rs`, `crates/audio-engine/src/model_manager.rs`, `src-tauri/src/commands/stems/models.rs`
- **Commits**: `78af7a5` (HPSS separation and model downloads); `4ecc62c` (cascaded separation and model packs)
