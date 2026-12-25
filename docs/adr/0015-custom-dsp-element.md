# ADR 0015: One custom GStreamer element for pitch and tempo

- **Status**: Accepted. Supersedes the parts of ADR 0001 and ADR 0004 that chose the GStreamer `pitch` element for SoundTouch and a pipeline restart on engine change.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

ADR 0004 planned two mechanisms: GStreamer's `pitch` element for SoundTouch and a separate path for Rubber Band. The code no longer uses `pitch`. Why the plan changed: **rationale unknown**.

## Decision

All engines (Bypass, SoundTouch, Rubber Band R2 and R3) run inside one in-house element, `auralune_dsp`. Bypass passes buffers on untouched without taking a lock. Processing may hold one mutex for one buffer, as the documented exception to the "no locks on the audio thread" rule, because the engines need exclusive access.

## Consequences

- Every engine shares the same seek, drain and latency handling, which the project now maintains itself.
- Changing engine keeps the pipeline. Leaving Bypass needs no seek; other changes seek to the current position.
- Control code must prepare engines outside the lock, or it can stall audio.

## Sources

- **Files**: `crates/audio-engine/src/dsp_node/mod.rs`, `crates/audio-engine/src/pipeline/dsp.rs`, `crates/AGENTS.md` (Real-Time Audio Safety)
- **Commits**: `96fb263` (one table of processors; R2 and R3 as separate engines); Introducing commit: not in the available history (shallow clone).
