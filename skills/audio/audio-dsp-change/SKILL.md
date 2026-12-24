---
name: audio-dsp-change
description: Modify and verify real-time audio, GStreamer pipeline, DSP engine, or track analysis code in Aura-Lune (`crates/audio-engine`, `crates/dsp-api`, `crates/dsp-rubberband`, `crates/dsp-soundtouch`). Use when touching GStreamer callbacks, pad probes, `auralune_dsp`, buffer handling, or audio analyzers.
---

# Modifying Audio Engine & Real-Time DSP

Use Context7 (`resolve-library-id` → `query-docs`) for `gstreamer 0.25` / `glib 0.22` API signatures before guessing element or pad APIs.

## 1. Classify the Execution Context

Before editing, identify which context the code runs in:

- **Hot Audio Thread** (`dsp_node.rs`, `pipeline/probes.rs`, `dsp-rubberband`, `dsp-soundtouch`): Real-time streaming thread.
- **Control Plane** (`pipeline/{graph,dsp,reverb,effects,equalizer,fades,source,stems,transport,seek,queue_ops,track_switch,snapshot}.rs`): Runs from commands/ticker off the streaming callback.
- **Offline Analysis / Tagging** (`analysis/`, `hpss.rs`, `stem_separator/`, `transcoder/`, `metadata_editor.rs`): Runs inside `spawn_blocking` or worker threads.

## 2. Apply Real-Time & Pipeline Invariants

1. **Zero allocations & no blocking contention on hot paths**:
   - Never allocate (`Vec::new`, `Vec::push`, `Box::new`, `String`, `format!`), perform file/network I/O, or log unthrottled in pad probes or `auralune_dsp` processing callbacks.
   - `auralune_dsp` holds its state mutex only for one buffer swap/process call; `prepare()` for new caps or block sizes must run **outside** the lock.
   - Bypass is lock-free (`AtomicU8` + `gst_base::BaseTransform::set_passthrough`); when exiting Bypass into active DSP, rebase the timeline in `pipeline/dsp.rs`.
2. **Thread communication & sample buffers**:
   - Pass probe/control settings through atomics (`rt_cell::RtCell`, `AtomicBool`, `AtomicU64`) or pre-allocated ring buffers; cache Caps-derived channel counts rather than querying per buffer.
   - Convert buffer bytes to `f32` strictly via `audio_engine::rt` (`f32_samples`, `map_f32_samples_in_place`, `process_f32_in_place`) — never `slice::from_raw_parts`. Throttle logs with `rt::RateLimiter`.
3. **Locking, URIs & Bus ownership**:
   - Lock order in `pipeline/`: `inner` may be held while acquiring `queue`, **never the reverse**. Always use `sync::LockExt::lock_safe()`, never `lock().unwrap()`.
   - Construct GStreamer URIs only via `audio_engine::uri` (`media_uri`, `media_uri_checked`, `local_path`).
   - Drain bus messages only in `pipeline/bus/mod.rs::poll_events` (driven by `playback_ticker.rs`).
4. **Windows native DSP & sink rules**:
   - Build `rubberband` and `soundtouch` via `vcpkg` using the **dynamic `x64-windows` triplet** (upstream `rubberband` rejects static Windows triplets like `x64-windows-static-md`). Runtime DSP and GStreamer DLLs must be staged directly beside `auralune-desktop.exe` (`./`), not only under `gstreamer\bin\`.
   - Keep platform-specific sink code inside `crates/audio-engine/src/pipeline/sink/{linux,windows}.rs`; guard `sink.find_property("device")` before querying device properties.

## 3. Offline Analysis & Cache Versioning

- Decode analysis streams through `analysis::decode::DecodeSession` (timed pulls, bus error check, `Null` on drop) and stream waveforms with `SpectralWaveformAccumulator` (never buffer whole tracks).
- Hash audio files with `model_manager::cached_file_sha256`.
- Bump `CHORD_ANALYZER_VERSION` or `TRANSCRIPTION_ANALYZER_VERSION` whenever analyzer behavior changes so cached `storage` rows invalidate cleanly. Compute transcription onsets in `f64` from the fractional hop.

## 4. Mandatory Verification Sequence

1. Add or update tests in `crates/audio-engine/tests/it/` (declare new files in `it/main.rs`) (or companion `src/*_test.rs` via `#[path = "..."]`, never inline `mod tests`).
2. For work inside the audio and DSP crates, format, lint, and run GStreamer tests **single-threaded**:
   ```bash
   cargo fmt --all --check
   cargo clippy --workspace --all-targets --all-features -- -D warnings
   GST_DEBUG=2 cargo test -p audio-engine -p dsp-api -p dsp-rubberband -p dsp-soundtouch -- --test-threads=1
   cargo test -p auralune-desktop --test desktop_smoke_test -- --nocapture
   ```
   *(On headless Linux hosts without PipeWire/PulseAudio, load a PulseAudio null sink `DummyOutput`. On headless Windows CI, set `AURALUNE_HEADLESS_AUDIO=1` to use the clocked `fakesink` fallback in `pipeline/sink/windows.rs`. Always construct test URIs with `media_uri(...)`, never `format!("file://{path}")`.)*
3. For cross-crate work, run `./tests/run_all_tests.sh --fix` once at the end instead of the step 2 commands.
