# ADR 0020: Gapless playback uses `concat`, crossfade uses `audiomixer`

- **Status**: Accepted
- **Date**: 2026-12-10
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

The pipeline stopped completely between tracks, which left a gap. Crossfade faded the old track out and only then faded the new one in, so the two never overlapped.

## Decision

Each track is decoded in its own part of the pipeline, and the next local track is prepared before the current one ends. The two are joined in one of two ways:

- crossfade off: GStreamer's `concat`, which plays them back to back;
- crossfade on: GStreamer's `audiomixer`, which overlaps them with equal-power curves.

Only local files are joined. Streams, radio and stems, and crossfades between tracks with different sample rates or channel counts, use the simpler switch or fade-out and fade-in.

- **Why join tracks in a running pipeline**: stated: so that the output never stops, and so that crossfade really overlaps.
- **Why not mix different formats**: stated: nothing is resampled without the listener knowing.
- **Why these two elements and not another GStreamer method**: rationale unknown. No alternatives are recorded.

## Consequences

- The next track is chosen before it is heard. Queue edits, shuffle, repeat and "stop after current" must be able to undo that choice.
- The queue and the shown position change when the listener reaches the new track, not when decoding of the old one ends.
- ReplayGain is applied per track, so overlapping tracks keep their own gain.
- The two paths behave differently and need separate tests.
- The handover is driven by the playback ticker ([ADR 0015](0015-backend-playback-ticker.md)).

## Evidence

- [`crates/audio-engine/src/pipeline/deck.rs`](../../crates/audio-engine/src/pipeline/deck.rs), [`crates/audio-engine/src/pipeline/gapless.rs`](../../crates/audio-engine/src/pipeline/gapless.rs), [`crates/audio-engine/src/pipeline/crossfade.rs`](../../crates/audio-engine/src/pipeline/crossfade.rs), [`docs/architecture.md`](../../docs/architecture.md) (section 3)
- [`e91c0d80`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/e91c0d807a5b0128baace97693af2fe5e2bcadf0) (2026-12-10): gapless playback through `concat`
- [`770fa629`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/770fa6299a0d1eceddcbab9e719380d641bf8f0f) (2026-12-10): overlapping crossfade through `audiomixer`
