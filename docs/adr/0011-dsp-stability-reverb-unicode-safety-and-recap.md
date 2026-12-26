# ADR 0011: Audio DSP Engine Stability, Reverb, Japanese Unicode Safety, Listening Stats, and Onboarding

## Context
The user reported a number of functional and stability issues with the Auralune player:
1. **Drag & Drop**: dropping music folders froze the application, because folders were added directly as queue items without recursively searching for audio files, and database operations blocked the executor threads.
2. **Safety of paths with Japanese characters**: files and directories containing Japanese characters (Kanji, Hiragana, Katakana) or spaces caused errors in the GStreamer decoder (`uridecodebin`), which requires a strictly valid, percent-encoded URI (RFC 3986) (`url::Url::from_file_path`).
3. **Rubber Band artifacts (< 0.50x)**: at extreme slowdown the default transient detection mode produced metallic crackling and noise. Transient smoothing (`RUBBERBAND_OPTION_TRANSIENTS_SMOOTH`) and a longer analysis window (`RUBBERBAND_OPTION_WINDOW_LONG`) must be enabled.
4. **Time slider jumping when DSP parameters change and when seeking +/- 5s**: redundant recalculation of the position from `speed` caused sudden timeline shifts when semitones changed. While seeking, the pipeline's preroll buffer briefly returned 0, sending the indicator back to the start of the track.
5. **Reverb DSP (Slowed + Reverb)**: there was no reverb effect. GStreamer provides a native, optimised `freeverb` element with `room-size`, `damping`, `width` and `level` controls.
6. **Animated Video Background**: the ability to run a looped video (MP4/WebM) in the background layer while keeping the blur and overlay.
7. **Key & BPM**: a dynamic calculator of the transposed key and resulting tempo that accounts for pitch shift and time stretching.
8. **Listening statistics and Auralune Recap (Unwrapped)**: counting the real playback time per track (`total_play_time_ms`) and a listening history (`listening_history`) that enables weekly, monthly and yearly summaries, 100% locally.
9. **Onboarding and Disclaimer**: a short (2-3 step) first-run wizard with a personal note from the author and a disclaimer of liability (as-is / no warranty).

## Architectural decisions
1. **Audio Pipeline**:
   - `uridecodebin` receives only normalised, percent-encoded URIs from `url::Url::from_file_path`.
   - Audio processing chain: `uridecodebin -> audioconvert -> audioresample -> capsfilter -> AuraluneDsp -> freeverb -> equalizer -> queue_sink -> spectrum -> audioconvert_out -> volume -> sink`.
   - *Update 2026-12-25*: `AuraluneDsp` in this chain replaced GStreamer's `pitch` element, chosen in ADR 0001 and ADR 0004. The commit that added this record also made that change (`79b1fb40`, v0.2.1), but the record did not say so. Rationale unknown: neither the commit nor its changelog entry states one. The chain above is the v0.2.1 one; `crates/audio-engine/src/pipeline/graph.rs` has the current order.
   - Placing the `spectrum` analyser just before the audio output removes 500 ms of delay and guarantees perfect synchronisation of the visualisation at slowed tempo.
2. **Drag & Drop Queueing**:
   - `add_uris_to_queue` expands directories asynchronously with `walkdir`, filters audio extensions and updates the queue immediately without blocking the UI. Folders that hold more than 200 000 entries or 10 000 audio files per call are refused, never cut short.
3. **Time Measurement and Recap**:
   - The `tracks` table gains a `total_play_time_ms` column.
   - A `listening_history` table was added, with an index on the listening timestamp.
   - A new `AuraluneRecapModal` component presents a weekly, monthly and yearly summary at the user's request.
4. **Onboarding**:
   - `OnboardingModal` is shown only on the first launch of the program and contains the project's origin story, the legal disclaimer and an opt-in for Recap statistics.

## Consequences
- Better playback stability for files with any Unicode characters.
- Smooth listening to slowed/reverb tracks without artifacts or crackling.
- Keyboard shortcuts and the slider work correctly without resetting the position.
- Legal transparency and local, private playback statistics.
