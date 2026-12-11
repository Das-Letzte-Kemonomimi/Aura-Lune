# ADR 0010: 10-band graphic equalizer and spectrum visualizer

- **Status**: Accepted (presets, categories and the response curve updated 2026-12-09)
- **Date**: 2026-10-17
- **Authors**: Kitsune Player / Auralune team
- **Context**: Post-MVP extensions inspired by Poweramp and foobar2000: a professional 10-band graphic equalizer (IIR) with ready-made sound presets, and a real-time neon frequency-band analyzer (FFT spectrum visualizer) in the anime aesthetic, without breaking the iron rule of keeping the audio path isolated.

---

## 1. Choice of GStreamer pipeline elements

1. **`equalizer-10bands` element (`GstIirEqualizer10Bands`)**:
   - Ten IIR bands with fixed centre frequencies:
     - Band 0: 29 Hz (Sub-bass), a **low shelf**
     - Band 1: 59 Hz (Bass)
     - Band 2: 119 Hz (Upper Bass)
     - Band 3: 237 Hz (Low Mids)
     - Band 4: 474 Hz (Mids)
     - Band 5: 947 Hz (Upper Mids)
     - Band 6: 1889 Hz (Presence)
     - Band 7: 3770 Hz (Treble)
     - Band 8: 7523 Hz (High Treble)
     - Band 9: 15011 Hz (Air), a **high shelf**
   - The band edges are log-spaced from 20 Hz to 20 kHz (about one octave per band). A band's centre is the mean of its two edges, and its width is the distance between the edges in Hz, so the response depends slightly on the sample rate. Bands 1 to 8 are peaking filters.
   - Gain range: -24.0 dB to +12.0 dB per band (0.5 dB steps).
   - The `band0`..`band9` properties change smoothly on the fly, without restarting the pipeline.

2. **`spectrum` element (`GstSpectrum`)**:
   - FFT analysis of the audio signal every 50 ms (20 Hz) for 16 frequency bands.
   - Events are sent asynchronously by the GStreamer bus message loop (`gst::BusMessage`) and carry an array of magnitudes in dB.
   - **Iron rule kept**: raw PCM samples never reach the WebView. Tauri emits only a 16-element vector of normalised magnitudes `[f32]` in the range [0.0, 1.0].

---

## 2. Order in the audio pipeline

```
[ decodebin ] -> [ audioconvert ] -> [ audioresample ] -> [ queue ]
       -> [ DSP: pitch (SoundTouch / Rubber Band) ]
       -> [ equalizer-10bands ]
       -> [ spectrum ]
       -> [ audioconvert ]
       -> [ volume ]
       -> [ pipewiresink / autoaudiosink ]
```

---

## 3. Equalizer presets

Built-in sound profiles live in `domain::equalizer::EqualizerPreset`. Each has a stable kebab-case `id` (the frontend selects and localises by it, with the English `name` as fallback) and a `category` that groups it in the preset gallery. Gains are for the bands 31 Hz, 62 Hz, 125 Hz, 250 Hz, 500 Hz, 1 kHz, 2 kHz, 4 kHz, 8 kHz, 16 kHz.

| Category | Presets |
|---|---|
| `basic` | Flat, Bass Boost, Bass Reducer, Treble Boost, Loudness, V-Shape |
| `genre` | Anime OST / Clear Voice, Electronic / Dance, Rock, Pop, Classical / Acoustic, Jazz, Hip-Hop, Metal, Lo-Fi |
| `voice` | Vocal Boost, Podcast / Speech |
| `headphone` | Warm Tamer, Treble Smoother, Laptop / Small Speakers |

The original seven ids (`flat`, `anime-ost`, `bass-boost`, `electronic`, `rock`, `pop`, `acoustic`) never change, because saved selections refer to them. The exact gains are in `crates/domain/src/equalizer.rs`; `crates/domain/tests/dsp_models_test.rs` checks unique ids, a category on every preset, and that all gains stay inside the engine range.

---

## 4. Response curve (added 2026-12-09)

The DSP view draws the response the engine really applies, not an idealised one. `src/utils/graphicEqResponse.ts` ports the coefficient formulas of `gstiirequalizer.c` (peak, low shelf, high shelf), and the same curve code draws the preset thumbnails and the AutoEQ preview. The curve assumes a nominal 48 kHz sample rate.

To keep the model honest, `crates/audio-engine/tests/it/graphic_eq_response_test.rs` measures the real `equalizer-10bands` element (sine sweeps through a GStreamer pipeline) and `src/utils/graphicEqResponse.test.ts` checks the TypeScript model against the same golden table. If either side drifts, one test fails. See ADR 0014 for how AutoEQ profiles are matched to these filters.
