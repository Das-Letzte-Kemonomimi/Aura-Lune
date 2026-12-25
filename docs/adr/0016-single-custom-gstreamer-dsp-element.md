# ADR 0016: One custom GStreamer element runs both pitch and tempo engines

- **Status**: Accepted. Replaces the choice of GStreamer's `pitch` element in [ADR 0001](0001-dsp-engine-integration.md) (section 3) and [ADR 0004](0004-rubberband-soundtouch-dsp-engines.md) (section 3).
- **Date**: 2026-10-24 (playback), 2026-11-01 (export)
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

ADR 0001 and ADR 0004 chose GStreamer's ready-made `pitch` element for SoundTouch and a separate path for Rubber Band. Before this change the playback pipeline contained only `pitch`: selecting Rubber Band changed the allowed ranges, but the sound still went through SoundTouch.

## Decision

Playback and export use one element of our own, `auralune_dsp`. It hosts Rubber Band and SoundTouch behind the shared `AudioProcessor` trait and passes the audio through unchanged in bypass. The `pitch` element is no longer used. This is close to option 2 of ADR 0001.

- **Why for playback**: rationale unknown. The commit is a release commit without a body, and its changelog entry only says that the element was added.
- **Why for export**: stated. Export was hard-wired to `pitch`, and SoundTouch gave audible chopping and phasing at slow tempos such as 0.55x.

## Consequences

- Both engines, playback and export share one code path, and the engine can change without a different pipeline.
- The project maintains what `pitch` did for it: buffering, timestamps, latency reporting, and draining at the end of a track.
- The element accepts interleaved 32-bit float audio up to 192 kHz. Anything above is resampled first.
- The element runs on the audio thread, so it must follow [ADR 0017](0017-lock-free-audio-thread-settings.md).

## Evidence

- [`crates/audio-engine/src/dsp_node/mod.rs`](../../crates/audio-engine/src/dsp_node/mod.rs), [`crates/audio-engine/src/dsp_node/element.rs`](../../crates/audio-engine/src/dsp_node/element.rs), [`crates/audio-engine/src/transcoder/effects.rs`](../../crates/audio-engine/src/transcoder/effects.rs), [`crates/dsp-api/src/lib.rs`](../../crates/dsp-api/src/lib.rs)
- [`79b1fb40`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/79b1fb405f7d129231993c3dac1bb8f1ed90f4e5) (2026-10-24): replaces `pitch` in the playback pipeline
- [`430a186f`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/430a186f650df0cbb8ea26d332cdf8e7a7bd64a0) (2026-11-01): replaces `pitch` in the export pipeline
