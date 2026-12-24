# Performance, Redundancy & Architecture Optimization Plan

> **Goal:** Systematically eliminate verified performance bottlenecks, real-time audio hazards, redundant code, contract violations, and architectural friction across Aura-Lune's entire workspace (~91.5k LOC Rust across 14 crates + ~97.2k LOC TypeScript/React) while preserving strict zero-warning quality gates and exact runtime behavior.

---

## Executive Summary

All findings below were verified directly against the current repository source tree (`dev` @ `6308a70f`). No speculative or hypothetical items are included.

| Area | Scope | Critical / High | Medium / Low | Primary Expected Impact |
|---|---|---:|---:|---|
| **Phase 1: Audio Engine & DSP** | `crates/audio-engine`, `dsp-api`, `dsp-soundtouch`, `sound-embed` | 6 | 12 | Eliminate 60 Hz analyser allocation churn (~5–21 MB/s), fix poisoned DSP prepare & cross-engine FFI under RT lock, cut stem separation peak RAM (~127 MB), halve stereo spectrogram FFT cost, prevent orphaned GStreamer elements |
| **Phase 2: Core Crates** | `crates/providers`, `domain`, `storage`, `library`, `metadata`, `downloads`, `lyrics-text`, `desktop-integration` | 7 | 13 | Restore YouTube disk cache after primary failures, eliminate full-library indexing in Song Credits, remove O(N log N) smart playlist string churn, stop 6+ full-history `play_events` scans in Recap, batch library relink/merge transactions |
| **Phase 3: Tauri Desktop Host** | `src-tauri/src/` | 7 | 14 | Fix Song Radio `"radio-"` prefix collision, close `get_lyrics` path contract & base64 OOM gaps, cut 20 Hz ticker mutex/alloc/Waybar overhead, stop blocking the 4-thread Tokio pool, fix permanent folder-cover thumbnail cache miss |
| **Phase 4: React Frontend** | `src/` | 7 | 14 | Eliminate O(T × A) track-play loops, stop 20 Hz re-render storms in `WaveformCanvas` and 4 modals/views, stabilize `ActionsContext` & isolate volatile state, fix `SleepTimerModal` & Suspense unmounting bugs, remove dead barrels/hooks |

### Non-Negotiable Repository Invariants

Every phase must preserve the rules in [`AGENTS.md`](../../../AGENTS.md), [`crates/AGENTS.md`](../../../crates/AGENTS.md), [`src-tauri/AGENTS.md`](../../../src-tauri/AGENTS.md), and [`src/AGENTS.md`](../../../src/AGENTS.md):

- **Real-time audio safety:** Zero heap allocations, file/network I/O, or unthrottled logging in GStreamer streaming threads (`dsp_node/`, `pipeline/probes.rs`, `dsp-*`). `prepare()` runs outside the state lock.
- **Locking & error handling:** Use `lock_safe()` / `read_safe()` / `write_safe()` (never `.lock().unwrap()`). Keep lock order `inner` → `queue` (never the reverse). Crates return `thiserror` enums; Tauri commands return `Result<T, CommandError>` (never `Result<_, String>`).
- **Host contracts:** Zero `#[cfg(target_os|unix|windows)]` in `src-tauri/` application logic outside `platform/`. Always read/write through the `PathBuf` returned by `paths::ensure_readable` / `ensure_writable`. Construct GStreamer URIs only with `audio_engine::uri`.
- **SQL & data correctness:** Parameter-bind all user values; keep dynamic SQL wrapped in `sqlx::AssertSqlSafe(...)` only for constants/placeholders/allow-listed names. Preserve `NULL` handling and library-order tie-breaking semantics on every query rewrite.
- **Frontend contracts:** Strict TypeScript (`no any` outside tests), `catch (e: unknown)` + `errorMessage(e)`, Tailwind v4 tokens (no raw hex/rgba), Tabler icons only via `components/ui/icons.ts`, shared `src/test/ipcMock.ts`.
- **Tests:** Rust tests live in `crates/*/tests/` or companion `*_test.rs` files (never inline `mod tests`). Delete obsolete tests when removing dead code; add focused regression tests for every bug fix.

---

## Phase 1: Audio Engine & DSP

**Crates:** `crates/audio-engine`, `crates/dsp-api`, `crates/dsp-rubberband`, `crates/dsp-soundtouch`, `crates/sound-embed`

### 1.1 `AuraluneDsp` Real-Time Safety & Bug Fixes

- [x] **Do not poison `is_prepared_for` when engine `prepare()` fails** (`HIGH`)
  - **Location:** `crates/audio-engine/src/dsp_node/state.rs:54-71`, `195`
  - **Issue:** `PreparedEngine::prepare` logs a warning on `Err` but still returns `Some(Self::RubberBand(rb))` / `Some(Self::SoundTouch(st))`. `install_prepared` then marks `self.rubberband_prepared = Some(spec)` / `self.soundtouch_prepared = Some(spec)` even though the processor has `state == None`, causing every subsequent `chain()` call to fail indefinitely with `DspError::Internal("Processor not prepared")`.
  - **Fix:** Return `None` from `PreparedEngine::prepare` whenever `rb.prepare(...)` or `st.prepare(...)` returns `Err`.
- [x] **Update only the active prepared engine in `DspNodeState::set_params`** (`HIGH`)
  - **Location:** `crates/audio-engine/src/dsp_node/state.rs:209-216`
  - **Issue:** `set_params` calls FFI `.set_params(params)` on *both* RubberBand and SoundTouch under the streaming lock. Because `params.validate()` checks only `params.engine.limits()`, RubberBand-only values (e.g. `tempo_ratio = 0.2`, `pitch = ±24`) are forwarded to SoundTouch FFI if SoundTouch was previously prepared.
  - **Fix:** Match `params.engine` and update only the active prepared engine (`rubberband_prepared.is_some()` / `soundtouch_prepared.is_some()`). Ensure switching to an already-prepared other engine reapplies `self.params` (`install_prepared` already handles newly prepared engines).
- [x] **Pre-reserve `unaligned_input` fallback buffer** (`HIGH`)
  - **Location:** `crates/audio-engine/src/dsp_node/state.rs:164-176`, `element.rs:193-200`
  - **Issue:** `reserve_processing_buffers` pre-reserves `out_buffer` and `fifo`, but omits `unaligned_input`. If an unaligned GStreamer buffer arrives, `rt::extend_f32_samples` heap-allocates on the streaming thread.
  - **Fix:** Reserve `self.unaligned_input` for `TYPICAL_INPUT_FRAMES.max(self.block_size) * channels` inside `reserve_processing_buffers`.
- [-] **Reduce triple sample copy on the RT path** (`MEDIUM`)
  - **Not done:** copying one buffer costs next to nothing compared with the time stretching, and skipping the FIFO would complicate timestamps on the real-time path.
  - **Location:** `crates/audio-engine/src/dsp_node/element.rs:230-232`, `state.rs:334-335`
  - **Issue:** Processed audio is copied `out_buffer` → `fifo` → `gst::Buffer`.
  - **Fix:** When `fifo.is_empty()` and `out_buffer.len() >= block_samples`, emit directly from `out_buffer` into `gst::Buffer` before enqueueing only any remainder into `fifo`.
- [x] **Regression tests:** Add tests in `crates/audio-engine/tests/it/` covering failed `prepare()` not poisoning `is_prepared_for` and `set_params` engine isolation.
  - **Done:** in `dsp_node/state_test.rs`.

### 1.2 60 Hz Analyser Allocation Elimination

- [x] **Eliminate 4 `Vec` allocations/frame in `scope::trace` (~5–21 MB/s churn)** (`HIGH`)
  - **Location:** `crates/audio-engine/src/analyser/scope.rs:74-133`, `crates/audio-engine/src/analyser/frame.rs`
  - **Issue:** Every 60 Hz frame allocates `frames: Vec<[f32; 2]>`, `signal: Vec<f32>`, and two `Sums(Vec<f64>)` (~344 KB × 60 ≈ 20.6 MB/s at 192 kHz; ~5.2 MB/s at 48 kHz). Line 120 `edge(i + 1) - edge(i)` also calls `sums.until()` twice per interior point (800 calls instead of 401 per channel).
  - **Fix:** Add a `ScopeScratch` struct (`frames`, `signal`, `sums`) owned by `Plan` (reused across frames). Clear/refill buffers in place and compute edges in one pass (`let mut prev = edge(0); for i in 0..SCOPE_POINTS { let next = edge(i + 1); ...; prev = next; }`).
- [-] **Pre-size `VisualFrame::to_bytes` (~540 reallocs/s eliminated)** (`HIGH`)
  - **Not done:** the claim is wrong: the standard library sizes `flat_map` over fixed-size arrays exactly, so it allocates once.
  - **Location:** `crates/audio-engine/src/analyser/frame.rs:46-61`
  - **Issue:** `.flat_map(level).collect::<Vec<u8>>()` reports `size_hint().0 == 0`, so `Vec` starts at capacity 0 and reallocates ~9 times per frame to reach its fixed 946 bytes.
  - **Fix:** Define `const FRAME_BYTES: usize = 2 * 5 + 4 * 2 + 2 * DISPLAY_BANDS + 2 * SCOPE_POINTS;` (946), allocate `Vec::with_capacity(FRAME_BYTES)`, and push slices directly.
- [x] **Cache per-band FFT bin ranges & weights in `Plan`** (`HIGH`)
  - **Location:** `crates/audio-engine/src/analyser/frame.rs:108-156`, `crates/audio-engine/src/spectrum.rs:70-90`
  - **Issue:** `Plan::bands()` invokes `band_level()` 128×/frame, recomputing fractional bin ranges/weights and performing separate L/R conjugate lookups per bin even though weights depend solely on `sample_rate`.
  - **Fix:** Precompute `(resolution, first_bin, last_bin, edge shares)` once in `Plan::new(sample_rate)` and add `BandFft::power_stereo(bin) -> [f32; 2]` to compute both channels from a single mirrored conjugate lookup. Verify numeric equivalence with existing `analyser` / `spectrum` tests.

### 1.3 Offline Analysis, HPSS, Stems & Sound-Embed Performance

- [x] **Preserve `pending` buffer capacity in `LoudnessMeter::push`** (`HIGH`)
  - **Location:** `crates/audio-engine/src/analysis/file_report/loudness.rs:52-61`
  - **Issue:** `std::mem::take(&mut self.pending)` + `blocks.remainder().to_vec()` frees and reallocates `pending` on every decoded GStreamer chunk.
  - **Fix:** Iterate full blocks by slice index, then `self.pending.copy_within(consumed.., 0); self.pending.truncate(rem);`.
- [x] **Pack stereo `(L, R)` into a single complex FFT in `SpectrogramBuilder`** (`HIGH`)
  - **Done:** for any channel count, two channels per transform.
  - **Location:** `crates/audio-engine/src/analysis/file_report/spectrogram.rs:189-212`
  - **Issue:** Runs separate complex FFTs (up to 65,536 points at 384 kHz) per channel and copies into `self.centred` before `load_windowed`, whereas `hpss.rs`, `waveform.rs`, and `analyser/frame.rs` already pack stereo into one complex FFT.
  - **Fix:** For `channels == 2`, load `Complex::new((l - mean_l) * w, (r - mean_r) * w)` directly into `self.fft.buffer` and extract L/R spectra via conjugate symmetry (keeping the existing loop for `channels != 2`).
- [x] **Replace O(B² log B) median loop in `find_cutoff`** (`HIGH`)
  - **Location:** `crates/audio-engine/src/analysis/file_report/cutoff.rs:20-38`
  - **Issue:** Calls `levels.to_vec()` + full `sort_by` 3 times per edge (up to ~2,850 allocations for 192 kHz files).
  - **Fix:** Reuse a single scratch `Vec<f64>` and use `select_nth_unstable_by(..., f64::total_cmp)`.
- [x] **Waveform accumulator micro-optimizations** (`MEDIUM`)
  - **Location:** `crates/audio-engine/src/analysis/waveform.rs:34-35, 270-274`
  - **Fix:** Use `select_nth_unstable_by` (O(N)) in `shape_levels` instead of full `sort_by` (O(N log N)); only zero `self.fft.buffer[valid_len..]` when `valid_len < SPECTRAL_FFT_SIZE`.
- [x] **Fix BPM tag `.trim()` bug & deduplicate `read_bpm_tag`** (`MEDIUM`)
  - **Done:** a shared reader; `read_bpm_tag` keeps the unrounded value, which the chord beat grid needs.
  - **Location:** `crates/audio-engine/src/analysis/key_bpm.rs:328-364`
  - **Issue:** `read_key_bpm_tags` omits `.trim()` (so `" 128 "` fails to parse), while `read_bpm_tag` duplicates the file probe logic.
  - **Fix:** Add `.trim()` in `read_key_bpm_tags` and delegate `read_bpm_tag` to it.
- [-] **Evaluate replacing 44-probe naive DFT in `find_key` with `rustfft`** (`HIGH`, benchmark/accuracy-gated)
  - **Not done:** FFT bins do not match the note frequencies, so detected keys could change; the gain is small.
  - **Location:** `crates/audio-engine/src/analysis/key_bpm.rs:150-222`
  - **Issue:** `find_key` runs ~44 direct O(N) dot products (~180k FMAs/frame) and permanently holds ~1.4 MB in `static ANALYSIS_KEY_PROBES`. A single 2048-point FFT is ~8× faster with zero permanent 1.4 MB table.
- [-] **Avoid redundant chromagram pass and `exp`/`ln` round-trips in `chords.rs`** (`HIGH`)
  - **Not done:** the logarithms take a few milliseconds of an analysis of several seconds, and one shared chromagram could show another key than the library.
  - **Location:** `crates/audio-engine/src/analysis/chords.rs:178-186, 273, 357-359, 454-467`
  - **Fix:** Pass log-softmax emissions directly into `viterbi` (eliminates `109 × num_beats` `exp`/`ln` pairs); replace `rms_sorted` full sort with `chroma::median`; reuse `StftChroma` in `analyze_track_chords_and_grid` instead of running `detect_key_from_samples` + `StftChroma::compute` separately.
- [x] **Prevent truncated timeout cache poisoning in transcription** (`MEDIUM`)
  - **Done:** without `swap_remove`, which could reorder notes with the same onset.
  - **Partly done:** decoding is complete or an error now; note-name clean-up in Phase 2.
  - **Location:** `crates/audio-engine/src/analysis/transcription.rs:17-20, 73-93, 134-155, 333-335`
  - **Fix:** Switch `analyze_track_transcription` from `decode_snippet_for_analysis` to `decode_complete_for_analysis`; reuse `super::CHROMATIC_NOTES` and `ANALYSIS_SAMPLE_RATE as f64`; use `swap_remove` on `active_notes`/`still_active` (sorted later at line 160).
- [x] **Explicit `AnalysisError::Timeout` mapping & decode helper deduplication** (`MEDIUM`)
  - **Partly done:** timeouts are reported; the decode helpers are merged in Phase 2.
  - **Location:** `crates/audio-engine/src/analysis/decode.rs:312-391, 418-420`, `crates/audio-engine/src/analysis/replaygain.rs:111`
  - **Fix:** Return `AnalysisError::Timeout(...)` explicitly in `decode_stereo_for_stems` and `analyze_track_replaygain` (instead of `.into()` → `AnalysisError::Pipeline`). Merge `decode_complete_for_analysis` and `decode_mono_22k` with a `strict_timeout: bool` parameter.
- [x] **Reduce peak RAM by ~127 MB in `separate_stem_project`** (`MEDIUM`)
  - **Done:** one drum piece in memory at a time.
  - **Location:** `crates/audio-engine/src/stem_separator/project.rs:116-129`
  - **Fix:** Compute `cymbals`, accumulate into `pieces_sum`, write to disk, and drop `cymbals` before computing `toms` (preserves addition order `kick + snare + hihat + cymbals + toms`).
- [ ] **HPSS & `Fade::apply` fast paths** (`MEDIUM`)
  - **Partly done:** median done. The fade computes its gain only during a crossfade (by estimate far below 1% of a core), so real-time code stays as it is; parallel HPSS is a separate design decision.
  - **Location:** `crates/audio-engine/src/hpss.rs:36-49`, `crates/audio-engine/src/pipeline/envelope.rs:34-63`
  - **Fix:** Use `f32::total_cmp` in `quick_median` (and evaluate `std::thread::scope` parallelism across frame chunks with `R_TIME` halos). In `Fade::apply`, use `rt::process_f32_in_place` with a stereo fast path and step gain via complex rotation or 32-frame linear sub-blocks to eliminate per-frame `sin`/`cos` calls.
- [-] **`sound-embed` allocation reductions** (`LOW–MEDIUM`)
  - **Not done:** one small allocation next to a model run, and a tokenizer that only sees one short search text.
  - **Location:** `crates/sound-embed/src/tokenizer.rs:111-117`, `frontend.rs:123-135`
  - **Fix:** Key `merges` lookup without cloning `(pair[0].clone(), pair[1].clone())` per pair per pass; avoid allocating a 1.92 MB `padded` `Vec<f32>` in `MelFrontend::log_mel`.

### 1.4 Pipeline Correctness, Deduplication & Cleanup

- [x] **Prevent orphaned GStreamer elements on partial stem load failure** (`HIGH`)
  - **Location:** `crates/audio-engine/src/pipeline/stems.rs:10-67, 92-147`
  - **Fix:** Guard `audiomixer`, `gain_el`, and each branch's elements with a rollback guard that removes/discards created elements if any step returns `Err` before committing to `inner.source.stem_mixer_elements`.
- [x] **Acquire `source_lock` in `mark_errored`** (`HIGH`)
  - **Done:** and compare the source generation, otherwise the wait could end by stopping the new track.
  - **Location:** `crates/audio-engine/src/pipeline/bus/eos.rs:159-176`
  - **Fix:** Take `let _source_guard = self.source_lock.lock_safe();` before resetting state and calling `close_output` so concurrent loads/restarts cannot race with bus error teardown.
- [x] **Fix deferred `freeverb` unlink parking & split `pipeline/dsp.rs` (485 lines)** (`HIGH` / `LOW–MEDIUM`)
  - **Done:** split only (`pipeline/reverb.rs`). The parking change was dropped: after a timeout the element may still be linked, and parking it would stop the sound.
  - **Location:** `crates/audio-engine/src/pipeline/dsp.rs:209-225`
  - **Fix:** Ensure `freeverb` is parked (`set_locked_state(true); set_state(Null)`) even when the 20 ms paused unlink wait times out, and extract reverb relinking into `crates/audio-engine/src/pipeline/reverb.rs` (reduces `dsp.rs` to ~315 lines).
- [ ] **Deduplicate GStreamer caps queries in `status_snapshot`** (`MEDIUM`)
  - **Partly done:** one query per snapshot; no dirty flag, because a missed update would leave the wrong dither running.
  - **Location:** `crates/audio-engine/src/pipeline/snapshot.rs:65-88, 118-161, 190-195`
  - **Fix:** Fetch `(decoded_info, output_caps)` once inside `status_snapshot` and pass both into `signal_path` and `audio_path`; guard `refresh_dither` with a dirty flag/generation counter.
- [x] **Deduplication & dead code cleanup** (`MEDIUM` / `LOW`)
  - Extract `crate::fft::hann_window(len: usize) -> Vec<f32>` (replaces 4 copies in `hpss.rs`, `analysis/chroma.rs`, `analysis/waveform.rs`, `analysis/file_report/spectrogram.rs`).
  - Extract `SoundTouchProcessor::retrieve_available` (`crates/dsp-soundtouch/src/processor.rs:145-163, 205-223`).
  - Reuse `inner.apply_equalizer_bands()` in `pipeline/equalizer.rs:41-48`; delete stray comment at lines 264–266.
  - Consolidate `AudioEngine::current_queue_item` → `current_item` and delete unused `move_in_queue` (and evaluate removing test-only `remove_from_queue`) in `pipeline/queue_ops.rs`.
  - Delete dead `WaveformAccumulator` (`analysis/waveform.rs:62-113`, `lib.rs:31`, test in `tests/it/decode_and_waveform_test.rs`) and dead `rt::map_stereo_frames_in_place` (`rt.rs:74-90`, test in `tests/it/rt_helpers_test.rs`); update `crates/AGENTS.md:31,34`.
  - Remove duplicate `SwitchContext` build (`pipeline/track_switch.rs:156-171`), redundant path checks in `transcoder/mod.rs:83-100` vs `155-195`, redundant `set_engine` in `transcoder/effects.rs:46`, and dead `let _models_dir` in `model_manager.rs:245`.
  - Translate remaining Polish comments in `crates/dsp-api/src/lib.rs:174, 270, 281` and `crates/audio-engine/src/analysis/mod.rs:90-91`.
  - Update misleading R3/formant capability description in `crates/dsp-api/src/lib.rs:128-130` to match `crates/dsp-rubberband/src/processor.rs:151-163` (R2 / no formant flag).

---

## Phase 2: Providers, Domain, Storage, Library & Metadata Crates

**Crates:** `crates/providers`, `crates/domain`, `crates/storage`, `crates/library`, `crates/metadata`, `crates/downloads`, `crates/lyrics-text`, `crates/desktop-integration`

### 2.1 Providers & YouTube Cache (`crates/providers`)

- [x] **Fix complete YouTube disk cache bypass after 3 primary failures** (`CRITICAL`)
  - **Location:** `crates/providers/src/youtube/streams.rs:94-120`
  - **Issue:** `if !use_fallback_client` skips 100% of `resolve_cached_local_stream` disk cache lookups once `primary_client_failures >= 3` or for any track in `fallback_clients`, causing unnecessary `yt-dlp` re-downloads. `invalidate_stream` already removes bad files from disk.
  - **Fix:** Remove the `if !use_fallback_client` guard around the disk-cache lookup and add a test confirming cached files are served when `primary_client_disabled()` is true.
- [x] **Rate-limit HTTP retries in `ProviderHttp::send`** (`MEDIUM`)
  - **Location:** `crates/providers/src/shared.rs:42-50`
  - **Fix:** Call `metadata::http::send_with_retry_paced(request, limiter)` when `self.rate_limiter` is `Some(limiter)`.
- [x] **Optimize YouTube disk cache syscalls & temp-file safety** (`MEDIUM`)
  - **Done:** Removing a broken download still lists the folder on purpose: it must also find partial and sidecar files, whose names are not known.
  - **Location:** `crates/providers/src/youtube/cache.rs:141-150, 161-184, 206-218, 241-263, 322-338, 349-364, 376-398, 429-437`
  - **Fix:** Replace `path.is_file()` + `entry.metadata()` (2 `stat()`s) with a single `entry.metadata()` + `meta.is_file()`; probe known extensions directly in `find_cached_audio_file` and `remove_cached_audio_files` instead of scanning the full directory with `read_dir`; use PID+atomic sequence temp filenames in `write_sidecar_meta`; deduplicate LRU pruning (`prune_audio_cache_to_budget` vs `prune_files_to_budget`).
- [x] **Parallelize Subsonic search & deduplicate provider helpers** (`MEDIUM` / `LOW`)
  - **Location:** `crates/providers/src/subsonic/mod.rs:94-106, 136-162`, `crates/providers/src/jellyfin/mod.rs:91-103`, `crates/providers/src/browse_cache.rs:73-84`
  - **Fix:** `tokio::join!` `search3.view` and `getPlaylists.view` when `kind.is_none()`. Extract shared `auth_status` helper and FNV-1a 64-bit hash helper.

### 2.2 Domain & Storage Hot Paths (`crates/domain`, `crates/storage`)

- [x] **Avoid unconditionally indexing 50k tracks in `link_to_library`** (`HIGH`)
  - **Location:** `crates/domain/src/credits.rs:188-261`, `crates/storage/src/credits.rs:51-68`
  - **Fix:** Early-return empty `LinkedCredits` when both `credits.people` and `credits.connections` are empty. Precompute `wanted_people` and `wanted_titles` `HashSet`s; only insert matching keys into `by_name` and only compute `title_key` / `name_keys` for connection checks when needed.
- [x] **Eliminate O(N log N) allocations & 12× constant NFKC normalization in smart playlists** (`HIGH`)
  - **Location:** `crates/domain/src/smart_playlist.rs:248-382`, `crates/domain/src/genre.rs:66-86`
  - **Fix:** Store compile-time pre-normalized `&str` keys for `NOT_GENRES` and `ALIASES` in `genre.rs`. Compile `SmartRules` into pre-parsed/pre-normalized `CompiledRule`s once in `SmartRules::select`, and use `sort_by_cached_key` for `Title`/`Artist` (preserving exact missing-last, descending, and tie-breaking semantics).
- [-] **Make SQLite `smart_playlists` prefilter index-friendly** (`HIGH`)
  - **Not done:** covered by the large-library work (6388ea50).
  - **Location:** `crates/storage/src/smart_playlists.rs:71-98, 216-229`
  - **Fix:** Emit bare `play_count` / `rating` instead of `COALESCE(..., 0)` when the lower bound satisfies `from - 0.5 > 0.0` (so `idx_tracks_play_count` / `idx_tracks_rating` are usable while `NULL` semantics remain identical). Keep SQL `ORDER BY` to preserve library-order tie-breaking. Add a parameter-bound prefilter for `SmartRule::Format(TextTest::Is(v))` with `COLLATE NOCASE`.
- [-] **Eliminate duplicate scans in `query_library_tracks`** (`HIGH`)
  - **Not done:** covered by the large-library work (6388ea50).
  - **Location:** `crates/storage/src/library_query/mod.rs:178-331`, `builder.rs:31-58`
  - **Fix:** Fetch `SELECT DISTINCT initial_key FROM tracks WHERE initial_key IS NOT NULL` at most once per `resolve_scope` call (and consider a partial index `WHERE initial_key IS NOT NULL`). Combine `library_summary()` + count/duration/size totals into a single covering query on unfiltered loads. Avoid rebuilding `where_sql` / re-evaluating `hide_duplicates` `GROUP BY` up to 4× per call.
- [x] **Replace 6+ full-history `play_events` scans in `get_recap`** (`HIGH`)
  - **Done:** New tracks and milestones no longer read the whole history. The new-artists query stays: uncredited songs use the raw tag, so no index can answer it.
  - **Location:** `crates/storage/src/recap/totals.rs:70-98`, `crates/storage/src/recap/library_mix.rs:75-125`
  - **Fix:** Rewrite `new_tracks` and `new_artists` to inspect only distinct tracks/artists played in `[from, to)` using `NOT EXISTS (... AND prev.started_at < ?1)` (leveraging `idx_play_events_track(track_id, started_at)`). Rewrite `recap_milestones` using a prior `COUNT(*)` (`base`) + `LIMIT 1 OFFSET (milestone - base - 1)` only for milestones inside `(base, base + in_range]`.
- [x] **Stop unbounded eviction-timer task spawning in `SoundCache`** (`MEDIUM`)
  - **Location:** `crates/storage/src/embeddings.rs:66-78, 158-186`
  - **Fix:** Track `eviction_scheduled: bool` (or store/abort an `AbortHandle`) so repeated `sound_matrix()` calls do not pile up sleeping 5-minute Tokio tasks.
- [x] **Wrap `mark_tracks_source` in a transaction** (`MEDIUM`)
  - **Location:** `crates/storage/src/library/edit.rs:199-225`
  - **Fix:** Execute all chunked `UPDATE`s inside a single SQLite transaction.
- [-] **Fix quadratic artist/album reconciliation** (`MEDIUM`)
  - **Not done:** covered by the artist grouping work (cc052af5).
  - **Location:** `crates/domain/src/artist_credit.rs:138-151, 205-209, 228-244, 269-287`, `crates/domain/src/album_grouping.rs:84-90`, `crates/storage/src/library_reconcile/{artists.rs:31-41,313, albums.rs:48-70}`
  - **Fix:** Reuse precomputed `artist_match_key` in `parse_artists_plan`; track `id -> name` in `reconcile_artists` instead of O(A²) `by_name.retain(...)`; replace O(M²) `Vec::find` with `HashMap` in `pick_display_name` and `resolve_album_artist`; split `&str` slices in-place in `split_credits` and iterate bytes for ASCII `collapse_long_vowels`; compute `album_title_key` once per track in `compute_album_diffs`.
- [x] **Consolidate duplicated URI/percent-coding & Fisher-Yates helpers** (`LOW–MEDIUM`)
  - **Done:** In `domain::percent` and `domain::fnv`. Malformed `%` sequences are now rejected everywhere, and the raw text is used instead.
  - **Locations:**
    - 4× percent-decoders: `domain/src/autoeq.rs:101-116`, `storage/src/library/path_lookup.rs:23-39`, `desktop-integration/src/media_controls/windows.rs:345-360`, `providers/src/model.rs:320-339`.
    - 2× percent-encoders: `metadata/src/text.rs:133-147`, `providers/src/model.rs:307-317` (use hex lookup table instead of per-byte `format!`).
    - 2× `file://` decoders: `storage/src/library/path_lookup.rs:11-21`, `desktop-integration/src/media_controls/windows.rs:334-343`.
    - Inline Fisher-Yates in `domain/src/queue/cleanup.rs:211-215` → reuse `SplitMix64::shuffle`.
  - **Fix:** Centralize URI percent-coding and `file://` decoding in `crates/domain/src/paths.rs` (or `crates/domain/src/uri.rs`).
- [-] **Add missing index for `discord_cover_lookups(expires_at)`** (`LOW`)
  - **Not done:** a tiny table, not worth a migration.
  - **Location:** `crates/storage/src/cover_lookup.rs:162-165` + versioned migration in `crates/storage/src/schema.rs` (bump `user_version` + test in `schema_migrations_test.rs`).

### 2.3 Library Scanner, Refresh, Metadata, Downloads & Lyrics-Text

- [x] **Batch library relink & duplicate merge into one transaction** (`HIGH`)
  - **Done:** Merges are saved 100 at a time, so progress and the cancel button keep working.
  - **Location:** `crates/library/src/refresh/relink.rs:65-156`, `crates/library/src/refresh/mod.rs:150-169`
  - **Fix:** Add `Database::merge_tracks_batch(&[(i64, Vec<i64>, Vec<String>)])` in `crates/storage` running in one transaction with one `sounds.clear()` at the end. Reuse `present_buckets` when `rows` didn't change, and throttle `relink_missing` progress by `CHECK_PROGRESS_EVERY`.
- [-] **Reduce scanner contention, double passes & Windows prefix mismatch** (`MEDIUM`)
  - **Not done:** Belongs to the library scaling work.
  - **Location:** `crates/library/src/cover_finder.rs:76-104, 114-154, 183-185`, `crates/library/src/scanner.rs:207-250`, `crates/library/src/scan_paths.rs:28-35, 114-118`
  - **Fix:** Fast-path `dir_album_hint.read()` before `write()` in `record_dir_album`; cache `home_dir_canonical()` in `OnceLock`; wrap `track_dir.canonicalize()` in `strip_verbatim_prefix` (Windows fix); use `eq_ignore_ascii_case` in `find_cover_in_dir`; merge the two `walk.files` passes in `scanner.rs`; use single `fs::metadata()` in `scan_paths.rs` and skip `db.aliases_among(&[])`.
- [x] **Metadata HTTP retry consistency, concurrency & deduplication** (`MEDIUM`)
  - **Done:** Scrobbles are never repeated: a retry after a timeout could count a play twice.
  - **Location:** `crates/metadata/src/{cover_io.rs, cover_archive/mod.rs, cover_archive/stores.rs, listenbrainz.rs, lastfm.rs, acoustid.rs, musicbrainz.rs, musicbrainz_credits.rs}`, `crates/downloads/src/{lib.rs, manager.rs, provider.rs}`
  - **Fix:**
    - `cover_io.rs`: use `tokio::fs::try_exists` instead of sync `Path::exists()`; use PID+atomic sequence `.tmp` names with cleanup on error; route downloads through `http::send_with_retry`.
    - `cover_archive/stores.rs`: deduplicate `query_deezer` / `query_itunes` via `get_json`; `tokio::join!` independent iTunes + Deezer song lookups in `find_song_cover`.
    - `cover_archive/mod.rs:326-362`: score each newly fetched rung once instead of re-scoring accumulated candidates.
    - `listenbrainz.rs:136-253`: merge `submit_playing_now` and `submit_listen` and route through `http::send_with_retry`.
    - `lastfm.rs:13-22, 162, 228`: check `res.status().is_success()` before `res.json().await`; route through `http::send_with_retry`; use `hex::encode` in `md5_hex`.
    - `acoustid.rs:229-265, 335-341`: deduplicate with a `HashSet` (fixes surviving non-adjacent equal-score duplicates) and share the artist-joining helper.
    - `musicbrainz.rs:297-313` vs `musicbrainz_credits.rs:112-119`: share artist-credit joining helper.
    - `downloads/src/`: populate `DownloadJob.actual_sha256` from `calculated_sha256` or remove the dead field.
- [x] **Avoid double `reading(morpheme)` call in `lyrics-text`** (`LOW`)
  - **Done:** The furigana backtracking stays, lyric lines are short.
  - **Location:** `crates/lyrics-text/src/words.rs:205-217` (and memoize/avoid backtracking `String` allocs in `furigana.rs:67-97`).

### 2.4 Oversized Crate Modules (>450 LOC — Optional Follow-Up Splits)

- [x] `crates/providers/src/subsonic/parser.rs` (487 lines) → `parser/{items,browse,details}.rs`
- [x] `crates/library/src/scanner.rs` (478 lines) → extract `types.rs`, `reconcile.rs`/`stale.rs`
  - **Done:** split into mod/save/types
- [x] `crates/storage/src/library_query/mod.rs` (475 lines) → extract `groups.rs`, `keys.rs`
- [x] `crates/domain/src/dynamics.rs` (475 lines) → split by processor (`compressor`, `saturator`, `limiter`, `presets`)
- [x] `crates/providers/src/youtube/ytdlp.rs` (473 lines) → extract `ytdlp_meta.rs`

---

## Phase 3: Tauri Desktop Host (`src-tauri/src/`)

### 3.1 Critical Correctness & Security Fixes

- [x] **Fix Song Radio `"radio-"` prefix collision** (`CRITICAL`)
  - **Done:** `QueueItem::is_radio_station` in `domain`.
  - **Location:** `src-tauri/src/setup/autoplay.rs:224,237`, `src-tauri/src/commands/playback/status.rs:17-25`
  - **Issue:** Local Song Radio tracks get ID prefix `"radio-{track_id}-..."`, causing `is_live_stream`, `after_track_switch`, `build_session_snapshot`, and frontend UI to treat them as live internet radio streams (locking `state.radio` every 20 Hz tick and treating file tags as ICY metadata).
  - **Fix:** Change Song Radio prefix to `"song-radio"` in `autoplay.rs` and tighten `is_live_stream` so `"radio-"` only matches when `item.track_id.is_none()`. Add a unit test covering both cases.
- [x] **Fix `get_lyrics` Path Contract violation** (`CRITICAL`)
  - **Done:** lyrics that sit only beside the link itself are still found.
  - **Location:** `src-tauri/src/commands/metadata/lyrics.rs:46-57`
  - **Issue:** Calls `paths::ensure_readable(...)` and discards the returned symlink-resolved `PathBuf`, returning the original un-canonicalized path.
  - **Fix:** Bind `let resolved = super::super::paths::ensure_readable(...).ok()?;` and return `Some(resolved.to_string_lossy().into_owned())`.
- [x] **Validate base64 encoded length before decoding** (`HIGH`)
  - **Done:** `commands/uploads.rs`.
  - **Location:** `src-tauri/src/commands/metadata/covers/apply.rs:197-211`, `src-tauri/src/commands/themes.rs:206-211`
  - **Issue:** Decodes unbounded base64 strings into `Vec<u8>` *before* checking the 25 MB / 100 MB limit (unlike `commands/recap.rs:89`).
  - **Fix:** Check `raw.len() <= (max_bytes / 3) * 4 + 4` before calling `STANDARD.decode(...)`.
- [x] **Deduplicate `fetch_and_apply_cover` into `finalize_applied_album_cover`** (`HIGH`)
  - **Location:** `src-tauri/src/commands/metadata/covers/fetch.rs:19-53` vs `apply.rs:35-75`
  - **Issue:** Duplicate logic omits `state.db.delete_discord_cover_lookups(album_id).await`, leaving stale Discord cover lookups in SQLite.
  - **Fix:** Delegate to `finalize_applied_album_cover(...)`.

### 3.2 20 Hz Playback Ticker & Media Protocol Optimization

- [-] **Add `radio_active: AtomicBool` fast-path to `clear_radio_state`** (`HIGH`)
  - **Not done:** one uncontended lock 20 times a second.
  - **Location:** `src-tauri/src/commands/playback/mod.rs:63-65`, `status.rs:203-205`
  - **Fix:** Track `radio_active: AtomicBool` so ~99% of ticks skip locking `state.radio` entirely.
- [x] **Short-circuit `record_listening` before `wall_clock()` / `playback_sample()`** (`HIGH`)
  - **Location:** `src-tauri/src/setup/playback_ticker.rs:101, 331-385`
  - **Fix:** Check `state.settings.listening_history.load(Ordering::Relaxed)` first (flush `LISTENING` only once on enabled→disabled transition). Also fix raw `TICK_IN_PROGRESS.lock()` (line 101) → `lock_safe()`.
- [x] **Deduplicate `WaybarExport::on_tick` before building `WaybarStatus`** (`MEDIUM`)
  - **Done:** an unchanged status is not written again, except every 10 s in case the file was removed.
  - **Location:** `src-tauri/src/commands/playback/status.rs:105-111`
  - **Fix:** Compare `(state, track_id, pos_sec, dur_sec, vol_pct)` (plus title/artist) before allocating 7 `String`s and waking the `auralune-waybar` thread every 500 ms while idle.
- [x] **Offload `SilenceTrimmer` seek/skip from the ticker thread** (`MEDIUM`)
  - **Location:** `src-tauri/src/setup/silence_trim.rs:113-135`
  - **Fix:** Dispatch `seek_internal` / `skip_to_track_end_internal` onto `state.rt.spawn_blocking` guarded by an in-flight `AtomicBool` so slow fades/seeks never stall the ticker or `stop_playback_ticker()`.
- [x] **Fix permanent folder-cover thumbnail cache miss** (`HIGH`)
  - **Done:** keyed by the song's and its folder's modification time, so a new cover image is noticed.
  - **Location:** `src-tauri/src/media_cache/thumbnail.rs:121-162`, `media_cache/mod.rs:56-81`
  - **Issue:** Folder-cover fallback writes under the folder image's hash instead of `audio_path`'s `disk_path`, so `locate_audio` misses on every request and re-opens the audio file with `lofty` every time.
  - **Fix:** Maintain a bounded in-memory `(resolved_audio_path, mtime, edge) -> folder_cover_path` map checked on miss (validating via `locate_file`).
- [x] **Optimize `auralune-media` protocol responses** (`MEDIUM`)
  - **Done:** without the path cache: one primary-key query per 2 MB is not worth it.
  - **Location:** `src-tauri/src/media_protocol/{mod.rs:192-212, covers.rs:120-136, range.rs:188-239}`
  - **Fix:** Add `ETag` / `If-None-Match` → `304 Not Modified` to `serve_media_file`; add a single joined `get_track_cover_source(track_id)` SQL query in `crates/storage`; add a small bounded `track_id -> (PathBuf, mtime)` cache for 2 MB `TrackAudio` range chunk streaming.

### 3.3 Blocking Contract, Lock Hygiene, N+1 Queries & Architecture

- [x] **Move blocking engine/FS/CPU calls off the 4-thread Tokio pool** (`HIGH`)
  - **Done:** getters that only copy a value stay as they are.
  - **Locations:**
    - `commands/stems/models.rs:187-189, 269-280, 301, 309-325` (`list_model_packs`, `set_stem_mixer_state`, `get_stem_mixer_state`, `load_track_stems`)
    - `commands/stems/projects/playback.rs:38-45, 72, 84-99, 106-136` (`load_stem_project`, `restore_original_track`, `apply_stem_project_mix`, `get_stem_project_live_mix`)
    - `commands/health.rs:225, 246-252` (`get_audio_system_health`)
    - `commands/updates.rs:80, 122` (`perform_check`, `get_cached_update_info`)
    - `commands/credits.rs:61-66` (`link_to_library`)
    - `commands/metadata/covers/mod.rs:69` (`engine_local_track_path`)
    - `commands/playback/mod.rs:126`, `desktop_sync/mod.rs:85`, `desktop_sync/mpris.rs:188-276`
    - `commands/ytdlp_downloads/manager/mod.rs:137-153, 334-336` (also drop `self.jobs` mutex *before* `emit_progress`)
    - `commands/queue/edit.rs:160`, `commands/integrations/search/cache_meta/enrichment.rs:167`
  - **Fix:** Route blocking calls through `spawn_blocking` (or `state.run_in_order` for rapid setters).
- [x] **Standardize `AppState::run_in_order` & stop serializing pure getters behind `command_turn`** (`MEDIUM`)
  - **Done:** the getters stay in `command_turn`: outside it, a view opened right after a change could read the old value.
  - **Locations:** `commands/dsp/params.rs` (`set_pitch`, `set_tempo`, `set_rate`, `set_reverb_params`), `commands/dsp/equalizer.rs` (`set_preamp`), `commands/queue/edit.rs` (`add_items_to_queue`, `remove_queue_items`, `move_queue_items`, `move_shuffle_items`, `cleanup_queue`, `clear_queue`, `restore_queue_items`) → use `run_in_order`.
  - Free pure read-only getters (`get_audio_buffer_duration_ms`, `get_dsp_block_size`, `get_parametric_eq_state`, `get_dynamics_state`) from `command_turn`.
- [x] **Fix N+1 / full-table DB queries & unbounded provider enrichment fan-out** (`MEDIUM–HIGH`)
  - **Done:** without two parts. `record_provider_covers` still runs first, else queue rows could stay without a cover. Skipping analysed tracks and cancelling the ReplayGain scan would change the feature.
  - `commands/renamer.rs:99-213`: batch-fetch via `get_tracks_with_album_by_ids`.
  - `commands/playback/transport.rs:36-39`: batch-fetch via `get_tracks_with_album_by_paths`.
  - `commands/playlists/files.rs:38-48`: fetch single playlist name instead of `list_playlists()`.
  - `commands/metadata/lyrics.rs:121-130`: add targeted `list_stem_projects_for_track(track_id)` in `storage`.
  - `commands/library.rs:148-150` + `library_refresh.rs:381-392`: add `remember_scan_roots(&db, paths)` for one DB read/write cycle.
  - `commands/integrations/search/cache_meta/enrichment.rs` & `commands.rs:73-88`: add single-flight dedup for `spawn_async_track_enrichment` and release `track_meta.read_safe()` *before* spawning.
  - `commands/integrations/search/play.rs:90`: stop awaiting `record_provider_covers` across all tracks before calling `engine.set_queue`.
  - `commands/dsp/replaygain.rs:90-146`: skip already-analyzed tracks, add cancellation/progress, and call Windows handle release before tag writes.
  - `setup/sound_profiles.rs:315-366` & `commands/sound_profiles.rs:26-51, 88-99`: eliminate duplicate `current_device` (`pactl`) calls per click.
- [x] **Eliminate `#[cfg(target_os)]` outside `platform/` & deduplicate host boilerplate** (`MEDIUM` / `LOW`)
  - **Done:** without the `CoverVersions` batch lock, which nothing contends for.
  - Move `is_flatpak()` from `setup/sandbox.rs` into `platform/env/{linux,windows}.rs`; implement `media_origin()` in `media_protocol/mod.rs` using `platform::TargetOs::CURRENT`.
  - Extract shared `run_scan_job` helper in `commands/library.rs` (eliminates ~45 duplicated lines between `scan_library` and `scan_paths`).
  - Batch `CoverVersions` read-lock acquisition in `commands/library.rs:196-201, 352-356` and `commands/playlists/tracks.rs:8-13`.
  - Deduplicate `TrackRecord → QueueItem` construction (6 sites), Unix timestamp helpers (8+ sites), and redundant manual `JoinError` mapping (~14 sites — `CommandError` implements `From<JoinError>`).
- [x] **Split oversized host files (>450 LOC)** (`LOW–MEDIUM`)
  - `src-tauri/src/commands/waveform.rs` (570 lines) → `commands/waveform/{mod,cache,compute}.rs`.
  - `src-tauri/src/commands/playback/desktop_sync/discord_covers.rs` (525 lines).
  - `src-tauri/src/commands/library_refresh.rs` (468 lines).

---

## Phase 4: React Frontend (`src/`)

### 4.1 Critical O(T × A) & O(N) Lookups

- [x] **Replace O(T × A) `albums.find(...)` inside `buildQueueItems`** (`CRITICAL`)
  - **Done:** already fixed in 73393423.
  - **Location:** `src/hooks/useLibraryPlaybackActions.ts:111, 130-143`
  - **Issue:** Clicking a track in a 20k-track × 2k-album library runs 40M synchronous iterations before calling `set_queue`.
  - **Fix:** Pass `albumById` from `useLibraryData` (or build a `Map` once) and use `albumById.get(...)`.
- [x] **Deduplicate `QueueItem` factory & use `albumById` in `useQueueAdditions`** (`MEDIUM`)
  - **Done:** `utils/queueItem.ts`; `albumsById` keeps one index per album list.
  - **Location:** `src/hooks/playbackQueue/useQueueAdditions.ts:122-186`
  - **Fix:** Extract one helper covering all 3 duplicated blocks and read from `albumById`.
- [x] **Reuse existing `trackById` / `trackByPath` / `albumById` Maps** (`MEDIUM`)
  - **Done:** `utils/albumLookup.ts` builds each album index once per list. The track maps of the queue panels hold different tracks, so they stay.
  - **Locations:** `src/hooks/useCurrentTrackInfo.ts:61-77, 158-159`, `src/views/player/PlayerView.tsx:227`, `src/views/player/bigscreen/BigScreenQueuePanel.tsx:40`, `src/components/modals/HarmonicSuggesterHost.tsx:50-51`, `src/views/player/sections/PlayerDeck.tsx:35-41`.
- [x] **Skip no-op array allocation on `play-recorded`** (`LOW–MEDIUM`)
  - **Location:** `src/hooks/usePlaybackStatusSync.ts:118-124`
  - **Fix:** Check `prev.some((t) => t.id === payload.track_id)` before calling `prev.map(...)`.

### 4.2 Eliminate 20 Hz React Re-Render Storms

- [x] **Imperative `livePlayback` subscription for `WaveformCanvas`** (`HIGH`)
  - **Done:** the `rgba` shadow stays: `shadow-lg` looks different.
  - **Location:** `src/views/player/sections/PlayerProgressSection.tsx:40, 81-83`, `src/components/player/WaveformCanvas.tsx:82, 154-168, 332-354, 452-476, 498-500`
  - **Fix:** Add opt-in `followLivePlayback?: boolean` prop to `WaveformCanvas` (default `false` for existing callers/tests). When enabled, subscribe imperatively to `livePlayback` to sync `WaveformClock`, invalidate the canvas, and update hover tooltips with zero React renders at 20 Hz. Update ARIA attributes at 1 Hz via `useLiveSelector`, wrap `WaveformCanvas` in `React.memo`, memoize seek callbacks in `PlayerProgressSection`, and replace raw `rgba(0,0,0,0.4)` `boxShadow` with Tailwind `shadow-lg`.
- [x] **Push top-level `useLivePositionMs` into leaf components / coarse selectors** (`HIGH`)
  - **Done:** `ChordChart` got live leaf components as well.
  - `src/components/modals/StemProjectStudioModal.tsx:48` → move into `StemStudioTransport`.
  - `src/components/modals/TrackBookmarksModal.tsx:39` → move into `<LivePositionBadge />` and read `currentPositionMs()` in handlers.
  - `src/components/modals/LoopEditorModal.tsx:45` → move into `<CurrentPositionReadout />` and read `currentPositionMs()` in handlers.
  - `src/components/player/ChordTimelineView.tsx:61, 135` → switch to `useLiveSelector` returning only the active chord index (mirroring `BigScreenChord.tsx:34`).

### 4.3 Context Stability & Volatile State Isolation

- [ ] **Stabilize `ActionsContext` callbacks (stop cascading invalidations)** (`HIGH`)
  - **Partly done:** all but `useLibraryData` and `useLibraryQueryState`, which the library sessions own.
  - `src/hooks/useLibraryData.ts:84-99, 219`: read `tracks` via `tracksRef` inside `ensureFullTracksLoaded` (stops `LibraryActionsContext` + `DspActionsContext` churn on every track mutation).
  - `src/hooks/useLibraryQueryState.ts:236-337`: wrap `setTrackPageNumber`, `buildCurrentTrackQuery`, `fetchListedTracks` in `useStableCallback`.
  - `src/hooks/useMusicBrainzManager.ts:157, 189`: wrap `handleFetchCurrentTrackCover`, `handleUploadCustomCoverDirect` in `useStableCallback`.
  - `src/hooks/useShellDomain.ts:66-75`: wrap `handleToggleLyrics`, `handleShowQueue` in `useStableCallback`.
  - `src/hooks/useSleepTimer.ts:35-53`: read `latestRef.current.filePath` instead of depending on `filePath`.
  - `src/hooks/dsp/useDspPitchTempo.ts:42-118`: wrap pitch/tempo/rate handlers in `useStableCallback`.
- [x] **Isolate volatile state from broad domain `StateContext`s** (`HIGH`)
  - **Done:** `src/state/volatileStores.ts`. Only the hosts that show the values subscribe, so the props below them did not change.
  - Move `toasts` out of `ShellProvider` (`src/contexts/AppProviders.tsx:142`) into a dedicated store/context consumed solely by `NotificationsHost`.
  - Move 1 Hz `sleepTimerRemainingSec` out of `PlaybackStateContext` (`usePlaybackDomain.ts:121, 154`) into `src/state/sleepTimerStore.ts` (`useSyncExternalStore`) so `PlayerDisplay` and `PlayerFaceplate` stop ticking every second.
  - Move volatile `downloadsManager` progress ticks out of `LibraryStateContext` (`useLibraryDomain.ts:103, 123`).

### 4.4 Modals, Virtualization, Suspense, Waterfalls & Bug Fixes

- [x] **Isolate Suspense boundaries in `AppModalsContainer`** (`MEDIUM`)
  - **Location:** `src/components/modals/AppModalsContainer.tsx:49-82`
  - **Fix:** Move `<MenuActionHosts />` outside `<React.Suspense>` and wrap each conditional lazy modal in its own `<React.Suspense fallback={null}>` slot so opening one lazy modal never unmounts other visible modals or detaches window listeners.
- [x] **Lazy-load non-default tabs in `MusicAnalysisModal`** (`MEDIUM`)
  - **Location:** `src/components/modals/MusicAnalysisModal.tsx:12-17`
  - **Fix:** `React.lazy()` `ChordTimelineView`, `PianoRollView`, `StemMixerModal`, `StemProjectsLibraryView`, and `ModelManagerModal`.
- [x] **Stop spurious `preview_rename_tracks` IPC & virtualize large modal lists** (`HIGH`)
  - **Done:** the renamer list has at most 500 rows (one library page), so it is not virtualized. The duplicate finder mounts its groups in steps with `useProgressiveCount`, because their heights differ.
  - `src/components/modals/hosts/libraryModalHosts.tsx:201` + `FileRenamerModal.tsx:64-93, 219-279`: memoize `tracks` prop, memoize rename counts, virtualize preview list with `useVirtualScroll`.
  - `src/components/modals/HarmonicSuggesterModal.tsx:190-222, 269-276`: split expensive harmonic scoring `useMemo` from text search/toggles; replace full-library `<Select>` with searchable/capped picker.
  - `src/components/modals/DuplicateFinderModal.tsx:12-26, 158-232`: reuse `TrackRecord` instead of duplicate `TrackRecordDto`, key by `group.key` instead of `idx`, and virtualize list.
- [x] **Parallelize IPC waterfalls & optimize canvas/pop-out window** (`MEDIUM`)
  - `src/hooks/useThemeManager.ts:185-191`: `Promise.all([get_active_theme, list_themes, get_app_icon_style])`.
  - `src/components/modals/StemProjectStudioModal.tsx:93-99`: `Promise.all([get_stem_project, get_stem_project_mixes])`.
  - `src/components/player/ambienceScenes/meteorShower.ts:79-92`: cache local-space linear gradient instead of calling `ctx.createLinearGradient` per meteor per frame.
  - `src/views/downloads/DownloadsWindow.tsx:32-56`: memoize callback props passed to `useDownloadsManager`.
- [ ] **Fix frontend bugs** (`MEDIUM`)
  - **Partly done:** all but `activateFirstTrack` in `useLibraryData`, which the library sessions own.
  - `src/components/modals/SleepTimerModal.tsx:62-75`: remove `remainingSec` from form-sync `useEffect` so active timer ticks stop wiping user edits (sync only on `isOpen: false → true`). Add a Vitest regression test.
  - `src/views/player/sections/playerDeckMemo.ts:9-20` & `PlayerDeck.tsx:78`: include `duration_ms` in `statusUnchanged` and memoize `onOpenLoFi`.
  - Remove impure side effects inside React state updaters in `src/hooks/useLibraryData.ts:102-129` (`activateFirstTrack`) and `src/hooks/useAudioSettings.ts:353-386` (`handleToggleSeekFade`, `handleToggleEqAutoStartup`).

### 4.5 Dead Code, Deduplication & Architectural Cleanup

- [x] Delete dead barrel `src/components/modals/index.ts` (0 importers; update stale note in `src/AGENTS.md:90`).
- [-] Delete dead hook `src/hooks/useProgressiveCount.ts` and `src/hooks/useProgressiveCount.test.ts` (0 production callers).
  - **Not done:** the duplicate finder uses it now.
- [x] Trim unused options (`status`, `queue`, `currentPlayingTrack`, `tracks`, `albums`, `refreshQueue`) from `src/hooks/useInfinityQueue.ts` and `usePlaybackDomain.ts`.
- [x] Extract duplicated bookmark A/B range heuristic (`ExportForm.tsx:121-122`, `useTranscodeManager.ts:245-246`) into a shared tested helper in `src/utils/`.
- [x] Replace manual time/byte/template formatting with `formatTime`, `formatBytes`, and `fmt`: `StemStudioTransport.tsx:37-45`, `ExportForm.tsx:248`, `SleepTimerModal.tsx:41-45`, `SearchView.tsx:107-111` & `ProvidersSettingsView.tsx:43-47`, `AiModelList.tsx:27`, `LyricsDictionaryOffer.tsx:15`, `useVolumeUnit.ts:25`.
  - **Done:** the texts for sizes bring their own "MB", so `formatBytes` would print the unit twice: `toMegabytes` instead.
- [x] Centralize `TOOLS_UPDATED_EVENT` subscription (currently duplicated in `useExternalTools.ts`, `useDownloadsManager.ts`, `useProvidersConfig.ts`).
  - **Done:** `useToolsUpdated`.
- [x] Replace direct `localStorage` access for `auralune_soundscape_autosync` (`src/utils/soundscapeAudio.ts:364, 368`) with `usePersistedState` or `try/catch`-guarded helper.
- [x] **Split oversized frontend files (>500 LOC)** (`LOW–MEDIUM`):
  - **Done:** the two toast texts are translated in all 11 languages
  - `src/hooks/useCurrentTrackInfo.ts` (550 lines) → split into `useTrackResolution`, `useTrackCover`, `useTrackWaveform`.
  - `src/components/modals/DynamicsStudioModal.tsx` (536 lines) → move DTO types to `src/types/dynamics.ts` and extract transfer-curve component.
  - `src/hooks/useAudioSettings.ts` (525 lines) → split by domain & translate hardcoded toast strings on lines 83, 93.
  - `src/components/player/WaveformCanvas.tsx` (513 lines), `src/hooks/useTranscodeManager.ts` (506 lines), `src/hooks/useSearchIntegrations.ts` (503 lines).
- [ ] **Longer-term architectural follow-ups** (separate PRs to keep risk low):
  - **Partly done:** not started: separate PRs, as this plan says
  - Gradually move remaining direct `invoke()` calls out of the 39 presentational components/modals (starting with `LibraryArtistsView.tsx:175`, `LibraryAlbumGrid.tsx:123`, `LibraryAlbumDetail.tsx:62`).
  - Reduce prop drilling in `PlayerViewHost` (~115 props) and `LibraryViewHost` (~130 props) by grouping related props or letting self-contained sub-sections read narrow domain hooks.

---

## Phase 5: Verification & Testing Matrix

Run checks per phase, then execute the full suite after the final edit:

```bash
# Rust formatting & strict lints
cargo fmt --all
cargo clippy --workspace --all-targets --all-features -- -D warnings

# Targeted Rust checks (per phase)
GST_DEBUG=2 cargo test -p audio-engine -p dsp-api -p dsp-rubberband -p dsp-soundtouch -- --test-threads=1
cargo test -p storage -p domain -p library -p providers -p metadata
cargo test -p auralune-desktop --test ipc_contract_test --test command_error_test --test commands_dto_test --test security_config_test
cargo test -p auralune-desktop --test desktop_smoke_test -- --nocapture

# Frontend checks
npm run lint
npm run typecheck
npm test

# Full CI-parity suite (preferred for cross-crate work)
./tests/run_all_tests.sh --fix
```

*(Without `cargo-nextest`, run the whole Rust workspace with `cargo test --workspace --all-features -- --test-threads=1`.)*

### Required New / Updated Regression Tests

- `audio-engine`: failed `prepare()` leaves `is_prepared_for` false; `set_params` updates only active prepared engine; `read_key_bpm_tags` handles whitespace-padded BPM; `decode_stereo_for_stems` / `analyze_track_replaygain` emit `AnalysisError::Timeout`; `SpectrogramBuilder` stereo-packed FFT matches prior output.
- `providers`: `download_stream` still serves cached disk audio when `primary_client_disabled()` is true.
- `domain` / `storage`: `credits::link_to_library` fast-paths empty credits; `smart_playlists` preserves `NULL`, tie-breaking, and rounding semantics with unwrapped `COALESCE`; `get_recap` matches exact counts/milestones across period boundaries; `merge_tracks_batch` commits atomically.
- `src-tauri`: Song Radio items (`song-radio-...`, `track_id: Some`) are not classified as live streams while internet radio (`radio-...`, `track_id: None`) still is; `get_lyrics` returns canonicalized path; base64 length guard rejects oversized payloads before decoding.
- `src`: `SleepTimerModal` preserves user edits while timer ticks; `WaveformCanvas` with `followLivePlayback` updates without parent re-renders; `useLibraryPlaybackActions` resolves album titles via `albumById`; `playerDeckMemo` detects `duration_ms` changes.

---

## Re-Plan Triggers

Pause and reassess if:
- Any GStreamer pipeline change (`stems.rs`, `bus/eos.rs`, `dsp_node/state.rs`, `analyser/`) introduces flakiness, deadlocks, or unexpected audio-engine test failures.
- Any SQLite rewrite (`recap/`, `smart_playlists.rs`, `library_query/`) diverges on `NULL`, tie-breaking, timezone, or multi-artist credit edge cases.
- Isolating `sleepTimerRemainingSec` or `toasts` touches more than ~15 files or disrupts `TestAppContexts` across many tests.
- Windows-specific `#[cfg]` gates conflict after moving `is_flatpak()` or `media_origin()`.
