# ADR 0016: Pitch and tempo before the output queue, other effects after it

- **Status**: Accepted. Supersedes the effect order given in ADR 0011.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

Rubber Band and SoundTouch produce audio in bursts, so the pipeline needs a large output queue (600 ms by default, raised from 80 ms against stuttering). Anything placed before that queue is heard only after it has drained: effects used to sit there, and their changes were measured to arrive 720–820 ms late.

## Decision

Only pitch, tempo and rate sit before the queue. Reverb, equalizers, dynamics, widener, crossfeed, limiter and the analyser sit after it. User volume is the last stage before the sink.

## Consequences

- Equalizer and effect changes are heard after the sink buffer only.
- Pitch and tempo changes are heard later, by the length of the queue plus the sink buffer.
- Volume never changes what the effects or the visualizers see.

## Sources

- **Files**: `crates/audio-engine/src/pipeline/graph.rs`, `docs/architecture.md` (section 3)
- **Commits**: `da27bb5` (queue raised to 600 ms); `2c97ad8` (effects moved after the queue); `0941018` (analyser placed after the last effect)
