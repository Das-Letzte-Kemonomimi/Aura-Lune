# System Architecture — Kitsune Player (Auralune)

## 1. Vision and guiding principles

Kitsune Player (repository codename: Auralune) is a native, Linux-optimised music player that combines the ergonomics of mobile Poweramp with the flexibility of foobar2000 and an anime aesthetic (personalisation, backgrounds, blur, glass panels without loss of readability).

### The iron rule of the architecture
**The real-time audio path is completely separated from the WebView (Tauri), the SQLite database, HTTP network requests and blocking I/O.**

```
+-------------------------------------------------------------+
|                      Frontend (Vite / React)                |
|           Zustand Store  |  TanStack Query  |  Theme Engine |
+------------------------------+------------------------------+
                               | IPC (Tauri Commands / Events / Channels)
                               | *Control messages and state snapshots only*
                               v
+-------------------------------------------------------------+
|               Desktop Integration & Service Layer           |
|         Tauri Handlers  |  MPRIS (D-Bus)  |  App State      |
+---------------+------------------------------+--------------+
                |                              |
                v                              v
+-------------------------------+  +--------------------------+
|  Library, Metadata & Storage  |  |       Audio Engine       |
|  - SQLite (sqlx)              |  |  - GStreamer Pipeline    |
|  - Scanner & Watcher          |  |  - PipeWire Output       |
|  - MusicBrainz & CAA Cache    |  |  - DSP Processor Bridge  |
+-------------------------------+  +--------------------------+
```

Audio samples (PCM) are **never** sent over the Tauri bridge to the frontend. The frontend receives only lightweight state snapshots (current time, playback state, volume levels, tags).

---

## 2. Module layout (Rust workspace)

According to the project specification, the target module structure includes:

- `domain` (`crates/domain`): Framework-independent domain types, entities (Track, Album, Artist, QueueItem, DspPreset, Theme), validation rules and pure helper functions.
- `dsp-api` (`crates/dsp-api`): The unified DSP processing contract (`AudioProcessor`), parameter semantics (`DspParams`: pitch in semitones, tempo_ratio, rate_ratio), audio format types and engine capabilities (`DspCapabilities`).
- `dsp-soundtouch` (`crates/dsp-soundtouch`): Adapter for the SoundTouch engine (native or through GStreamer's `pitch` element).
- `dsp-rubberband` (`crates/dsp-rubberband`): Adapter for the Rubber Band engine (through the `librubberband` C ABI / live stretcher).
- `audio-engine` (`crates/audio-engine`): GStreamer pipeline management, the bus message loop (Error, Warning, EOS, StateChanged), positioning/seek, dynamic DSP control, PipeWire output.
- `library` (`crates/library`): Library scanner, tag extraction, cover art handling.
- `metadata` (`crates/metadata`): MusicBrainz and Cover Art Archive client with caching and throttling.
- `storage` (`crates/storage`): SQLite layer, database migrations, repositories.
- `desktop` (`src-tauri`): Tauri 2 integration layer, IPC commands, D-Bus MPRIS support.
- `ui` (`src`): React + TypeScript + CSS tokens user interface.

---

## 3. Audio pipeline

The playback pipeline is a single GStreamer graph, built in `crates/audio-engine/src/pipeline/graph.rs`. The order below is the real link order:

```
uridecodebin            (auto demux & decode: FLAC, MP3, OGG/Opus, WAV, AAC…; one bin per track)
  -> audioconvert -> capsfilter (F32LE, interleaved)
  -> rgvolume           (ReplayGain, one per track: track/album gain, pre-amp, fallback gain)
  -> identity           (end of the per-track bin; the crossfade envelope probe sits here)
  -> concat             (gapless: forwards the playing track, then the one decoded ahead of it)
     or audiomixer      (crossfade on: adds the two tracks while they overlap)
  -> queue_in
  -> audioconvert -> audioresample
  -> capsfilter         (F32LE, interleaved)
  -> auralune_dsp       (pitch/tempo: Rubber Band / SoundTouch, lock-free bypass)
  -> queue_sink         (output queue: slack for DSP bursts, default 600 ms)
  -> freeverb           (reverb, linked on demand)
  -> equalizer-10bands  (graphic EQ)
  -> peq_preamp         (volume element: parametric EQ / AutoEQ preamp)
  -> equalizer-nbands   (parametric EQ)
  -> audiodynamic       (compressor)
  -> compressor_makeup  (volume element: makeup gain)
  -> saturator          (identity element + F32 pad probe)
  -> stereo_widener     (identity element + F32 pad probe, Mid/Side)
  -> bs2b               (crossfeed)
  -> rglimiter          (soft clip protector, enabled with "prevent clipping"; a pad probe on its output feeds the analyser of the visualisers)
  -> audioconvert -> audioresample
  -> volume             (user volume: linear gain 0..1, smooth ramps in pipeline/fades.rs)
  -> sink               (pulsesink via pipewire-pulse, then pipewiresink, then autoaudiosink)
```

The user volume is the last stage before the sink, so it never changes what the EQ, dynamics, ReplayGain or the spectrum see. The UI maps the slider position to this linear gain through a perceptual curve (`src/utils/volumeCurve.ts`); IPC, MPRIS and the saved `playback_volume` setting always carry linear gain.

### Gapless transitions

With crossfade off, the playback ticker plugs a second decoder bin into `concat` when a local track has under 10 s left (`pipeline/gapless.rs`). Its data waits at `concat` until the current stream ends, so everything from `queue_in` to the sink keeps running and never goes to `Null`.

- The queue, position and duration move over when the sink reports the new stream (`StreamStart` bus message), not when decoding of the old one ends.
- Until then the choice can change: a queue edit, shuffle, repeat mode or "stop after current" unplugs the prepared bin. Once the current decoder has finished, a seek restarts the pipeline at the target, because `concat` cannot go back.
- `concat` swallows the end-of-stream between tracks, so `auralune_dsp` keeps its processors running and moves the new segment to where its output really ended (input and output time differ when tempo is not 1).
- Remote streams, web radio and stems end the old way: the next source is loaded after end of stream. The playback ticker only notices the end; a blocking task of the host loads the next source, so a slow disk or network does not hold up the ticker.

### Crossfade

With crossfade set above 0, a local track is joined through `audiomixer` (`pipeline/crossfade.rs`). The next decoder bin is prerolled behind a blocking pad probe, then given a pad offset so that it starts one crossfade before the current track ends. An equal-power envelope probe on each bin (`pipeline/envelope.rs`) fades one out (cosine) and the other in (sine).

- ReplayGain lives inside each bin, so two overlapping tracks keep their own gain.
- The queue, position and duration move over when the mixer reaches the start of the overlap; the old bin is unplugged after it.
- Mixing happens about 1.3 s ahead of what is heard, so a manual Next/Previous does not schedule into the running mix: it rebuilds the deck with both tracks, the old one moved to the heard position.
- A seek during an overlap restarts on the new track alone.
- Tracks with different sample rates or channel counts are not mixed, because that would resample one of them: they fade out, then in. So do streams, radio and stems.

### Timing: what is heard vs. what is processed

The sink plays each buffer at its running time, but upstream elements process audio as soon as there is room downstream. Anything before `queue_sink` therefore works on audio that is heard queue + sink buffer later (measured 0.7-0.8 s with the 600 ms default), anything after it only the sink ring buffer later (`buffer-time`: ~0.1-0.2 s at the 200 ms default, ~0.3 s once the saved "audio buffer" setting couples it to 600 ms, ~1.7 s at 2000 ms).

- Pitch, tempo and rate (`auralune_dsp`) stay before the queue: Rubber Band produces bursty output and the queue slack is what keeps it from stuttering (raised from 80 ms in v1.0.4). Their changes are heard queue + sink buffer later.
- The steady effects (EQ, PEQ, dynamics, widener, crossfeed, ReplayGain, limiter, reverb) run after the queue, in the sink-paced thread.
- The analyser (`analyser/`) taps the audio after the last effect. Its pad probe only copies samples and their stream time into a preallocated lock-free ring (`rtrb`); nothing is copied while no visualiser is shown. The `auralune-analyser` thread keeps the last seconds and, 60 times a second (15 while the window is in the background), measures the audio around the sink position: 64 bands per channel (an 8192-point FFT below 500 Hz, a 2048-point one above, at 44.1/48 kHz), sample peak, RMS, momentary and short-term loudness (EBU R128) and a triggered 25 ms oscilloscope trace. The probe leads the listener by the sink buffer, so the audio on both sides of that position is already there. Seeks and track changes start a new run of stream time, so one frame never mixes audio from before and after. The frames go to the window over a Tauri `Channel` (`start_visualizer`), not over the bus or the status events.

### Isolation and safety
1. **No allocation in critical callbacks**: DSP parameters are passed asynchronously through thread-safe structures with atomics, or through GStreamer element properties.
2. **Latency compensation**: Rubber Band in real-time mode adds a fixed latency (start delay). The pipeline must report and correct time segments so seeking and the position shown in the UI stay accurate.
3. **Smooth parameter changes**: pitch and tempo change without restarting the pipeline, with values smoothed at audio block boundaries to avoid clicks and pops.

---

## 4. Licences and legal compliance

- **SoundTouch**: LGPL-2.1-or-later. Allows dynamic linking in commercial and open source projects.
- **Rubber Band**: GPL-2.0-or-later. Linking with Rubber Band requires releasing the code under a GPL-compatible licence (recommended licence for the whole project: **GPL-3.0-or-later**).
- **GStreamer**: LGPL-2.1-or-later, with exceptions for some plugins (bad/ugly).

---

## 5. Pro Audio mode and Bluetooth codecs (PipeWire)

### Pro Audio mode
- Direct access to ALSA sound cards without software resampling (bit-perfect).
- Selection of the sound card's `pro-audio` profile in PipeWire for audio interfaces and USB DACs.
- Format negotiation without sample rate degradation (e.g. 96 kHz / 192 kHz / 24-bit).

### Bluetooth codec selection
- Integration with PipeWire / WirePlumber (`bluez5`) that detects connected Bluetooth headphones and speakers and switches the A2DP profile:
  - **Sony LDAC** (`a2dp-sink-ldac` — high quality up to 990 kbps, 96 kHz),
  - **Qualcomm aptX HD** (`a2dp-sink-aptx_hd`),
  - **Qualcomm aptX** (`a2dp-sink-aptx`),
  - **MPEG-4 AAC** (`a2dp-sink-aac`),
  - **SBC-XQ** (`a2dp-sink-sbc_xq` — improved SBC),
  - **SBC** (`a2dp-sink` — standard).

---

## 6. Opus support and the non-destructive transcoder

- **Opus playback**: Native support for `.opus` files (OGG container) through the GStreamer pipeline, with full pitch-shift and time-stretch support.
- **Transcoding**: A dedicated export pipeline that converts a file to Opus, FLAC or WAV. The operation always creates a new target file and never modifies the source file. A file that already has the chosen name is replaced only if the user agrees, and never if it is the source or belongs to the library. If a file takes the name during the export, the export is saved as `name (2)`, `name (3)`, and so on.

---

## 7. The iron rule of user file inviolability (Read-Only Policy)

- **No screen of the app deletes one of the user's audio files from the disk.** Of the library actions, only a rename for which the user allowed overwriting can replace one.
- Every removal from the queue, a playlist or the library in the UI changes only the application state / the SQLite entry and leaves the files on disk untouched.
- Renaming songs replaces a file that is in the way only when the user allows it, and never one that belongs to the library. A file that the library knows only through another link is not recognised as its own.

