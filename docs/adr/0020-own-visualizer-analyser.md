# ADR 0020: Our own analyser instead of the GStreamer spectrum element

- **Status**: Accepted. Supersedes the use of the `spectrum` element in ADR 0010 and ADR 0011.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The analysis point in the pipeline runs ahead of what the listener hears by the length of the output buffer. Visualizers and meters should show the audio being heard.

## Decision

A probe after the last effect only copies samples into a lock-free ring. A separate thread measures the audio around the heard position, up to 60 times a second, and sends binary frames over a dedicated Tauri channel instead of the playback status events.

## Consequences

- The picture matches the sound, and no analysis runs on the audio thread.
- Nothing is copied while no visualizer is shown.
- Band splitting, loudness and meter calibration are now project code to maintain and test.

## Sources

- **Files**: `crates/audio-engine/src/analyser/mod.rs`, `src/state/visualizerFeed.ts`
- **Commits**: `0941018` (replaces the spectrum element); `dd53c9a` (the earlier 20 Hz spectrum)
