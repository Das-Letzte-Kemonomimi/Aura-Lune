# ADR 0001: Strategy for integrating DSP engines (SoundTouch and Rubber Band) with GStreamer

- **Status**: Accepted for the prototyping stage (Stage 0)
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune Team
- **Update (2026-12-25)**: GStreamer's `pitch` element is no longer used. Playback replaced it with the project's own `AuraluneDsp` element in v0.2.1 (`79b1fb40`, 2026-10-24), and the transcoder followed in `430a186f` (2026-11-01). `AuraluneDsp` (`crates/audio-engine/src/dsp_node/`) runs Bypass, Rubber Band and SoundTouch behind the shared `AudioProcessor` trait, which is close to Option 2 below, except that it subclasses `gst::Element` rather than `AudioFilter`. Rationale for the playback change: unknown, neither the commit nor its changelog entry states one. For the transcoder, the changelog entry in `430a186f` gives audible SoundTouch artifacts at slow tempos (e.g. 0.55x). The Stage 0 decision below is kept as history; [ADR 0016](0016-single-custom-gstreamer-dsp-element.md) describes the current element.
- **Context**: The player needs independent, real-time control of pitch (semitones/cents), tempo (tempo_ratio) and speed (rate_ratio), with a choice of engine: **SoundTouch** or **Rubber Band**.

---

## 1. Architectural options considered

### Option 1: Hybrid, with the native GStreamer element for SoundTouch (`pitch`) + a dedicated element for Rubber Band
- **Description**:
  - For **SoundTouch**: use the official GStreamer `pitch` plugin (`gst-plugins-bad`), which wraps SoundTouch internally and exposes GObject properties: `pitch`, `tempo`, `rate`.
  - For **Rubber Band**: build a custom GStreamer element in Rust (`gst::subclass::AudioFilter`) that links to `librubberband` through its C ABI (`rubberband-c.h`).
- **Advantages**:
  - SoundTouch works out of the box on Arch/CachyOS without custom buffering, with native handling of GStreamer segment events and the clock.
  - Uses the optimised audio format conversions inside the GStreamer pipeline.
- **Disadvantages**:
  - Two different mechanisms for managing the processors' internal state.
  - Limited control over SoundTouch-specific parameters (e.g. speech mode, AA sequence size), not all of which are exposed through the properties of the `pitch` element.

### Option 2: A unified pipeline filter based on a shared `AudioProcessor` trait
- **Description**:
  - Create a unified GStreamer element (`kitsune-dsp-filter`, based on `gst_audio::subclass::AudioFilter`) that delegates sample processing to an instance implementing the `AudioProcessor` trait.
  - Both `SoundTouchProcessor` and `RubberBandProcessor` implement the same interface:
    ```rust
    pub trait AudioProcessor: Send {
        fn name(&self) -> &'static str;
        fn prepare(&mut self, format: AudioFormat, max_block_frames: usize) -> Result<(), DspError>;
        fn set_params(&mut self, params: DspParams) -> Result<(), DspError>;
        fn process(&mut self, input: &[f32], output: &mut Vec<f32>) -> Result<ProcessStatus, DspError>;
        fn latency_frames(&self) -> usize;
        fn reset(&mut self) -> Result<(), DspError>;
        fn drain(&mut self, output: &mut Vec<f32>) -> Result<ProcessStatus, DspError>;
    }
    ```
- **Advantages**:
  - Identical semantics, shared telemetry, and consistent unit tests on raw PCM buffers without the whole GStreamer pipeline.
  - Full control over buffer flushing, padding and latency compensation.
  - Easy to swap the implementation in tests (e.g. a MockProcessor for seek/EOS tests).
- **Disadvantages**:
  - Requires an FFI adapter for both engines (although SoundTouch and Rubber Band both have a well-documented C ABI).

---

## 2. Evaluation matrix

| Criterion | Option 1 (Ready-made `pitch` + Rubber Band adapter) | Option 2 (Shared `AudioProcessor` in a GStreamer element) |
|---|---|---|
| **Dynamic pitch/tempo/rate** | Very good for SoundTouch (`pitch.set_property("pitch", ...)`); Rubber Band needs an adapter. | Excellent: shared parameter smoothing at audio block boundaries. |
| **Seek handling** | Automatic through GStreamer for SoundTouch; the adapter needs a correct `GstEvent::Seek` implementation and reset. | Controlled explicitly through reset and drain in `AudioProcessor::reset()`. |
| **EOS & Drain** | `pitch` in GStreamer correctly pushes the remaining samples before EOS. | Requires careful `drain()` handling in the filter so the tail of the track is not cut off. |
| **Gapless Playback** | GStreamer copes well with `playbin3` / dynamic pad linking, but changing parameters between tracks requires a filter reset. | Allows a precise state reset between tracks without destroying and reallocating buffers. |
| **Latency compensation** | The `pitch` element declares its latency in the GStreamer pipeline. | Explicit `latency_frames()` reporting and a `GstMessageLatency` event posted to the bus. |
| **CPU usage & Xruns** | SoundTouch: very low (<1% CPU). Rubber Band (R3): higher (about 2-5% CPU), depending on the transients mode. | Identical CPU usage for the DSP cores, optimised by avoiding unnecessary memory copies. |
| **Licensing** | SoundTouch: LGPL-2.1-or-later. Rubber Band: GPL-2.0-or-later. | Exactly the same: including Rubber Band forces GPL-3.0-or-later for the whole binary artifact. |
| **Packaging (Arch/CachyOS)** | The system packages `gstreamer`, `gst-plugins-bad`, `soundtouch` and `rubberband` are available in the distribution's repository. | Requires the `rubberband` and `soundtouch` dev headers at build time (both are present on the development system). |

---

## 3. Decision

1. **In Stage 0 (Spike & Walking Skeleton)**:
   - We adopt the **`pitch` (SoundTouch)** element from `gst-plugins-bad` as the baseline for playback and pipeline verification. It works immediately, is thread-stable and lets us verify the PipeWire integration directly.
   - At the same time we introduce the domain abstraction layer `crates/dsp-api` (`AudioProcessor`, `DspParams`, `AudioFormat`), which defines the mathematical conversion model (e.g. semitones to a pitch ratio: $ratio = 2^{\frac{semitones}{12}}$).
2. **In Stage 3 (Full DSP)**:
   - We introduce the native `crates/dsp-rubberband` module, which uses `rubberband-c.h` (`RubberBandLiveShifter` / `RubberBandStretcher`) as an interchangeable processor in the pipeline or through a dedicated `gst::subclass` filter.
3. **Repository licence**:
   - We adopt **GPL-3.0-or-later** for the whole project, which fully respects the GPL-2.0-or-later licence of the Rubber Band library and the LGPL-2.1-or-later licence of the SoundTouch library.
