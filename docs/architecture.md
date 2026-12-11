# Architektura Systemu — Kitsune Player (Auralune)

## 1. Wizja i zasady nadrzędne

Kitsune Player (nazwa kodowa repozytorium: Auralune) to natywny, zoptymalizowany dla Linuksa odtwarzacz muzyki łączący ergonomię mobilnego Powerampa z elastycznością foobar2000 oraz estetyką anime (personalizacja, tła, rozmycie, szklane panele bez utraty czytelności).

### Żelazna zasada architektoniczna
**Ścieżka audio czasu rzeczywistego jest całkowicie odseparowana od WebView (Tauri), bazy danych SQLite, zapytań sieciowych HTTP oraz blokujących operacji wejścia/wyjścia.**

```
+-------------------------------------------------------------+
|                      Frontend (Vite / React)                |
|           Zustand Store  |  TanStack Query  |  Theme Engine |
+------------------------------+------------------------------+
                               | IPC (Tauri Commands / Events / Channels)
                               | *Tylko komunikaty kontrolne i snapshoty stanu*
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

Próbki audio (PCM) **nigdy** nie są przesyłane przez mostek Tauri do frontendu. Frontend odbiera wyłącznie lekkie migawki stanu (aktualny czas, stan odtwarzania, poziomy głośności, tagi).

---

## 2. Podział na moduły (Workspace Rust)

Zgodnie ze specyfikacją projektu, docelowa struktura modułowa obejmuje:

- `domain` (`crates/domain`): Niezależne od frameworków typy domenowe, encje (Track, Album, Artist, QueueItem, DspPreset, Theme), reguły walidacji i czyste funkcje pomocnicze.
- `dsp-api` (`crates/dsp-api`): Ujednolicony kontrakt przetwarzania DSP (`AudioProcessor`), semantyka parametrów (`DspParams`: pitch w półtonach, tempo_ratio, rate_ratio), typy formatów audio i możliwości silnika (`DspCapabilities`).
- `dsp-soundtouch` (`crates/dsp-soundtouch`): Adapter dla silnika SoundTouch (natywny lub przez element `pitch` GStreamera).
- `dsp-rubberband` (`crates/dsp-rubberband`): Adapter dla silnika Rubber Band (poprzez `librubberband` C ABI / live stretcher).
- `audio-engine` (`crates/audio-engine`): Zarządzanie pipeline'em GStreamera, pętla bus messages (Error, Warning, EOS, StateChanged), pozycjonowanie/seek, dynamiczne sterowanie DSP, wyjście PipeWire.
- `library` (`crates/library`): Skaner biblioteki, ekstrakcja tagów, obsługa grafik okładek.
- `metadata` (`crates/metadata`): Klient MusicBrainz i Cover Art Archive z cache'owaniem i throttlingiem.
- `storage` (`crates/storage`): Warstwa SQLite, migracje bazy danych, repozytoria.
- `desktop` (`src-tauri`): Warstwa integracji Tauri 2, komendy IPC, obsługa D-Bus MPRIS.
- `ui` (`src`): Interfejs użytkownika React + TypeScript + CSS tokens.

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
  -> rglimiter          (soft clip protector, enabled with "prevent clipping")
  -> spectrum           (analyser for the visualisers, 512 bands)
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
- Remote streams, web radio and stems end the old way: the next source is loaded after end of stream.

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
- The steady effects (EQ, PEQ, dynamics, widener, crossfeed, ReplayGain, limiter, reverb) and the analyser run after the queue, in the sink-paced thread.
- The analyser still leads the listener by the sink buffer, so `pipeline/bus.rs` does not emit its messages on arrival: `spectrum_sync::SpectrumSync` holds them by stream time and releases the newest one the sink position (`query_raw_sink_position`, same timeline) has reached, half a ticker period early. Seeks and track changes show up as a backward timestamp and drop the old frames.

### Isolation and safety
1. **No allocation in critical callbacks**: DSP parameters are passed asynchronously through thread-safe structures with atomics, or through GStreamer element properties.
2. **Latency compensation**: Rubber Band in real-time mode adds a fixed latency (start delay). The pipeline must report and correct time segments so seeking and the position shown in the UI stay accurate.
3. **Smooth parameter changes**: pitch and tempo change without restarting the pipeline, with values smoothed at audio block boundaries to avoid clicks and pops.

---

## 4. Licencje i zgodność prawna

- **SoundTouch**: LGPL-2.1-or-later. Pozwala na dynamiczne linkowanie w projektach komercyjnych i open source.
- **Rubber Band**: GPL-2.0-or-later. Linkowanie z Rubber Band wymaga udostępnienia kodu na licencji kompatybilnej z GPL (rekomendowana licencja całego projektu: **GPL-3.0-or-later**).
- **GStreamer**: LGPL-2.1-or-later z wyjątkami dla niektórych wtyczek (bad/ugly).

---

## 5. Tryb Pro Audio i kodeki Bluetooth (PipeWire)

### Tryb Pro Audio
- Bezpośredni dostęp do kart dźwiękowych ALSA bez programowego resamplingu (bit-perfect).
- Wybór profilu `pro-audio` karty dźwiękowej w PipeWire dla interfejsów audio i przetworników USB DAC.
- Negocjacja formatu bez degradacji próbkowania (np. 96 kHz / 192 kHz / 24-bit).

### Wybór kodeków Bluetooth
- Integracja z PipeWire / WirePlumber (`bluez5`) umożliwiająca wykrywanie podłączonych słuchawek i głośników Bluetooth oraz przełączanie profilu A2DP:
  - **Sony LDAC** (`a2dp-sink-ldac` — wysoka jakość do 990 kbps, 96 kHz),
  - **Qualcomm aptX HD** (`a2dp-sink-aptx_hd`),
  - **Qualcomm aptX** (`a2dp-sink-aptx`),
  - **MPEG-4 AAC** (`a2dp-sink-aac`),
  - **SBC-XQ** (`a2dp-sink-sbc_xq` — ulepszony SBC),
  - **SBC** (`a2dp-sink` — standardowy).

---

## 6. Obsługa formatu Opus i nieniszczący transkoder

- **Odtwarzanie Opus**: Natywne wsparcie dla plików `.opus` (kontener OGG) przez potok GStreamer z pełną obsługą pitch-shiftu i time-stretchingu.
- **Transkodowanie**: Dedykowany potok eksportu pozwalający przekonwertować plik do formatu Opus, FLAC lub WAV. Operacja zawsze tworzy nowy plik docelowy i nigdy nie modyfikuje pliku źródłowego.

---

## 7. Żelazna zasada nienaruszalności plików użytkownika (Read-Only Policy)

- **Aplikacja jest w 100% bezpieczna dla dysku**: W całym kodzie backendu i UI **nie istnieje możliwość usunięcia fizycznego pliku audio z dysku**.
- Wszelkie akcje usunięcia z kolejki, playlisty lub biblioteki modyfikują wyłącznie stan aplikacji / wpis w bazie SQLite, pozostawiając pliki na dysku nienaruszone.

