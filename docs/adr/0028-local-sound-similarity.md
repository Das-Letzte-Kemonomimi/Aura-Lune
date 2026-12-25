# ADR 0028: Compute sound similarity locally with `tract`

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

"Songs that sound alike" and playlists from a description need a machine-learning model. The repository allows no Python.

## Decision

A CLAP model runs on the user's machine through `tract`, a Rust ONNX library. The model is an optional, checksum-verified download. Without it, song radio falls back to matching by tags, and a description only applies the filters found in its text. Why `tract` was chosen over other ONNX runtimes: **rationale unknown**.

## Consequences

- No Python is needed, and songs are not sent to a service for analysis.
- Analysis runs on one low-priority CPU thread, so a large library takes time. It can be paused.
- Results depend on the model, so they are stored separately from the tags.

## Sources

- **Files**: `crates/sound-embed/src/lib.rs`, `crates/sound-embed/src/model.rs`, `crates/audio-engine/src/sound_models.rs`, `AGENTS.md` (Conventions)
- **Commits**: `ff5fcb6` (adds the crate and the downloads); `e4578a3` (playlist from a description)
