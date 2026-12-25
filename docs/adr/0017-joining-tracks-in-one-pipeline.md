# ADR 0017: Join tracks inside one running pipeline

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The pipeline used to stop completely between tracks, which left a gap. Crossfade only faded one track out and then the next one in, without overlapping them.

## Decision

Each track gets its own decoder bin, and the bins join ahead of the shared effects chain: through `concat` with crossfade off, through `audiomixer` with it on. Tracks whose sample rate or channel count differ are never mixed, so that nothing is resampled without the user knowing. They fade out, then in. Streams, radio and stems are not joined: the next one loads after the previous one ends.

## Consequences

- The effects chain and the sink keep running across track changes.
- ReplayGain is applied per track, so overlapping tracks keep their own gain.
- The prepared track has to be dropped or rebuilt when the queue changes or the user seeks. This has caused bugs, including a deadlock.

## Sources

- **Files**: `crates/audio-engine/src/pipeline/deck.rs`, `gapless.rs` and `crossfade.rs` in the same folder, `docs/architecture.md` (section 3)
- **Commits**: `e91c0d8` (gapless through `concat`); `770fa62` (real crossfade through `audiomixer`); `c73c72c` (deadlock when a prepared track is discarded); `ee710ff` (handover and overlap fixes)
