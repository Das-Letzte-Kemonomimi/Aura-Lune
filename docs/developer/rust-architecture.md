# Rust Architecture — core crates

Reference for the Cargo workspace crates under `crates/`. Rules agents must follow live in [`crates/AGENTS.md`](../../crates/AGENTS.md); this file is the detailed map.

## `crates/domain`
- **Purpose**: Pure Rust domain entities, data transfer objects, and validation rules. **Zero I/O dependencies** (no file system, network, or audio hardware access).
- **Key Modules**:
  - `queue`: `QueueItem`, `PlaybackQueue`, `LoopMode` (Sequential, Queue, Track).
  - `equalizer`: 10-band graphic EQ presets (each with a `category`: basic, genre, voice or headphone) and gain clamping (`-24.0` to `+12.0 dB`).
  - `autoeq`: AutoEq catalog rules. It parses `results/INDEX.md` and `FixedBandEQ.txt` (strict: exactly ten peak filters at 31 Hz ... 16 kHz, Q 1.41; gains clamped; path segments validated) and searches the index. Pure, because both inputs come from the network.
  - `parametric_eq`: Biquad filter types (`Peak`, `LowShelf`, `HighShelf`, `LowPass`, `HighPass`, `BandPass`, `Notch`), EqualizerAPO format export and import.
  - `theme`: Anime aesthetic color tokens (`ThemeTokens`), background wallpaper opacity and blur properties.
  - `replaygain`: ReplayGain 2.0 ITU-R BS.1770 modes (`Off`, `Track`, `Album`, `Auto`) and target loudness settings.
  - `stem_project`: Stem channel definitions, volume mappings (`slider_to_linear_gain`, `effective_channel_gain` for mute/solo/master), and mixer presets.
  - `dynamics`: Compressor, Tape Saturator, and Stereo Widener parameters.
  - `device`: `AudioCard`, `BluetoothCodec` (LDAC, aptX HD, AAC, SBC, SBC-XQ).
  - `silence`: `SilenceTrimmingConfig`, `find_silence_bounds` (RMS windows → `SilenceBounds`), `SilenceScanner` (same algorithm fed chunk by chunk — constant memory; `find_silence_bounds` delegates to it), `trim_action` (seek past lead / finish at trail).
  - `paths`: security rules for UI-supplied paths — `check_write_target` (also refuses the library DB `auralune_library.db*`, even inside app dirs), `has_allowed_extension`, `is_safe_file_token`, `AUDIO_EXTENSIONS`.
  - `renamer`: Pattern formatting (`%artist% - %title%`) and path sanitization.
  - `cue`: CUE sheet parser and track splitter.
  - `transcode`: Format choices (`Opus`, `Flac`, `Wav`) and `TimeRange` clipping validation.
  - `listening`: the pure play tracker. `ListeningTracker::on_sample` turns playback samples (position, state, seek/pause/loop context, wall clock) into idempotent `PlayUpdate` snapshots keyed by `play_key`: listened time capped per tick, seek and loop-restart detection, the `min(15 s, 50 %)` play threshold and the end reason (`completed`, `skipped`, `stopped`, `interrupted`). `flush_all` closes open plays on shutdown.
  - `output_path`: `AudioPathInfo`, what the engine measures on the way to the output (decoder rate and channels, DSP latency, sink element, its negotiated format and rate, output queue length); `None` is unknown. Sent as `audio_path` in the playback status and shown by the Audio Path Inspector.
  - `recap_range`: `RecapRange` (7/30/90 days, month, year, all time) and `resolve(range, now, utc_offset_min)` → a half-open `[from, to)` UTC interval that starts at local midnight and never reaches past now, plus the previous period (cut to the same elapsed span while the range is in progress); `local_date` for day labels.
  - `version`: semver comparison (`Version::parse`, `is_newer`) — prerelease `1.1.6-dev` < `1.1.6`; used by the updater.
- **Tests**: Located in `crates/domain/tests/`:
  - `dsp_models_test.rs`: EQ, parametric EQ, compressor, saturator, crossfeed, silence trimming.
  - `autoeq_test.rs`: AutoEq index and `FixedBandEQ` parsing (real upstream samples, hostile input), search, paging.
  - `stem_and_library_models_test.rs`: Stem volume mappings, renamer, theme validation, bluetooth codecs.
  - `cue_and_m3u_parsers_test.rs`: CUE pregap calculation and M3U/M3U8 roundtrip export.
  - `version_test.rs`: semver ordering and malformed version rejection.

## `crates/dsp-api`
- **Purpose**: DSP abstraction layer defining unified traits implemented by DSP backends.
- **Key Items**:
  - `DspEngine`: Common interface for pitch, tempo, and rate manipulation. `as_str()` / `from_name()` (case-insensitive, unknown → `Bypass`) are the only string mapping — never match engine names by hand.
  - `DspCapabilities`: Formant preservation capabilities and pitch/tempo bounds.
  - Math helper: `semitones_to_pitch_ratio()`.
- **Tests**: Located in `crates/dsp-api/tests/dsp_api_test.rs`.

## `crates/dsp-rubberband` & `crates/dsp-soundtouch`
- **Purpose**: Native implementations of `DspEngine`.
- **`dsp-rubberband`**: High-fidelity time-stretching and pitch-shifting using `librubberband`. `RubberBandProcessor::new()` runs the fast R2 engine, `finer()` the R3 engine (better sound, 2-3 times the CPU).
- **`dsp-soundtouch`**: Low-latency, CPU-efficient time-stretching using `libsoundtouch`. Ideal for real-time scrub and DJing.

## `crates/audio-engine`
- **Purpose**: Core real-time playback engine powered by GStreamer 0.25 (`gst-plugins-base`, `gst-plugins-good`).
- **Key Modules & Features**:
  - `pipeline/`: `AudioEngine` orchestrator, split into thematic `impl AudioEngine` blocks (no file > ~450 lines):
    - `mod.rs` — shared state (`PipelineInner` with its `transport`, `effects` and `source` parts, `StemMixerHandles`), `PlayerEvent`, lock-order rule (`inner` may be held while taking `queue`, never the reverse).
    - `graph.rs` — `AudioEngine::new()`: element creation and linking (`freeverb` starts unlinked/locked in `Null` when disabled; `queue_sink` right after `auralune_dsp`, so the steady effects and the analyser run in the sink-paced thread; `volume` last before the sink).
    - `probes.rs` — saturator and stereo widener pad probes (streaming-thread code; config in `rt_cell::RtCell`, channel count cached from Caps).
    - `source.rs` (`load_uri`, `teardown_source_unlocked`) and `stems.rs` (stems and stem projects: `add_stem_mixer`, `add_stem_branch`) — holding `source_lock` instead of `inner` across GStreamer `Null` transitions.
    - `track_source.rs` — one decoder bin per track, with its own `rgvolume`, stream marks and fade.
    - `deck.rs` — joins the track sources through a `concat` or an `audiomixer`, so the playing track and the next one can be alive at once.
    - `crossfade.rs` — overlapping crossfade on the mixer: schedules the next track, starts a manual switch with both tracks, hands the queue over. See `docs/architecture.md` §3.
    - `envelope.rs` — streaming-thread probes: the equal-power fade of a track and the mixer's position.
    - `track_gain.rs` — per-track ReplayGain.
    - `end_fade.rs` — the plain fade-out at the end of a track that cannot overlap with the next one.
    - `gapless.rs` — decides what follows the current track, prepares it ahead of time, drops it when the queue or modes change, and completes the handover when the sink reaches it. See `docs/architecture.md` §3.
    - `transport.rs` — play/pause/stop. `seek.rs` — `seek_with_fade` and position math (`seek` releases `inner` across `seek_simple`).
    - `fades.rs` — `atomic_volume`, `set_volume_smooth` S-curve, equal-power fades, crossfade, `fade_generation` cancellation. Every stepped fade runs on `Ramp`; a `FadeToken` tells it when to stop. `volume_fader.rs` is the thread behind the smooth volume.
    - `queue_ops.rs` — queue mutations. `track_switch.rs` — moving to another track (`switch_context`, `fade_out_before_switch`, `switch_track`).
    - `output.rs` — output device choice (this app only, never the system default). Sinks read their target only while connecting, so a change restarts the pipeline at the same position under `source_lock`; the choice is re-applied before each new stream and falls back to the default while the device is unplugged.
    - `bus/` — `poll_events` in `mod.rs`, with `eos.rs` (EOS → stop-after-current / `replay_current` / `advance_after_eos`, errors, tags, pre-EOS fade). Called only by the desktop playback ticker.
    - `dsp.rs` (entering DSP from Bypass rebases the timeline instead of seeking; other engine switches still seek to realign PTS), `reverb.rs` (`set_reverb_params` links/unlinks `freeverb` dynamically via an `IDLE` pad probe outside streaming/inner locks), `equalizer.rs`, `effects.rs` — DSP params, graphic/parametric EQ, dynamics, ReplayGain, crossfeed, silence config, widener, limiter.
  - `dsp_node.rs`: Custom `auralune_dsp` element switching Bypass / RubberBand / RubberBandR3 / SoundTouch. **Real-time model:** bypass is lock-free (atomic engine flag, bit-perfect passthrough); processing holds the state lock only for one buffer; only the active engine (`RubberBand` or `SoundTouch`, neither in `Bypass`) is prepared for new formats/block sizes and swapped in outside the lock; output blocks are collected on the stack (no per-buffer heap allocation); format comes from the Caps event only.
  - `rt.rs`: Streaming-thread helpers — alignment-checked `f32` views of buffer bytes (`f32_samples`, `map_f32_samples_in_place`, `process_f32_in_place`, `extend_f32_samples`) with copy fallback, and `RateLimiter` for hot-path logging. Never cast buffer bytes with `slice::from_raw_parts`.
  - `spectrum.rs`: Pure spectrum math (`Resolution`: a long FFT for the bass and a short one from `CROSSOVER_HZ` up, both sized from the sample rate so bins keep their width; calibrated bin power summed into 64 log-spaced bands per channel; dB normalisation).
  - `analyser/`: Live analyser of the visualisers and level meters. `tap.rs` (pad probe → preallocated `rtrb` ring, no locks or allocation), `history.rs` (`SampleHistory`: the last seconds, addressed by stream time), `frame.rs` (`FrameAnalyser`: bands, peak and RMS, each FFT shared by both channels; the long window reaches back rather than ahead, so bass does not show before it is heard; `VisualFrame::to_bytes` is the 946-byte layout that `src/state/visualizerFeed.ts` reads, kept under Tauri's 1024-byte limit for direct channel messages), `scope.rs` (oscilloscope trace: zero-phase low-pass, Schmitt trigger, crossing found between samples), `loudness.rs` (`ebur128`, fed with exactly what was heard and refilled from the history after a seek), `mod.rs` (the thread: 60 frames a second at the heard position, asleep without a receiver).
  - `analysis/`: `mod.rs` (Camelot/Krumhansl tables, `TrackKeyBpm`), `decode.rs` (`DecodeSession` — the only appsink decoder: timed pulls, bus error check, `Null` on drop; `decode_snippet_for_analysis` — timeout `max(6 s, max/10)`, partial result logs a warning; `decode_complete_for_analysis` — timeout after partial audio is an error, used for cached chord analysis; `decode_stereo_for_stems`), `key_bpm.rs` (incl. `read_bpm_tag`; key detection precomputes per-note `cos`/`sin` tables once per call), `chroma.rs` (windowed FFT → spectral peaks with parabolic interpolation, global tuning estimate, log compression, bass/harmonic attenuation; per-beat **median** chroma), `beat_grid.rs` (`f64` beat period, onset-histogram phase, downbeat pick, per-bar phase snapping), `chords.rs` (templates with `prior`, cosine emissions → softmax, log-domain Viterbi with normalised transitions, segments split per bar, `CHORD_ANALYZER_VERSION`, `parse_chord_symbol`; tunables are named `const`s), `transcription.rs` (onsets computed in `f64` from the fractional frame hop — never truncate it to whole ms; one Goertzel filter per distinct bin `k`, shared by the pitches that round to it; `TRANSCRIPTION_ANALYZER_VERSION` is bumped whenever the algorithm changes), `replaygain.rs`, `waveform.rs` (streaming `WaveformAccumulator`, 256-sample blocks — never buffer a whole track; `SpectralWaveformAccumulator` for the seekbar measures left and right separately and averages their power, `WAVEFORM_ANALYZER_VERSION`; every decode returns a `WaveformDecode`: the bucketed overview and the `WaveformDetail`, 4 bytes (level, low, mid, high) per 512-sample hop, about 43 frames per second, with the centre of frame `i` at `(i + 1) / frame_rate` seconds; a decode that stopped early has fewer frames), `silence.rs`, `waveform_silence.rs` (`analyze_waveform_and_silence`: one decode feeding the spectral waveform, its detail and the silence scanner, used by the host on the first play of a track with silence trimming on), `file_report/` (`analyze_audio_file`: one decode at the file's own rate and channel count through `DecodeSession::open_native`, feeding streaming accumulators for levels, clipping, DR, EBU R128 loudness and true peak (`ebur128` crate), silence, tone bands, spectral cutoff and a log-frequency spectrogram that merges columns to stay under 1024; a partial decode is an error, a set cancel flag gives `Ok(None)`). Its models and the arithmetic between the values are in `domain::audio_report`.
  - `metadata_editor.rs`: Full tag reading and writing using `lofty`.
  - `model_manager.rs`: AI model catalog and SHA-256 verification. `cached_file_sha256` puts `calculate_file_sha256` behind a 64-entry process-wide LRU keyed by (path, size, mtime); chords, transcription and stems use it, so analysing one track several ways hashes it once.
  - `wav.rs`: 16-bit PCM WAV writer (`write_wav_file`, `write_wav_file_stereo`): `.partial` + rename, interleaves L/R on the fly in fixed chunks through a `BufWriter`.
  - `stem_separator/` (`mod.rs` the 4-stem split, `project.rs` the stem-project packs, `filters.rs`): 4-stem split and the cascaded stem-project packs. Buffers are freed as soon as they are written: HPSS reuses the decoded input as "other", each stem is written and dropped in turn, and biquad chains run in place on one buffer (the pack gain multiplies the last stage's clamped output, bit-identical to filtering then scaling).
  - `device.rs`: `DeviceManager` with PipeWire/ALSA card parsing.
  - `hpss.rs`: Harmonic-Percussive Source Separation. One pass over a 15-frame STFT ring buffer (`2·R_TIME+1`); each frame is masked and overlap-added immediately, so memory beyond the output signals is constant. Stems are resynthesised as `gain · X` (real masks on the complex spectrum, no `atan2`/`sin`/`cos`), and "other" is the exact time-domain residual `input − vocals − drums − bass`, so it needs no ISTFT. `src/hpss_test.rs` keeps the original full-matrix implementation as a reference and asserts every stem within 1e-6 of it (floating-point rounding only; ≤ 1 LSB in < 0.04% of 16-bit samples on real music).
  - `sync.rs`: `LockExt::lock_safe()` and `RwLockExt::{read_safe, write_safe}()` — recover poisoned locks; use them instead of `lock().unwrap()` in the engine and the host.
  - `error.rs`: `AudioEngineError` (incl. `Validation`, `Pipeline`, `NotFound`, `External`), `AnalysisError`, `TagError`.
  - `uri.rs`: Single source of truth for path → GStreamer URI conversion (`media_uri`, `media_uri_checked`, `local_path`) with percent-encoding of spaces/non-ASCII and no double encoding. Never build `file://` URIs with `format!`.
- **Tests**: Comprehensive integration suites under `crates/audio-engine/tests/it/` (`playback_test.rs`, `metadata_editor_test.rs`, `device_and_model_manager_test.rs`, etc.).

## `crates/lyrics-text`
- **Purpose**: Splits Japanese lyrics into words with readings, using `lindera` and the IPADIC dictionary the user downloads. Knows nothing about where lyrics come from.
- **`dictionary.rs`**: `install_dictionary` unpacks only the expected files into a staging folder and renames it; `LyricsReader` opens an installed dictionary (memory-mapped, under a millisecond, so nothing is cached).
- **`words.rs`**: joins IPADIC's pieces into words as written in romaji; **`furigana.rs`** puts readings over the kanji only.
- **Tests**: unit tests use dictionary rows written out by hand. One ignored test needs the real archive: `AURALUNE_IPADIC_ZIP=… cargo test -p lyrics-text -- --ignored`.

## `crates/sound-embed`
- **Purpose**: CLAP embeddings in a shared audio/text space, run with `tract` (pure Rust ONNX). Knows nothing about the library.
- **Parts**: `MelFrontend` (48 kHz, 10 s log-mel spectrogram, matching Hugging Face's `ClapFeatureExtractor`), `Tokenizer` (RoBERTa byte-level BPE), `AudioEncoder` / `TextEncoder` (unit-length vectors).
- **Users**: the host's background analyser (`src-tauri/src/setup/sound_analysis.rs`). The model files are listed in `audio-engine/src/sound_models.rs`; comparing vectors is `domain::similarity`.
- **Tests**: `crates/sound-embed/tests/` runs the encoders on tiny ONNX files generated in the test, so no weights are needed.

## `crates/storage` (Modular Architecture)
- **Purpose**: SQLite persistence layer built with `sqlx`, partitioned into domain submodules:
  - [`src/models.rs`](../../crates/storage/src/models.rs): Database records (`TrackRecord`, `AlbumRecord`, `ArtistRecord`, `DspPresetRecord`, `DuplicateGroup`, `PlayEventUpsert`, `PlayEventOutcome`, `CURRENT_TAG_VERSION`) and `StorageError`.
  - [`src/schema.rs`](../../crates/storage/src/schema.rs) (the runner; the steps are in `schema_v1_v10.rs` and the later `schema_v*.rs` files): Table DDL, indices, performance PRAGMAs (`cache_size = -64000`, `temp_store = MEMORY`, `mmap_size = 256MB`, `journal_size_limit = 64MB` — set per connection in `Database::with_performance_pragmas`, never on the pool, plus `PRAGMA optimize`), versioned migrations (each step one transaction; `PRAGMA user_version`, currently **v29**: v1–v3 stats/bookmarks/silence; v4–v5 `tracks.added_at` & orphan album pruning; v6 cover-lookup retry table; v7 spectral waveform profiles; v8 index cleanup, `idx_playlist_tracks_pos`, `queue_state.cursor_json`; v9 `albums.remote_cover_url`; v10 `play_events`, `tracks.genre` / `tracks.tag_version`, and a backfill of `listening_history` into `play_events` with `end_reason = 'legacy'`; v11 library refresh support (path aliases, artist credits, audio MD5); v12 `tracks.year`; v13 `device_sound_profiles`; v14 `smart_playlists`; v15 `tracks.composer`; v16 `track_credits`; v17 `track_embeddings`; v18 `tracks.source` / `tracks.source_url`; v19 playlist metadata; v20 track sort and filter indexes; v21 Windows verbatim path cleanup; v22 drops `listening_history` after a last copy into `play_events`; v23 (`schema_v23.rs`) sort and lookup indexes, and the trigram search table `tracks_fts` with its triggers; v24 `discord_cover_lookups`, expiring Discord cover results; v25 joins the pieces of old plays into whole listens with local time; v26 `tempo_key_attempts`, tracks whose tempo or key could not be found; v27 `artist_aliases`, artists merged by hand; v28 indexes for album totals and album order, the remaining sorts, the hi-res totals and the tracks of an artist; v29 `pending_restores`, songs of a restored backup that no scan has found yet), default anime themes.
  - [`src/library_query/`](../../crates/storage/src/library_query/mod.rs), [`src/track_search.rs`](../../crates/storage/src/track_search.rs): The paged library query. Filters are written so that they match the indexes (no `COALESCE`/`LOWER` around columns), and `library_query_test.rs` checks the plans SQLite picks. `page_sql.rs` names the index a sorted page follows and, far down a list without one, picks the ids of the page before it reads the rows. Search terms of three characters or more go through `tracks_fts`, which finds text inside words; shorter ones use `LIKE`. `artists.rs` and `facets.rs` count the Artists view and the filter pane, `track_ids.rs` gives a whole list as ids in the order of its pages, and `ranking.rs` orders what SQLite cannot (saved smart playlists, forgotten gems); pages and ids share that ranking.
  - [`src/embeddings.rs`](../../crates/storage/src/embeddings.rs): Track embeddings. `sound_matrix(model)` keeps them in memory as one `domain::sound_matrix::SoundMatrix`, updated on every save and dropped after five idle minutes.
  - [`src/tempo_keys.rs`](../../crates/storage/src/tempo_keys.rs): Tracks with an unknown tempo or key (most played first) and the results of the background analyser (`src-tauri/src/setup/tempo_analysis.rs`). It fills gaps in `tracks.bpm` / `initial_key` and never replaces a value.
  - [`src/library/`](../../crates/storage/src/library/mod.rs): Track, album, and artist CRUD, batched scanner writes (`scan_write.rs`: `save_scanned_tracks`, with a `ScanWriteCache` that remembers the saved albums for one scan), chunked path/URI lookups and stale deletion, metadata updates, duplicate detection.
  - [`src/sql_helpers.rs`](../../crates/storage/src/sql_helpers.rs): What several modules share: `IN (…)` chunks, the clock, row mappers, pruning empty albums.
  - [`src/bookmarks.rs`](../../crates/storage/src/bookmarks.rs): Track bookmarks and multi-cue timestamp markers.
  - [`src/settings.rs`](../../crates/storage/src/settings.rs): Key-value app settings, DSP presets, custom theme storage, single-transaction profile backup import.
  - [`src/playlists/`](../../crates/storage/src/playlists/mod.rs) (`crud`, `entries`, `covers`, `queue_state`): Playlists CRUD, batched track appends, and split playback queue persistence (`save_queue_state` / `save_queue_cursor` / `load_queue_state`).
  - [`src/stats.rs`](../../crates/storage/src/stats.rs): Favorites, ratings, per-track counter reset and smart playlist queries (forgotten gems, hi-res, high BPM, top rated).
  - [`src/play_events.rs`](../../crates/storage/src/play_events.rs): One row per play. `upsert_play_event` is idempotent by `play_key` and safe to reorder: `listened_ms` only grows (`MAX`), the end fields are filled once (`COALESCE`), `tracks.total_play_time_ms` moves by the delta and `play_count` is bumped once, on the 0 → 1 transition of `counted`, all in one transaction; it reports whether the play was newly counted. `clear_listening_history` deletes the events.
  - [`src/recap/`](../../crates/storage/src/recap/mod.rs): Recap and Stats queries over `play_events`, one file per theme (`totals`, `tops`, `rhythm`, `habits`, `sound` incl. audiophile, `library_mix`, `track_stats`, `dto`). `Database::get_recap(range, utc_offset_min, now)` runs every section in one read transaction. Only `counted = 1` rows are plays; every row counts toward time. Local hour and day come from the `utc_offset_min` stored on each event; sessions are derived with window functions (a gap over 30 minutes opens a new one). Rows with `end_reason = 'legacy'` predate shuffle and DSP tracking and stay out of those shares; migration v25 joined them from ~5 s pieces into whole listens.
  - [`src/analysis.rs`](../../crates/storage/src/analysis.rs): Musical analysis cache (chords, beat grid, notes, waveform peaks) and AI model registry. `get_track_chords(track_id, analyzer_version)` ignores rows of any other version (stale cache = miss → recompute); `save_track_chords` keeps exactly one row per track; `save_chord_overrides` updates the newest row only. `get_track_transcription(track_id, analyzer_version)` / `save_track_transcription` follow the same rule (stale version = miss, one row per track).
  - [`src/stems/`](../../crates/storage/src/stems/mod.rs) (`projects`, `mixes`): Stem tracks and multitrack project storage.
  - [`src/lib.rs`](../../crates/storage/src/lib.rs): Slim facade exposing `Database` (4-connection SQLite pool, `optimize()`, `optimize_search_index()`).
- **Tests**: Fully separated in `crates/storage/tests/` (`database_crud_test.rs`, `bookmarks_and_cues_test.rs`, `settings_and_dsp_presets_test.rs`, `waveforms_and_transcription_test.rs`, `stem_projects_multitrack_test.rs`, `smart_playlists_and_stats_test.rs`, `playlist_and_queue_persistence_test.rs`, `schema_migrations_test.rs`, `play_events_test.rs`, `recap_test.rs`, `large_library_test.rs` with 50 000 tracks).

## `crates/library`
- **Purpose**: High-speed local music indexing using `walkdir` and `lofty`. Incremental scanning skips unchanged files using mtime and file size checks.
- **Album grouping**: albums are keyed by the `ALBUMARTIST` tag (falling back to the track artist), so compilations stay a single album.
- **Threading & caches**: the directory walk (`walk_audio_files`, canonicalizing only the root and symlinked entries) and bounded parallel tag/cover reading (`worker_pool.rs`: up to 6 low-priority threads of its own, one core left free, with per-scan directory and album cover caches) stay off the Tokio threads, streaming parsed tracks over `mpsc` to a single writer that commits batches of 512 tracks per transaction. `tidy_after_scan` refreshes the query statistics after 500 changed tracks and merges the search index after 1000. Files whose metadata cannot be read still count as present for stale cleanup.
- **Refresh modes**: `refresh_library(…, RefreshMode, …)`. `Quick` ("check for changes") walks only the library folders, opens new and changed files, relinks moved ones and backs up only before a destructive step; `Full` re-reads everything and merges duplicates. In both, a drive or folder that is missing or empty (hidden files aside) keeps its rows. `folders::remove_folder` forgets a folder's tracks.
- **Drives mounted inside a library folder** (`mounts.rs`): every scan remembers the mount points it sees below the library folders (setting `library.mountPoints`, plus `/etc/fstab` entries). While one is unmounted and empty, the tracks below it are kept; both the refresh and the stale cleanup honour this.
- **Folder watching** (`watch.rs`): `LibraryWatch` keeps a recursive `notify` (inotify) watch on the reachable library folders and re-arms when one is added, removed, unplugged or plugged back in. Only events that can change the library signal a channel; `changes_settled` debounces them. The host answers with a quick refresh.
- **Stale cleanup**: after a complete walk of an existing root, unvisited entries under that root are removed in chunked transactions via `Database::delete_tracks_by_ids` (and `Database::delete_stale_tracks` uses a B-tree prefix range query) — skipped on walk errors and for an empty root, so unmounted drives never wipe the library.
- **Genre, year, composer**: the scanner reads these tags into `tracks.genre` / `year` / `composer` (several genre or composer fields joined with `; `) and stamps `tracks.tag_version = CURRENT_TAG_VERSION`; files whose stored `tag_version` is lower are re-read even when their mtime is unchanged, so a new tag backfills after an upgrade. Bump `CURRENT_TAG_VERSION` whenever the scanner starts reading another tag, and read it in `tag_refresh.rs` too.
- **Tests**: `crates/library/tests/{scanner,refresh,folders}_test.rs`, `src/{mounts,watch}_test.rs`.

## `crates/metadata`
- **Purpose**: External online metadata enrichment and social scrobbling.
- **Clients**: `AcoustidClient`, `CoverArtArchiveClient`, `LastFmClient`, `ListenBrainzClient`, `AutoEqCatalogClient` (`autoeq.rs`), `lyrics`, `urlencoding`.
- **AutoEQ catalog (`autoeq.rs`)**: downloads the AutoEq `INDEX.md` and one `FixedBandEQ.txt` per headphone from `raw.githubusercontent.com` only (pinned host, https). Every URL is built from validated index segments, never from a UI string; a profile is fetched only if its `source`/`rig`/`form`/`name` is in the cached index. Bodies are streamed with caps (`MAX_INDEX_BYTES` 4 MB, `MAX_PROFILE_BYTES` 8 KB). The index is cached as compact JSON in `<cache>/autoeq/index.json`, each profile in `<cache>/autoeq/profiles/<md5>.json`, both with a 7-day TTL; a bad answer never replaces a good cache, and a stale profile is still served offline. See ADR 0014.
- **HTTP rules (`http.rs`)**: build clients with `http::build_client(timeout)` (single `USER_AGENT` with version + repo URL); send API calls through `http::send_with_retry` (3 attempts, backoff, `Retry-After` ≤ 5 s, retries only network errors and 429/502/503/504); per-service `RateLimiter` (MusicBrainz 1/s, AcoustID 3/s). `fpcalc` runs with `FPCALC_TIMEOUT` (60 s) and `kill_on_drop`. `build_client` refuses redirects from a public host to `localhost`/private IPs; URLs chosen by the UI (e.g. `apply_cover_url`) must pass `net_guard::ensure_public_https_url` (https only, every resolved IP public). Cover bodies are streamed with the `MAX_COVER_BYTES` cap.
- **Tests**: Located in `crates/metadata/tests/` (`acoustid_fingerprint_test.rs`, `scrobbler_test.rs`, `lyrics_parser_test.rs`, `cover_art_archive_test.rs`, `autoeq_catalog_test.rs` against a local server).

## `crates/downloads`
- **Purpose**: Managed asynchronous HTTP asset downloads (AI separation models) with progress reporting, path traversal protection, and SHA-256 verification.
- **Paths**: destinations are checked by `domain::paths::check_write_target` (absolute, no `..`, no system dirs, no hidden `$HOME` entries except the app data/cache dirs). The user's own home below `/var/home` (Fedora Atomic) is not a system dir. Callers pass `$HOME` both as set and symlink-resolved, so the rules hold when `/home` is a link. A `TempFileGuard` removes `.auralune_tmp_<pid>_<seq>_*` on every failed download. File I/O is `tokio::fs`; cancellation is polled every 500 ms even when the server sends nothing, and a download with no data for 120 s fails. Job IDs and temp names use a process-wide sequence (never time alone).
- **Tests**: Located in `crates/downloads/tests/download_manager_test.rs`.

## `crates/desktop-integration`
- **Purpose**: Linux desktop integration:
  - **MPRIS v2 D-Bus Interface**: Native system media keys, lock screen integration. Handlers run engine calls through `spawn_blocking` (transport methods sleep for micro-fades, and property reads may wait for an engine lock; neither may block the Tokio D-Bus executor); the control socket does the same.
  - **Discord Rich Presence**: Live playback status, elapsed time, album art.
  - **Waybar Custom Module**: Real-time JSON status file `$XDG_RUNTIME_DIR/auralune/auralune.json`.
  - **Runtime dir (`runtime_dir.rs`)**: every IPC file (Waybar status, control FIFO `ctl`, socket `auralune.sock`) lives in `$XDG_RUNTIME_DIR/auralune/` (fallback `/tmp/auralune-<uid>/`), created `0700` and verified (owner, not a symlink) by `ensure_runtime_dir`. Never put IPC files directly in shared `/tmp`. Discord sockets in `/tmp` are used only when owned by the current uid.
  - **Control IPC**: `stop()` wakes the FIFO and socket listeners; commands are limited to 256 bytes and 8 concurrent socket connections. MPRIS `OpenUri` accepts only http(s) streams and existing local audio files.
  - **Desktop Icon Updater**: Switches system and window icons dynamically.
- **Tests**: Located in `crates/desktop-integration/tests/desktop_integration_test.rs`.

## Adding database columns or tables

1. Define the table DDL or new column in `crates/storage/src/schema.rs`.
2. Add a versioned migration step in `schema.rs` bumping `PRAGMA user_version` (never run raw unversioned `ALTER TABLE` in `init_db()`).
3. Add the struct fields and serialization in `crates/storage/src/models.rs`.
4. Implement the query methods in the respective domain submodule (`library/`, `playlists/`, etc.).
5. Add test coverage in `crates/storage/tests/`.

