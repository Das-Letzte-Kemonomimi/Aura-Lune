# FEATURE_MATRIX.md — Register and matrix of current Auralune features (v3.3.5)

> **MANDATORY INSTRUCTIONS FOR EVERY AGENT AND DEVELOPER:**
> 1. **ALWAYS READ THIS FILE before proposing new features, planning the roadmap or refactoring**, so you never suggest or duplicate features that already exist in the code.
> 2. **After implementing any new feature, widget, IPC command or module, you MUST update the relevant section below**.
> 3. Mark the status strictly:
>    - `[x] Implemented and active in the UI/Backend`
>    - `[-] Implemented in the Backend (waiting to be extended/connected in the UI)`
>    - `[ ] Planned / Future proposal`

---

## 1. 🔊 Audio Engine, Output & Drivers (PipeWire & GStreamer)
- [x] **Hard Real-Time Architecture**: Complete isolation of the audio thread from the webview, SQLite, I/O and the network (communication through atomics and event channels).
- [x] **GStreamer Pipeline**: `uridecodebin -> rgvolume (one pair per track) -> concat -> queue_in -> audioconvert -> audioresample -> capsfilter(F32LE) -> auralune_dsp -> queue_sink -> freeverb -> equalizer-10bands -> peq_preamp -> equalizer-nbands -> audiodynamic -> compressor_makeup -> saturator -> stereo_widener -> bs2b -> rglimiter -> audioconvert -> audioresample -> volume (user) -> sink` (pulsesink, then pipewiresink, then autoaudiosink). Full map: `docs/architecture.md` §3.
- [x] **PipeWire output with autodetection**: Detects whether a PipeWire server is present, with a safe fallback to PulseAudio/ALSA.
- [x] **Pro Audio & Bluetooth Codec Switcher**: Switches the card profile to `Pro Audio` and selects a high-resolution Bluetooth codec (LDAC, aptX HD, AAC, SBC-XQ).
- [x] **Per-device sound profiles** (Settings → Output, opt-in per device): the graphic EQ with its preamp, the parametric EQ, the AutoEQ profile, crossfeed and ReplayGain are saved for that output and loaded whenever the sound moves there, whether it was picked in the app or switched by the system. Devices without a profile share one sound, so headphone settings never follow onto speakers. Changes made while a profiled device plays are saved into it; "Forget" removes a profile without changing what is playing (`domain::sound_profile`, `sound_profiles_test.rs`).
- [x] **Configurable audio buffer**: Change the buffer size `audio_buffer_duration_ms` (10 ms – 1000 ms) in Settings.
- [x] **Gapless Playback**: With crossfade set to 0, the next local track is decoded in the background before the current one ends (the `concat` element), so the transition does not stop the audio output. ReplayGain, position, statistics and MPRIS switch exactly at the track boundary; queue changes, repeat and "stop after current" are respected even after the next track has been prepared. Remote streams, radio and stems switch with a short gap (`gapless_test.rs`).
- [x] **Smart Silence Trimming**: Automatically detects and trims silence at the start and end of a track (`get_silence_trimming_config` / `set_silence_trimming_config`).
- [x] **Full playback session persistence (Session Persistence)**: Optionally restores the last track, the exact time position, the volume level (linear and dB), DSP parameters and the view mode after a restart, with a dedicated button in Settings.
- [x] **Audiophile Audio Path & Bit-Perfect Stream Inspector (`AudioPathInspectorModal`)**:
  - Opened from the player badge, the "Audio path" button next to the DSP engine switch, the command palette or the Big Screen HUD. A verdict comes first (bit-perfect, processed with a count, nothing playing, not known yet), then the signal chain from top to bottom: file, each active stage with its values, player output, and the real output device with its sample rate. A note says when the system resamples the sound for the device.
  - Honest indicator: the `domain::bit_perfect` rule covers every stage that changes samples (DSP engine, tempo/pitch/rate, reverb, both EQs, preamp, bass boost, compressor, saturator, stereo widener, crossfeed, ReplayGain, limiter, volume below 100%, stem mix, a crossfade while two tracks overlap, and any conversion for the output: another sample rate or channel count, or a sample format that cannot take the decoded values unchanged); the inspector and the player badge list the active stages. Each stage can be turned off on its own or opened where it is set, stages that cannot be turned off say why, and the reset turns them all off except volume and the output conversions. Integer outputs of 20 bits or fewer are dithered only while something changes the samples, so a 16-bit file reaches a 16-bit output unchanged.
- [x] **Audio file report (`AudioReportView`)** (Now Playing → Analysis → Audio):
  - One pass over the whole file at its own sample rate: spectrogram (all channels, left, right), peak and true peak with their times, RMS, DR, DC offset, clipping, EBU R128 loudness and range, stereo correlation and balance, tone bands, silence and the frequency where the spectrum ends.
  - Suggested ReplayGain next to the gain in the file's tag, with the headroom left. Every value has a short explanation. Live radio has no report.
- [x] **Audio Environment Health Check (`AudioHealthCheckModal`)**:
  - Verdict first, then each problem with its effect and the fix, then what passed; technical details are collapsed. The checks are real: a short generated tone runs through both Rubber Band engines and SoundTouch (`audio_engine::test_dsp_engine`, nothing is played), SQLite runs `PRAGMA quick_check`, and the GStreamer registry is asked for the output, the decoders of the library's formats, reverb, crossfeed and online streaming. Missing plugins name the package set to install, or advise a reinstall for builds that bundle GStreamer. PulseAudio without PipeWire and unused Waybar/FIFO control are not problems. 1-click copy of the report.

---

## 2. 🎛️ Interchangeable DSP Engines & Real-Time Modulation
- [x] **Interchangeable DSP backends (Hot-Swappable)**:
  - **Direct Bypass**: Lossless bit-perfect stream (zero CPU overhead).
  - **SoundTouch**: An extremely fast WSOLA engine with minimal resource usage.
  - **Rubber Band R2** (`RubberBand`): A fast phase vocoder with transient analysis.
  - **Rubber Band R3** (`RubberBandR3`): The finer engine of the same library: cleaner vocals and bass for 2-3 times the CPU.
- [x] **Independent parameter control**:
  - **Tempo**: 0.15x to 4.00x while preserving pitch.
  - **Pitch**: Transposition in semitones (-12.0 st to +12.0 st) with cent precision.
  - **Rate**: Changes tempo and pitch together, like analogue tape.
- [x] **DSP presets and saved profile**:
  - Global presets (e.g. *Nightcore 1.25x*, *Slowed + Reverb 0.82x*), presets per album or per track.
  - Choice of the default startup engine and a 1-click reset option.
- [x] **Tap Tempo tool (BPM Detector & DSP Sync)**:
  - Interactive `[ TAP BPM ]` button with a pulsing rhythm LED, automatic interval filtering, live BPM detection and a button that instantly syncs the DSP Tempo slider to the detected tempo.
- [x] **Configurable DSP block size**: Adjust `dsp_block_size` (256 – 8192 samples).

---

## 3. 🎧 DJ Crossfade, Camelot Wheel & Harmonic Mixing
- [x] **Equal-Power Crossfade (0.0s – 8.0s; 0 = gapless)**:
  - Local tracks really overlap: both are decoded at once and added on a GStreamer `audiomixer`, the old one fading out on a cosine curve while the new one fades in on a sine curve. The overlap never takes more than half of the new track.
  - Next, Previous and DJ Mix Now crossfade at once. The queue, position, MPRIS and statistics move to the new track as the overlap starts, and seeking during it continues in the new track.
  - Each track keeps its own ReplayGain while they overlap, because the gain is applied in the track's decoder branch before the mix.
  - Remote streams, web radio, stems and pairs of tracks with different sample rates or channel counts are not mixed (nothing is resampled behind your back): they fade out, then in. Repeating one track loops it back to back (`crossfade_test.rs`).
- [x] **Harmonic Queue Assistant (`HarmonicSuggesterModal`)**:
  - Detects and displays the key in **Camelot Wheel** notation (1A–12B, Major/Minor).
  - Automatic background estimation and detection of **BPM** for untagged tracks.
  - Smart filtering and ranking of harmonic compatibility (±1 Camelot step, relative key change).
  - Filter for a compatible BPM tempo (e.g. ±6%).
  - The base track can be chosen from the library list without playing it.
- [x] **DJ Beat-Matched Crossfade**:
  - Bar buttons: `1 Bar (4 b)`, `2 Bars (8 b)`, `4 Bars (16 b)`, with the time in seconds calculated dynamically from the current BPM.
  - **DJ Mix Now**: Automatically matches the DSP tempo to the target track (within ±25%), inserts the track at the front of the queue (`add_next_to_queue`) and crossfades smoothly.
- [x] **Smart Auto-DJ / Infinity Queue**:
  - Continuous smart playback without dead air: when $\le 1$ track remains in the queue, Auto-DJ searches the local library and automatically picks the best match by harmony (Camelot Wheel) and BPM tempo.
  - Dedicated toggle with an infinity icon in the queue drawer, the dock and the player panel.

---

## 4. 🎚️ Sound Correction, Acoustics & Dynamics Studio
- [x] **10-Band Graphic Equalizer (Graphic EQ)**:
  - 10 sliders from 31 Hz to 16 kHz (-24 dB to +12 dB) with autostart, dynamic bypass and instant activation on the fly without locking the sliders.
  - Factory presets: *Flat*, *Anime OST / Clear Voice*, *Bass Boost*, *Electronic / Dance*, *Rock*, *Pop*, *Classical / Acoustic*.
  - Preamp (DSP Studio, -15..+15 dB): always applied, even with the EQ off. On the single `peq_preamp` element the engine applies `user preamp + (graphic EQ on ? EQ preamp) + (PEQ on ? PEQ preamp)`, clamped to -30..+15 dB (`domain::equalizer::combined_preamp_db`). The EQ preamp is written by AutoEQ profiles and by the "Auto" toggle, which sets it to `-max(0, largest band boost)` while the graphic EQ is on.
- [x] **Multiband Parametric Equalizer (PEQ Studio - `ParametricEqModal`)**:
  - Up to 32 fully parametric bands (Peak, Low Shelf and High Shelf filters with a $Q$ factor).
  - Safe Headroom / Safe Preamp Protection against digital clipping.
  - Interactive SVG frequency response graph with draggable nodes (35 ms throttle).
  - **EqualizerAPO / AutoEQ profile parser and exporter** in `.txt` format.
- [x] **AutoEQ Headphone Profile Database (`AutoEqModal`)**:
  - Built-in offline catalog of about 6,000 correction profiles, one per headphone model, plus an online catalog loaded on request (ADR 0014). Covers Moondrop, Sennheiser, Sony, Beyerdynamic, Hifiman, Apple, Truthear and others; applied in 1 click with automatic Preamp compensation.
- [x] **Dynamics Studio (`DynamicsStudioModal`)**:
  - **Audio compressor**: Threshold, Ratio (1:1 to 20:1), Soft Knee and Makeup Gain, with a visual transfer curve.
  - **Tube/tape saturator**: *Tube Warmth*, *Tape Saturation* and *Overdrive* modes with Drive, Warmth and Dry/Wet mix controls.
  - **Clip protector (`rglimiter`)**: a soft limiter after ReplayGain that gently compresses samples above about -6 dBFS so they never pass 0 dBFS. It has no adjustable ceiling and does not detect true (inter-sample) peaks. It is active only while ReplayGain is on and "prevent clipping" is enabled.
- [x] **Native Stereo Widener (Stereo Base)**:
  - Allocation-free 32-bit `F32LE` buffer probe based on a Mid-Side ($M/S$) matrix, with automatic energy compensation and mono protection (no audio dropouts).
- [x] **Spatial Reverb Effect (GStreamer Freeverb)**:
  - Room Size, Damping, Stereo Width and Wet Level controls.
- [x] **Crossfeed (Bauer Binaural / BS2B)**:
  - Dedicated card in the main DSP Studio window (`activeTab === 'dsp'`) with a Bypass/On switch.
  - Presets: *Default (30°, 3m — 700 Hz / 4.5 dB)*, *Chu Moy (700 Hz / 6.0 dB)*, *Jan Meier Corda (650 Hz / 9.0 dB)*, plus Custom sliders.
  - Backend support (`get_crossfeed_config` / `set_crossfeed_config`) that reduces listening fatigue on headphones.
- [x] **ReplayGain 2.0 compliance**:
  - Modes: Track Gain, Album Gain, Off (native passthrough without overhead).
  - Two independent preamps, as in foobar2000: "files with RG tags" (-12..+12 dB, added to the tag gain) and "files without RG tags" (-15..+15 dB, the total gain of an untagged file). `rgvolume` adds `pre-amp` to untagged tracks too and caps their positive total at `headroom`, so `ReplayGainConfig::rgvolume_params` maps them as `pre-amp = tagged`, `fallback-gain = untagged - tagged`, `headroom = max(0, untagged)`. An untagged file therefore gets exactly the untagged preamp, boosts included; `rglimiter` still guards the peaks when "prevent clipping" is on. Verified in `crates/audio-engine/tests/it/replaygain_semantics_test.rs`.
  - Built-in ReplayGain scanner (`scan_track_replaygain`, `scan_library_replaygain`).

---

## 5. 🎤 Lyrics, Karaoke & Languages (Lyrics Engine)
- [x] **Synchronised LRC lyrics (`LyricsView`)**:
  - Smooth scrolling to the active line (autoscroll).
  - Source order: an `.lrc` file next to the track, then lyrics stored in the file's tags (ID3v2 `USLT`, Vorbis `LYRICS`/`UNSYNCEDLYRICS`, MP4 `©lyr`; `lofty`), and finally the **LRCLIB** database. LRCLIB is searched for a word-timed upload of the same lyrics when the exact match has no word times.
  - `.lrc` files in UTF-8, UTF-16, Shift-JIS and GB18030 are read, with `[offset:]`, line ends (empty timed lines) and translations (a second line with the same time).
  - Manual time offset correction (offset in ms).
  - Built-in timestamp synchroniser (assigns times to lines and saves with `save_lyrics_lrc`).
  - Auto-Sync estimates line times for untimed lyrics from the length of the lines, and from the separated vocals when the track has stems (`get_singing_times`).
- [x] **Karaoke in Big Screen mode (`BigScreenKaraoke`)**:
  - The line being sung fills in as it is sung. Word times (`<mm:ss.xx>` markers, LRCLIB) are followed exactly; inside a word or a line without them the fill is estimated from the number of syllables or morae. Plain lyrics are shown without following the track.
  - One button turns karaoke on and mutes the vocals, using separated stems or an existing Stem project; turning it off restores the previous sound. Without stems the app says so directly and offers to create a project.
  - Saving an `.lrc` file keeps the word times.
- [x] **Flowing Lyrics (`LyricLine.tsx`, `useSungFill.ts`)**:
  - One line renderer for the player, Big Screen karaoke and the desktop widget; the line fills smoothly as it is sung and keeps its size, so nothing re-wraps.
  - Pauses of 5 seconds or more, the intro too, show three dots that fill.
  - Scrolling by hand pauses following for 4 seconds. With reduced motion there is no fill, scaling or smooth scrolling.
- [x] **Japanese Readings (`crates/lyrics-text`, `lyricReadings.ts`, `utils/romaji.ts`)**:
  - Kanji are read with the IPADIC dictionary, downloaded on request (about 10 MB) and used offline; without it, romaji works for lines written in kana.
  - Romaji is spaced by word, with the particles は, へ and を as *wa*, *e* and *o*.
  - 4 display modes: *Original*, *Furigana* (kana above the kanji), *Dual* (original and romaji), *Romaji*. The button shows only for Japanese lyrics.
- [x] **Floating Desktop Lyrics (`DesktopLyricsOverlay`)**:
  - Transparent, frameless widget floating directly on the Linux desktop (Always on Top) with dynamic highlighting of the active line.
- [x] **Full Multilingual Support (i18n)**:
  - Polish (`pl`), English (`en`), German (`de`), Finnish (`fi`), Latin (`la`), Spanish (`es`), Brazilian Portuguese (`pt-BR`), French (`fr`), Russian (`ru`), Japanese (`ja`), Simplified Chinese (`zh-CN`).

---

## 6. 📚 Music Library, Faceting & Database (SQLite)
- [x] **SQLite database (sqlx) in WAL mode**:
  - Fast reads and transactional writes for the tables `tracks`, `albums`, `artists`, `playlists`, `queue`, `bookmarks`, `presets`.
- [x] **Backup, reset and repair (Settings → Backup & Reset)**:
  - Backup files with parts to choose from (settings, sound, themes, playlists, favourites, plays); they work on another computer and never hold sign-ins.
  - Resets per part, a library rebuild that keeps favourites, ratings, plays and playlists, and a safety copy before every change.
  - Database check and repair, clearing caches, redoing song analysis.
- [x] **Updates (Settings → Updates)**:
  - Installs updates itself for the `install.sh` AppImage and both Windows versions, verified with SHA-256.
  - Goes back to the previous version, after a safety copy of the library.
- [x] **Fast incremental scanning**:
  - Detects changes by path, size and mtime; hashes are computed only on modification.
- [x] **Live folder watching (inotify)**:
  - New, changed, moved and deleted files reach the library while the app is running; a burst of changes is checked once (after 3 s of quiet, 60 s at the latest).
  - A moved file keeps its ratings, play count and playlist positions.
  - A disconnected drive deletes nothing: an empty mount point (also inside a music folder) keeps its tracks; the folder is checked again after it is reconnected.
  - Can be turned off in Settings → Library.
- [x] **Faceted Filter Pane (`FacetsFilterPane`) in foobar2000 style**:
  - Columns: Format → Artist → Composer → Album, with dynamically narrowing counters. The composer column appears when tracks have that tag.
- [x] **Advanced library views**:
  - Track table (sortable by title, artist, album, composer, date, duration, rating, BPM); optional composer column and `composer:name` search.
  - Album tile grid (with adjustable tile size and a quick filter for missing covers).
  - Artists view.
- [x] **Smart Playlists**:
  - Ready-made filters: Favourites, Recently played, Most played, Hi-Res files (24-bit / 96kHz+) and others.
  - Custom playlists with rules (all / any): play count, last played, rating, favourites, BPM, key (also "compatible with" on the Camelot wheel), genre, format, bit depth, date added.
  - Sorting (also random, stable for a day) and a track limit; an editor with a preview of the number of matching tracks.
  - Rules live in pure domain logic (`crates/domain/src/smart_playlist.rs`) and are stored in the `smart_playlists` table (migration v14).
- [x] **"Sounds like this" and song radio**:
  - "Start radio from this song" in the track menu (library, album, queue): the track and 24 similar ones.
  - A local CLAP model (Apache-2.0, about 75 MB), downloaded on request in the AI model manager and verified with SHA-256; it runs in Rust (`tract`), without Python and without sending anything anywhere.
  - Background library analysis (one lowest-priority thread) with progress and pause; embeddings in the `track_embeddings` table (migration v17).
  - Autoplay also takes the sound into account; without the model, the existing tag-based matching is used.
- [x] **Describe a playlist (`DescribePlaylistModal`)**:
  - A description in English, e.g. "rainy night, soft vocals" or "20 favourite jazz songs over 100 bpm"; the result can be played or saved as a playlist.
  - Recognised phrases (favourites, never played, recently added, genres from the library, tempo, quality, number of tracks) become smart playlist rules (`crates/domain/src/describe.rs`).
  - The rest of the description is compared with how the tracks sound by a local CLAP text model (separate download, about 122 MB); without it only the filters work.
- [x] **AI models in Settings → External tools**:
  - All AI models from "Music Analysis" can also be downloaded and removed in Settings; both places show the same state and progress (`AiModelList`, `useAiModels`).
  - Song radio and "Describe a playlist" lead straight to the required model's entry in Settings when it is missing.
- [x] **Playlist formats**:
  - Full playlist import and export in the M3U / M3U8 standard (`export_playlist_m3u8`, `import_playlist_m3u8`).
- [x] **Duplicate Finder (`DuplicateFinderModal`) & Quick Duplicate Filter in the Library**:
  - Finds songs that are in the library more than once and sorts them by how sure it is: identical copies, other versions (MP3 next to FLAC) and ones to check (another album or length).
  - Merges one or thousands of them at once (`merge_duplicate_tracks`): the kept file takes over plays, playlists, ratings and bookmarks, the files stay on disk, and their paths can be copied as a list.
  - A toggle in the library toolbar that instantly hides duplicate entries.
- [x] **Native Drag & Drop of files and folders from the desktop file manager**:
  - Drag single tracks and whole folders directly from the file manager window (Dolphin, Nautilus, Thunar), with immediate loading and playback.

---

## 7. 🏷️ Tags, CUE & File Operations (foobar2000 Tools)
- [x] **Advanced Tag Editor (`TagEditorModal`)**:
  - Tag editing in the style of foobar2000 Properties: Title, Artist, Album, Album Artist, Composer (several names separated by semicolons), Year, Genre, Track/Disc, Comment.
  - Fetches and completes metadata directly from the **MusicBrainz** database.
- [x] **Acoustic Fingerprinting and Autotagging (Chromaprint / AcoustID)**:
  - Generates a Chromaprint audio fingerprint (`fpcalc`) directly from the waveform.
  - Automatically identifies untagged tracks through the **AcoustID** API and links them to MusicBrainz recordings and releases.
  - Choice of release variants (Studio, Live, Compilation) with a match confidence percentage in the `TagEditorModal` window.
- [x] **Song credits and relationships (`SongCreditsModal`)**:
  - Writers, composers, producers, musicians and engineers from **MusicBrainz** relationships, as well as samples, remixes and other versions of the same composition.
  - Related tracks and people point to items in the user's own library, which can be played from the window. Requests are made only on demand, limited to 1/s; the response is stored in the database.
- [x] **Cover Art Search and Care (`CoverArtPickerModal`)**:
  - Searches the **Cover Art Archive** by MBID or name.
  - Choice of cover candidates, high-resolution preview, saving to the cache or the album folder.
- [x] **Bulk File Renamer (`FileRenamerModal`)**:
  - Renames files using foobar2000 patterns (e.g. `%track_no% - %artist% - %title%`, `%album%/%title%`).
  - Live preview of the changes before the files are physically moved.
- [x] **CUE Sheet Support (`CueSheetModal`)**:
  - Loads and parses external and embedded `.cue` files.
  - Virtually splits large single files (e.g. FLAC/APE/WAV) into independent tracks while preserving indexes.

---

## 8. ⏱️ Listening Tools & Player Modes
- [x] **Default Starter Track "Skrzydła Białe" (Das Letzte Kemonomimi) for a New/Empty Library**:
  - Automatically loads and shows an original test track (FLAC 24-bit/44.1 kHz, 56.8s) in the main player, turntable and mini-player when the user's library is empty, ready for immediate listening and DSP testing. The track does not pollute the SQLite database, and the app switches to the user's own tracks as soon as they add files.
- [x] **Multi-style, multi-colour Waveform engine (`WaveformCanvas`)**:
  - 4 rendering modes, remembered in `localStorage`: Mirror Spectrum (loudness above the line, its bass, mids and treble below), Smooth Wave (one filled outline), Cyber Bars (LED columns coloured by frequency) and Scrolling DJ Wave (8, 16 or 32 s that glide under a fixed needle, with a strip of the whole song above and, once the chords are analysed, beat and bar lines; or the full song). All colours follow the theme.
  - The waveform is the only seek bar of Now Playing and Full Screen: click, drag (Escape gives it up) or use the arrow, Page Up / Page Down, Home and End keys.
  - Real extraction of waveform peaks from the file with the GStreamer decoder, left and right measured separately, cached in SQLite (`track_waveforms`).
  - Interactive visualisation of the A-B loop (highlighted loop area, boundary flags [A] and [B]) and bookmark markers (cue points) directly on the waveform, in Now Playing and Full Screen.
- [x] **Mini-Waveform Sparkline in the playback queue (`QueueSparkline`)**:
  - Miniature waveform dynamics charts next to every track in the queue, with a visibility toggle in the column configurator.
- [x] **Precise A-B Loop Editor (`LoopEditorModal`)**:
  - Loops any part of a track with 1 millisecond accuracy, with nudge buttons and a waveform preview.
- [x] **Practice mode (`PracticeModeModal`)**:
  - Repeats the A-B loop and changes the tempo by a chosen step after every pass, from the starting tempo to the target (25–200%).
  - A count-in (1 or 2 bars, optionally before every repeat) and a metronome that follows the track's beat grid from chord analysis; without a detected BPM the tempo still rises, but without clicks.
  - Changing the tempo uses the DSP engine (switches from Bypass to Rubber Band R2), so playback is not bit-perfect during practice; the previous settings return afterwards. The metronome is a separate Web Audio stream and does not change the engine's samples.
- [x] **Multi-point Bookmarks (`TrackBookmarksModal`)**:
  - Saves multiple named time points (Cue Points) within one track, with a 1-click jump.
- [x] **Sleep Timer (`SleepTimerModal`)**:
  - Quick presets (15, 30, 45, 60 min), a slider up to 720 min, manual minute entry, and an optional gentle volume fade-out.
- [x] **Soundscape Generator (`SoundscapeModal`)**:
  - A background soundscape generator (rain, campfire, café, night cicadas, sea, analogue tape noise) mixed smoothly with the music.
- [x] **Radio Station Player (`RadioView` & `AddRadioStationModal`)**:
  - Predefined Anime Web Radio, J-Pop and Lo-Fi Chillout stations.
  - Add your own Shoutcast/Icecast internet streams with metadata and an icon.
- [x] **Cinema Mode / Fullscreen Kiosk (`BigScreenView` - F11)**:
  - The Now Playing hi-fi unit at full size: a large deck (cover, vinyl, tape or VU meter) with lyrics, karaoke or the queue beside it, over a lit display (title, seven-segment counter, waveform, lamps) and a metal faceplate.
  - After 3.5 s without input the controls fade while the display stays lit. In a narrow window an open panel replaces the deck.
- [x] **Analogue stereo VU-Meter (`VuMeterWidget`)**:
  - Dual-needle L/R meter fed by the RMS level of each channel with standard VU ballistics (300 ms rise and fall, 0 VU = -12 dBFS), precise IEC VU scale geometry (-20 to +3 dB), clip protection that keeps the scale inside the housing, a digital LCD dB badge, a Peak LED overload light and 3 backlight themes (Amber, Sakura, Cyan).
- [x] **Interactive Hi-Fi vinyl turntable (`VinylTurntable`)**:
  - A spinning vinyl record with the physics and inertia of a Direct-Drive motor, synchronised live with the DSP Tempo slider (0.25x – 3.00x), bypass status, playback speed and track tempo (BPM), with smooth spin-up and slow-down on pause, a moving mechanical tonearm (dynamic angle for 33⅓ vs 45 RPM), a live RPM indicator and a Lo-Fi FX popover fitted to the card.
- [x] **Vinyl & Tape Sound Simulator (Lo-Fi Vinyl & Tape Noise FX)**:
  - An analogue noise generator (`vinylSimulator.ts`) integrated with the turntable and tape deck: micro-groove noise, a rotational 33⅓ / 45 RPM sweep, dust crackle, stylus rumble and warm chrome tape noise (Tape Hiss), with intensity control (0-100%) and auto-sync with playback.
- [x] **Retro Reel-to-Reel / Cassette Deck (`TapeDeckWidget`)**:
  - The 4th visual mode in the Now Playing section: animated NAB reels whose tape radius changes as the track progresses ($\omega = v/r$), dynamic physics and speeds of 7½ vs 3¾ IPS, unique visual themes for tape types (FE-I ferro brown/aluminium, CR-II chrome/titanium, METAL gunmetal/champagne gold), a mechanical revolution counter and a built-in Lo-Fi FX panel.
- [x] **24 visualisation modes (`SpectrumVisualizer`)**:
  - Modes designed for a wide, low strip: bars, classic and fire analysers, retro, LED matrix, mirror, L/R stereo split, peak meter, loudness meter (momentary and short-term LUFS), wave, glowing line, two-channel oscilloscope with a trigger, ridgeline, scrolling spectrogram, synthwave, sparks and more. 64 bands per channel at 60 Hz; a mode menu (right-click or the corner button).
- [x] **Compact Mini-Player (`MiniPlayerWidget`)**:
  - A floating always-on-top window with the same display and faceplate: cover, title, artist, album, counter, a waveform to seek with, volume and transport. The waveform hides first when the window gets low.
- [x] **Auralune Recap / Listening Summary (`AuraluneRecapModal`)**:
  - Listening statistics reports: Week, Month, Whole Year (listening time, favourite tracks, genre indicators).
- [x] **Command Palette (`CommandPaletteModal` - Ctrl+K)**:
  - Instant keyboard access to all views, settings, playlists and controls.
- [x] **foobar2000 / Poweramp keys**:
  - `Stop After Current Track` (stops when the current track ends).
  - Shuffle, Loop All / Loop Track, precise queue searching.

---

## 9. 📦 Transcoding, Downloads & Export
- [x] **Multi-purpose Audio Transcoder (`Transcoder`)**:
  - Export to **Ogg Opus** (with a choice of bitrate, 64–320 kbps), **FLAC** (Lossless), **WAV PCM**.
  - Option to burn in the active DSP effects (e.g. rendering a finished *Nightcore* or *Slowed + Reverb* version).
  - Option to trim to a chosen time range (A-B points / crop, with support for commas and milliseconds).
  - Asks before replacing an existing file or keeps both under a free name; songs of the library are never replaced.
- [x] **Asynchronous Background Export with a Floating HUD**:
  - Polls transcoding progress every 150 ms and emits `transcode_progress`.
  - A floating HUD indicator (`Floating Background Export Badge`) in the bottom right corner of the app with a progress bar, percentages, a stopwatch and a details button – the UI never freezes.
- [x] **Downloads Tab and Separate Window (`DownloadsView`, `DownloadsWindow`)**:
  - A live `yt-dlp` queue with playlist preview, track selection, codec selection (`Original`, `FLAC`, `Opus`, `M4A`, `MP3`, `OGG`, `WAV`), cancelling (cleans up `.part` files) and a pop-out window (`?view=downloads`).
  - Direct downloads of tracks, albums and playlists from YouTube Music, with downloaded files marked with a `yt-dlp` tag and a "Downloaded" filter in the library.
- [x] **External tools (`Settings → External tools`)**:
  - `yt-dlp` and `deno` are installed with one click from GitHub (SHA-256 verified) and updated automatically every day; they are not included in the AppImage or `.deb`.
  - If a tool is missing in YouTube Music, URL import or browser sign-in, a "Set up" button leads straight to this tab.
- [x] **Download Hub (`DownloadHubModal`)**:
  - A download job queue for legal audio files from public `https` addresses, with checksums, progress and cancelling.

---

## 10. 🖥️ Linux Desktop, D-Bus & Integrations
- [x] **MPRIS v2 (D-Bus)**:
  - Full integration with KDE Plasma, GNOME, Waybar, Polybar, and the media keys of laptops and headphones.
  - Supports metadata (title, artist, cover, time), Play, Pause, Next, Prev, Seek, Volume, Shuffle, LoopStatus.
- [x] **Linux Ricing IPC Waybar Status (`$XDG_RUNTIME_DIR/auralune/auralune.json`)**:
  - Atomic export of the player state in the format of Waybar custom modules (`text`, `alt`, `tooltip`, `class`, `percentage`, `volume`, `art_url`, `position_ms`, `duration_ms`). Lets the player integrate immediately with Waybar, Polybar, Hyprland and desktop scripts without polling D-Bus.
- [x] **FIFO & Unix Socket control channels (`$XDG_RUNTIME_DIR/auralune/ctl`, `$XDG_RUNTIME_DIR/auralune/auralune.sock`)**:
  - Native, instant player control (commands: `play`, `pause`, `toggle`, `next`, `prev`, `stop`, `vol_up`, `vol_down`, `mute`, `seek`) from Hyprland `bind` shortcuts, Sway, i3, sxhkd or shell scripts.
- [x] **Discord Rich Presence (RPC)**:
  - Shows the currently playing track, cover, elapsed time and a custom Client ID.
- [x] **On-Screen Volume Notifications (`VolumeOsd`)**:
  - Smooth OSD animation when the volume changes.
  - Choice of display unit: traditional percentages (`0% – 100%`) vs studio decibels (`-∞ dB to 0.0 dB`).
  - Interactive 1-click unit toggle on the volume badges in the UI and the dock.
- [x] **System tray icon (System Tray)**:
  - Controls the player from the Linux taskbar.
- [x] **Social Scrobbling**:
  - **Last.fm**: Session authorisation, Now Playing reports and scrobbling after 50% of the track.
  - **ListenBrainz**: Compatible with the ListenBrainz protocol through a dedicated user token.
- [x] **Two-way sync with your own server (Navidrome / Jellyfin)**:
  - Plays of server tracks are recorded on the server (same threshold as the local history; turning off listening history also turns off sending).
  - From the track menu: favourites, star rating (Navidrome only, Jellyfin has no stars), add to a playlist, new playlist, remove from the open playlist.
  - Rename and delete playlists on the server (with confirmation).
  - Writes are sent exactly once (no retries); tests run only against a local mock server.
- [x] **Backup files (`.auralune-backup`)**:
  - One file with the parts the listener chooses: settings, sound, themes, playlists, favourites and plays, with wallpapers and covers. Passwords and sign-ins are never included.
  - Works on another computer: songs are matched by path, audio checksum, or tags and length; songs that are not in the library yet wait for a scan.
  - Themes can be shared as single files (`.auralune-theme`).
- [x] **Flatpak** (`packaging/flatpak/`, built locally; not on Flathub yet):
  - GNOME 51 runtime, offline build with Cargo and npm sources generated from the lock files.
  - Access to `~/Music`, `~/Downloads` and removable drives; MPRIS, the tray icon and the control sockets work as in the other packages.
  - The in-app updater is disabled (Flatpak handles updates); importing cookies from a browser is not available.

---

## 11. 🌸 Anime Aesthetic, Acrylic & Theme Engine
- [x] **Acrylic Glassmorphism styling**:
  - Translucent cards, rounded corners, dynamic neon shadows, adjustable background blur intensity.
- [x] **Custom Anime Backgrounds**:
  - Load any image from disk with automatic text contrast protection (dimming, gradient overlay).
- [x] **Visuals rest in the background (`windowActivity`)**:
  - Animations stop in a window nobody can see (tray, minimized, another workspace); playback, scrobbling and timers go on.
  - While another window is in use they slow down, freeze or keep full speed (Settings → Appearance). Lyrics and progress always stay live.
- [x] **Anime Ambience FX (`AnimeAmbienceFX`)**:
  - 16 canvas particle effects in near and far layers: sakura, momiji, feathers, snow, rain, butterflies, bubbles, fireflies, embers, lanterns, bokeh, neon rain, matrix rain, meteors, aurora and fireworks.
  - Settings → Now Playing: detail (Light, Balanced, Rich) and *Move with the music* (off by default), which speeds an effect up with the loudness and brightens it on the beat.
- [x] **Interchangeable app icon styles**:
  - Icon switch: classic style (*Classic Icon*) vs neon style (*Lineout Neon*).
- [x] **Settings → Now Playing**:
  - Display, visualizer, waveform, particle effect, lyrics, desktop lyrics and Full Screen choices in one place; each is the same setting as the button on its own screen.
- [x] **Interface scaling (UI Scale) & wide monitor support (Ultra Wide Layout)**:
  - 4-step interface scale (100% Standard, 110% Comfortable, 120% Large, 130% Ultra Wide) with smooth enlargement of elements, fonts and widgets.
  - Dynamic working width of containers (from 1500px to 2350px / 98.5vw) that removes empty side space on Full HD, 2K, 4K and ultrawide screens.
  - Quick scale switch in the app header and keyboard shortcuts (`Ctrl + +`, `Ctrl + -`, `Ctrl + 0`).
- [x] **Versioned JSON Themes**:
  - Import, export and save your own colour palettes and accent styles.

---

## 12. 🏗️ Code Architecture and Backend Crates (Rust)
- `crates/audio-engine`: GStreamer pipeline, state management, playback, transcoder, PipeWire integration, crossfade, stereo widener.
- `crates/dsp-api`: Shared `AudioProcessor` interface, PCM frame formats, conversion of semitones, decibels and cents.
- `crates/dsp-rubberband`: Adapter for the Rubber Band library (phase vocoder, engines R2 and R3).
- `crates/dsp-soundtouch`: Adapter for the SoundTouch library (WSOLA time/pitch/rate).
- `crates/domain`: Pure domain rules, track and album types, PEQ parameters, validators with no framework dependencies.
- `crates/storage`: SQLite database with asynchronous SQLx migrations, data repositories, bookmarks, presets.
- `crates/library`: Multithreaded file scanner, ID3/FLAC/Vorbis metadata tag parser, directory watching.
- `crates/metadata`: MusicBrainz REST API integration, Cover Art Archive, LRCLIB lyrics scraping, Last.fm and ListenBrainz.
- `crates/downloads`: Asynchronous download queue for legal files with checksum verification.
- `crates/desktop-integration`: MPRIS v2 server on D-Bus, Discord RPC IPC socket, desktop integration.
- `src-tauri`: More than 100 typed Tauri v2 commands connecting the React frontend with the Rust backend.
- `src/` + `src-tauri/`: React 19 + TypeScript + Vite frontend with strict typing and optimised views.

---

## 13. 🎼 Music Analysis Studio
- [x] **Chord Detection & Beat Grid (Chord Progression & Beat Grid)**:
  - Automatically determines the bar and beat grid (Beat Grid), correlated with the BPM tempo and downbeats.
  - Chromagram detection with Goertzel filters and classification against 109 harmonic templates (major, minor, 7, maj7, min7, sus4, sus2, dim, aug, no chord).
  - Sequence smoothing over time with the Viterbi algorithm (HMM), favouring the diatonic key detected for the track.
  - Interactive chord bar (Chord Timeline) synchronised with playback in real time.
  - A badge with the currently sounding chord in fullscreen Big Screen Mode.
  - Dynamic transposition of the displayed chords when Pitch Shift is active (with an original / transposed toggle).
  - 1-click looping of a bar or section in the A-B loop, and seeking to a chosen chord.
  - Manual chord correction (rename, split, merge) saved permanently in SQLite.
  - Export of the chord progression to ChordPro (`.cho`), text with bar lines (`.txt`) and JSON.
- [x] **Polyphonic Note Transcription (Note Detection & Piano-Roll Canvas)**:
  - Note extraction from audio (onset, duration, MIDI note number, detuning in cents, velocity).
  - A scalable Piano-Roll view on a virtual HTML5 canvas, with highlighting of the currently sounding notes and a seconds scale.
  - Export of the transcription to a clean Standard MIDI File (SMF Type 0/1, `.mid`) that keeps the BPM tempo map, and to a JSON file.
- [x] **Stem Separation & Stem Mixer**:
  - Splits a track into 4 stems: vocals (*Vocals*), drums (*Drums*), bass (*Bass*) and the instrumental background (*Other*).
  - Built-in separation engine: a native algorithm combining STFT Harmonic-Percussive Source Separation (HPSS) with stereo panorama decomposition (Center/Side) in full 44.1 kHz stereo with mathematically perfect reconstruction ($\sum \text{stems} = \text{original}$). No AI model is involved (ADR 0031).
  - On-disk stem cache under `~/.cache/auralune/stems/`, indexed by file hash and analyser version (prevents repeated processing).
  - Sample-accurate stem mixer (Stem Mixer) based on the native GStreamer `audiomixer`, connected to the DSP processors (Rubber Band / SoundTouch, EQ, Limiter).
  - Solo and Mute modes, smooth volume sliders for every stem, 1-click Karaoke (vocals muted) and Minus-One (chosen instrument muted) modes.
- [x] **Moises-Style Stem Projects Studio (Cascaded Projects and Multichannel Mixer)**:
  - Independent multitrack project entities (`StemProject`) linked to the library only by content hash (no modification or duplication of audio files).
  - Hierarchical, cascaded stem taxonomy (Vocals: lead, backing; Drums: kick, snare, toms, hi-hat, cymbals; Bass: electric/synth; Guitars: acoustic, electric rhythm/lead; Keys: piano, pads; Orchestra: strings, winds).
  - Mathematical reconstruction guarantee $\sum \text{sub-stems} = \text{parent stem}$ and $\sum \text{leaves} = \text{original} \pm 10^{-6}$ (the residual component is preserved).
  - Studio channel mixer with 0–100% faders (default 75% = 0 dB unity gain, 0% = silence, 100% = +6 dB boost; logarithmic-quadratic sensitivity curve with double-click reset).
  - Mix presets (Karaoke, Acapella, Drums Only, Rhythm Section, Instrumental, Practice Guitar), saving and switching named mixes in SQLite.
  - Export of the mixed track to FLAC/WAV and of the complete project as a packed `.zip` archive.
- [x] **AI Model Manager (Model Manager)**:
  - Lists only what the app uses. A separation or Basic Pitch model downloaded by an earlier version is marked as unused and can be deleted.
  - Full control over AI model weights without unnecessary telemetry: downloads happen only at the user's explicit request.
  - Integrity verification of downloaded models with SHA-256 checksums.
  - Automatic detection of graphics processors (NVIDIA CUDA, AMD ROCm, Vulkan) and readiness to run in CPU mode.
  - Manual, completely offline model import into the `$XDG_DATA_HOME/auralune/models/` directory.

