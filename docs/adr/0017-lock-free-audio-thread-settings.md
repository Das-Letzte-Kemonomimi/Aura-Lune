# ADR 0017: Settings reach the audio thread without locks

- **Status**: Accepted
- **Date**: 2026-11-22, tightened on 2026-12-23
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

Effects and the pitch/tempo element run on GStreamer's streaming threads. A thread that waits there can make the sound drop out. The effects first read their settings through an `RwLock`. That was replaced by `crossbeam`'s `AtomicCell`, which turned out to use shared global spinlocks for any value larger than a machine word, so a paused writer could still hold up the audio thread.

## Decision

The control side passes settings to the audio thread through atomics, pre-allocated buffers or lock-free channels. Settings larger than a word use our own `RtCell`: the reader never waits, and if a write overlaps its read it keeps the previous value.

There is one named exception. `auralune_dsp` holds a mutex while it processes one buffer, because Rubber Band and SoundTouch need exclusive access. Slow preparation of an engine happens outside that lock, and bypass takes no lock.

- **Why**: stated in the module comments and in both commits.
- **Why our own cell and not an existing crate**: rationale unknown.

## Consequences

- Moving a slider cannot block the effects.
- An `RtCell` value must be a small `Copy` type that packs into 64-bit words, and only one streaming thread may read it.
- A setting can take effect one buffer late.
- New code on the audio thread must not allocate, do I/O or take a mutex. The rules and the one exception are written down in `crates/AGENTS.md`.

## Evidence

- [`crates/audio-engine/src/rt_cell.rs`](../../crates/audio-engine/src/rt_cell.rs), [`crates/audio-engine/src/rt.rs`](../../crates/audio-engine/src/rt.rs), [`crates/audio-engine/src/dsp_node/mod.rs`](../../crates/audio-engine/src/dsp_node/mod.rs), [`crates/audio-engine/src/pipeline/probes.rs`](../../crates/audio-engine/src/pipeline/probes.rs), [`crates/AGENTS.md`](../../crates/AGENTS.md) ("Real-Time Audio Safety")
- [`9f53939b`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/9f53939be4b3c68fe9916788dc3e7308aa02d888) (2026-11-22): removes the `RwLock` and moves engine preparation outside the lock
- [`30e0a5e2`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/30e0a5e2b1433b0e5d6642f78c0a939e7ac7b2a9) (2026-12-23): replaces `AtomicCell` with `RtCell`
