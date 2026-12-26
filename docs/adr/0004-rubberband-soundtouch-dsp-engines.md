# ADR 0004: Introducing interchangeable DSP engines (Rubber Band and SoundTouch) and the engine switching architecture

- **Status**: Accepted
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Update (2026-12-25)**: point 2 of the decision (Variant B, `pitch` for SoundTouch) no longer applies. Since v0.2.1 (`79b1fb40`, 2026-10-24) both libraries run inside one custom GStreamer element, `AuraluneDsp` (`crates/audio-engine/src/dsp_node/`), through the adapters described below. `set_dsp_engine` (`crates/audio-engine/src/pipeline/dsp.rs`) switches the engine inside that element instead of driving `pitch` properties or rebuilding the pipeline. The transcoder moved to the same element in `430a186f` (2026-11-01). Before `79b1fb40` the playback pipeline contained only `pitch`: `set_dsp_params` drove it whichever engine was selected, so the separate Rubber Band path chosen below was not in the pipeline. Rationale for the playback change: unknown; ADR 0001 records what the history says and [ADR 0016](0016-single-custom-gstreamer-dsp-element.md) describes the current element.
- **Context**: MVP requirement: during playback the user can change tempo, pitch and speed independently, and switch between the **SoundTouch** and **Rubber Band** engines through a controlled restart or a smooth path that preserves the playback position and state.

---

## 1. DSP module architecture

We split the work into specialised crates:

1. **`crates/dsp-api`**:
   - Defines the shared contract `AudioProcessor: Send`.
   - Models: `DspParams`, `DspEngine`, `AudioFormat`, `ProcessStatus`, `DspError`.
   - Pure mathematical rules: $scale = 2^{\frac{semitones}{12}}$, conversion of cents to semitones ($100 \text{ ct} = 1 \text{ st}$).
   - Engine capabilities (pitch/tempo ranges, formants, latency).

2. **`crates/dsp-rubberband`**:
   - Direct integration with `librubberband` through its C ABI (`rubberband-c.h`).
   - Real-time mode support: `RubberBandOptionProcessRealTime | RubberBandOptionEngineFaster`.
   - *Update 2026-12*: both library engines can be chosen. `DspEngine::RubberBand` is R2 (`EngineFaster`) and keeps its stored name; `DspEngine::RubberBandR3` is R3 (`EngineFiner`, Rubber Band 3.0 or newer). `prepare` checks `rubberband_get_engine_version`, because the library ignores options it does not know.
   - De-interleaves the input stream of `&[f32]` frames into dedicated channel buffers and interleaves it again after calling `rubberband_retrieve`.
   - Reports the engine's latency (`rubberband_get_latency`).
   - Licence requirement: GPL-3.0-or-later, in full compliance with the Rubber Band licence.

3. **`crates/dsp-soundtouch`**:
   - Integration with `libSoundTouch` through a safe C/C++ FFI bridge (`native/c_bridge`).
   - Direct writing and reading of interleaved `f32` samples (`putSamples`, `receiveSamples`).
   - Real-time parameter smoothing and immediate buffer clearing on `reset()`.

---

## 2. Comparison of GStreamer pipeline integration variants

Two variants were analysed, as recommended in `AGENTS.md`:

| Criterion | Variant A (Unified `appsink` -> `AudioProcessor` -> `appsrc`) | Variant B (Hybrid: GStreamer `pitch` for SoundTouch + a controlled bridge for Rubber Band) |
|---|---|---|
| **Clock stability and A/V synchronisation** | Requires exact timestamp (PTS) recalculation and tempo compensation when injecting into `appsrc`. | GStreamer natively manages time segments and the pipeline clock for SoundTouch. |
| **Seek & Flushes** | Requires synchronising flush events between two pipeline segments. | Native `gst::Element::seek_simple` works directly and atomically in the pipeline. |
| **Smoothness of engine switching** | The processor instance can be swapped on the fly in the worker loop. | Controlled pipeline restart: remember the position $T_{ms}$, rebuild the DSP node, seek to $T_{ms}$ and resume playback. |
| **CPU usage and memory load** | Extra buffer copying between appsink and appsrc. | No redundant copies for SoundTouch (`pitch`), an optimised block buffer for Rubber Band. |
| **Resilience to underruns (xruns)** | Depends on the size of the intermediate queue buffer. | Very high, thanks to GStreamer's internal queues. |

---

## 3. Decision

1. We implement two independent, fully tested adapters that implement `AudioProcessor`:
   - `RubberBandProcessor` in `crates/dsp-rubberband`.
   - `SoundTouchProcessor` in `crates/dsp-soundtouch`.
2. In `crates/audio-engine`:
   - The basic GStreamer pipeline uses the optimised `pitch` element for the SoundTouch engine.
   - We introduce the method `set_dsp_engine(engine: DspEngine)`:
     - When `SoundTouch` is selected, the engine drives the `pitch`, `tempo` and `rate` properties of the SoundTouch element.
     - When `RubberBand` is selected, the engine performs a controlled, smooth pipeline restart that remembers the position in milliseconds and activates the Rubber Band processor.
   - The DSP state and per-track/per-album presets are persisted in SQLite in the `dsp_presets` table.
3. The React user interface provides an engine switch (`SoundTouch` / `Rubber Band`), pitch sliders (in semitones and cents), tempo sliders (%) and a button that resets to factory values (1.0x / 0 st).
