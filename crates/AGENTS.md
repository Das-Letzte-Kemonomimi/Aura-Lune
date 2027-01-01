# AGENTS.md: Core Crates (`crates/`)

## Overview

`crates/` holds the Cargo workspace crates that do the real work: audio playback and DSP, analysis, persistence, library scanning, online metadata, downloads and desktop integration (Linux + Windows). They know nothing about Tauri. The host in `src-tauri/` ([`src-tauri/AGENTS.md`](../src-tauri/AGENTS.md)) wraps them in commands. Repository-wide rules are in the root [`AGENTS.md`](../AGENTS.md). Module-by-module detail is in [`docs/developer/rust-architecture.md`](../docs/developer/rust-architecture.md).

## Crate Map

| Crate | Responsibility |
|---|---|
| `domain` | Pure models and rules: queue, EQ/parametric EQ, themes, ReplayGain, stems, dynamics, devices, silence, paths, renamer, CUE, transcode, semver. **Zero I/O.** |
| `dsp-api` | `DspEngine` trait, capabilities, pitch/semitone math |
| `dsp-rubberband` / `dsp-soundtouch` | `AudioProcessor` implementations: Rubber Band engines R2 (`new`) and R3 (`finer`) / low latency |
| `audio-engine` | GStreamer 0.25 pipeline (`pipeline/`), the custom `auralune_dsp` element, spectrum, analysis (key/BPM, chords, transcription, waveform, silence, ReplayGain), HPSS, tag editing, devices, models |
| `storage` | SQLite via `sqlx`: schema + versioned migrations, library, playlists/queue, stats, analysis cache, stems, settings |
| `library` | Directory walk + tag reading (`walkdir`, `lofty`), incremental scan, scoped stale cleanup |
| `metadata` | AcoustID, MusicBrainz, Cover Art Archive, Last.fm, ListenBrainz, lyrics; shared HTTP rules |
| `providers` | Streaming and self-hosted sources (YouTube Music, Navidrome, Jellyfin) behind the `MusicProvider` trait and `ProviderRegistry`; server write-back via `ServerSync` |
| `sound-embed` | CLAP audio/text embeddings run locally with `tract` (ONNX). Takes samples or text, returns unit-length vectors; knows nothing about the library |
| `lyrics-text` | Japanese lyrics: words, furigana and spoken kana from the downloaded IPADIC dictionary (`lindera`); unpacks the dictionary archive. The version of `lindera` and of the dictionary in `audio-engine/src/lyrics_dictionary.rs` change together |
| `downloads` | Async model/asset downloads with progress, SHA-256 and path checks |
| `desktop-integration` | Cross-platform traits: `MediaControls` (MPRIS v2 / SMTC), `SecretStore` (Secret Service / Credential Manager), Discord RPC (Unix socket / named pipe); Linux-only Waybar status, control FIFO/socket, desktop icons |

## Real-Time Audio Safety (CRITICAL)

The GStreamer streaming threads (pad probes, the `auralune_dsp` element, `dsp-*` processing) are real-time code:

- **Never** allocate (`Vec::new()`, `Box::new()`, `String`, `format!`), do file or network I/O, log unthrottled, or take a mutex there.
- The one documented exception: `auralune_dsp` holds its state mutex for one buffer, because Rubber Band / SoundTouch need `&mut`. Control-plane code keeps that critical section to a field update or a swap. `prepare()` for a new format or block size runs **outside** the lock, and the prepared processor is swapped in. Bypass is lock-free (atomic engine flag, bit-perfect passthrough).
- Talk to the audio thread through atomics (`rt_cell::RtCell`; `crossbeam`'s `AtomicCell` spins for anything wider than a word), pre-allocated buffers or lock-free channels. Cache Caps-derived values (channel count) instead of querying them per buffer.
- View buffer bytes as `f32` only through `audio_engine::rt` (`f32_samples`, `map_f32_samples_in_place`, `process_f32_in_place`, …), which check alignment and fall back to a copy. **Never `slice::from_raw_parts` on buffer bytes.** Rate-limit hot-path logging with `rt::RateLimiter`.
- Lock order in `pipeline/`: `inner` may be held while taking `queue`, **never the reverse**. Use `sync::LockExt::lock_safe()`, not `lock().unwrap()`.
- Build GStreamer URIs only with `audio_engine::uri` (`media_uri`, `media_uri_checked`, `local_path`) — **including in tests**. Never `format!("file://{path}")`, which breaks on Windows drive paths.
- Decoders for analysis go through `analysis::decode::DecodeSession` (timed pulls, bus error check, `Null` on drop). Waveforms stream through `SpectralWaveformAccumulator`; never buffer a whole track.

## Per-Crate Rules

- **`domain`**: no filesystem, network or audio access, so everything stays unit-testable. Pure decisions used by the host (`silence::trim_action`, `paths::check_write_target`, `version::is_newer`) live here.
- **`dsp-api`**: map engine names only through `DspEngine::as_str()` / `from_name()` (case-insensitive, unknown → `Bypass`). Never match engine strings by hand.
- **`audio-engine` analysis**: bump `CHORD_ANALYZER_VERSION` / `TRANSCRIPTION_ANALYZER_VERSION` whenever the algorithm changes; cached rows of other versions are then treated as misses. Tunables are named `const`s. Transcription onsets are computed in `f64` from the fractional hop; never truncate them to whole ms. Hash whole audio files with `model_manager::cached_file_sha256` (LRU by path, size, mtime), not `calculate_file_sha256` directly. Long-signal jobs (stems) drop each full-length buffer as soon as it is written.
- **`storage`**:
  - Schema changes are **versioned migrations** in `schema.rs` that bump `PRAGMA user_version`, one transaction per step. Never run raw unversioned `ALTER TABLE` in `init_db()`.
  - Users can go back to the previous release and keep their library. If a migration changes something that older releases read or write, raise `OLDEST_COMPATIBLE_RELEASE` and `OLDEST_COMPATIBLE_SCHEMA` in `schema.rs` as well. Migrations after that schema run again after such a return, so they must be safe to repeat.
  - Dynamic SQL needs `sqlx::AssertSqlSafe(…)`. Only constants, generated `?` placeholders and allow-listed table or column names may be interpolated; bind everything else.
  - Shared SQL pieces (`IN (…)` chunks, the clock, row mappers) live in `sql_helpers.rs`.
  - Performance PRAGMAs are set per connection in `Database::connect`, never on the pool.
  - Analysis caches keep exactly one row per track, and a read with a different analyzer version is a miss. When copies are merged, a `track_chords` row with hand corrections wins over automatic ones, also over the kept song's own.
- **`library`**: the walk and tag reading run in `spawn_blocking`; only DB writes stay async. Albums are keyed by `ALBUMARTIST` (falling back to artist). Stale cleanup is scoped to the scanned root and skipped on walk errors, so an unmounted drive never wipes the library. Scan folders for the user with `scan_into_library`: it also finds renamed files, which `LibraryScanner::scan_paths` does not. A row whose file is gone moves to its merged copy, and stays while that copy may be on an absent drive. On Windows a rename may change only the case: `respell.rs` moves the row to the new spelling, and a stored folder is compared with `domain::paths::is_inside`, not `starts_with`.
- **`metadata`**: hold a `http::LazyClient` (or call `http::build_client(timeout)`) and send through `http::send_with_retry`. A client that fails to build is an error; never fall back to `reqwest::Client::new()`, which drops the timeouts and the redirect guard. Respect the per-service rate limiters (MusicBrainz 1/s, AcoustID 3/s). URLs chosen by the UI or a server answer must pass `net_guard::ensure_public_https_url` **and** be fetched with the guarded client (`http::LazyClient::public` / `build_public_client`, `ProviderHttp::new_public` in `providers`): an IP address in a URL never reaches a resolver, and a name may lead elsewhere after the check. The check needs a DNS answer on the computer itself, also behind a proxy, and the Download Hub makes it for every address. Never give that resolver to `build_client`, `build_direct_client` or the host's `remote_audio.rs`: fake-IP DNS and servers on the LAN would stop working. Read bodies of unknown size with `http::read_bounded_body` (covers: `MAX_COVER_BYTES`). `fpcalc` runs with a timeout and `kill_on_drop`. Do **not** import `std::os::windows::process::CommandExt` when calling `tokio::process::Command::creation_flags` (it is an inherent method and fails Windows Clippy with `-D unused-imports`).
- **`providers`**: requests to a self-hosted server go through `ProviderHttp::send` / `send_once` (also from the host), never `client().get(…).send()`: `reqwest` hands custom headers such as `X-Emby-Token` to whatever host a redirect names. Another host gets only the headers in `redirects::PUBLIC_HEADERS`, and only `GET`/`HEAD`. GStreamer repeats extra headers to every host, so a stream that has any goes through `redirects::settle_stream_redirects` first, and the engine follows no redirects for it.
- **`downloads`**: destinations pass `validate_safe_destination_path` (the rules of `domain::paths::check_write_target`), which resolves the links of the folder; write only to the path it returns. URLs from the UI use `HttpDownloadProvider::for_untrusted_urls()`; `new()` is for fixed hosts. `metadata::fs_util::StagedFile` removes temp files on every failure. Job IDs and temp names use the process-wide sequence, never time alone.
- **`desktop-integration`**: IPC files (Waybar JSON, control FIFO, socket) live only in the private runtime dir from `shell_ipc`'s `ensure_runtime_dir` (`$XDG_RUNTIME_DIR/auralune/`, 0700, owner checked by `audio_engine::private_dir`). MPRIS and socket handlers run engine calls in `spawn_blocking`. `OpenUri` accepts only http(s) streams and existing local audio files.
- **Cross-platform tests**: never hardcode `auralune-media://localhost/` (use `media_origin()` or `providers::PROVIDER_COVER_URL_PREFIX`). Gate Unix-only tests and imports with `#![cfg(unix)]` or `#[cfg(not(windows))]`. On Windows headless CI, `AURALUNE_HEADLESS_AUDIO=1` switches `pipeline/sink/windows.rs` to a clocked `fakesink`.

## Errors

Each crate has its own `thiserror` enum (`AudioEngineError`, `AnalysisError`, `TagError`, `StorageError`, `LibraryError`, `MetadataError`, `DownloadError`, `DomainError`, `DspError`, …). Return those, never `Result<_, String>` or `anyhow` in library code. The host maps them to `CommandError` codes, so pick the variant that describes the failure (`Validation`, `NotFound`, `External`, …).

## Conventions

| Pattern | Example |
|---|---|
| Logging | `tracing` macros, rate-limited on hot paths |
| String formatting | `format!("{variable}")`, off the audio thread only |
| Shared deps | Add versions to `[workspace.dependencies]` in the root `Cargo.toml`, use `dep.workspace = true` |
| File size | Split large modules by theme (see `pipeline/`: graph, probes, source, stems, transport, seek, fades, queue_ops, track_switch, bus, dsp, effects); keep files under ~450 lines |

## Testing

- **Pattern A**: integration tests in `crates/<crate>/tests/*.rs` (the default). **Pattern B**: a companion `src/<module>_test.rs` included with `#[cfg(test)] #[path = "<module>_test.rs"] mod tests;` when private items are needed (`hpss_test.rs`, `sync_test.rs`). Never inline `mod tests { … }` in production files.
- Run one crate with `cargo test -p <crate>`, and the whole workspace with `cargo nextest run --workspace --all-features` (as CI does: `.config/nextest.toml` serialises the tests that open the real audio output or wait on real timers and runs the rest concurrently), or `cargo test --workspace -- --test-threads=1` without nextest. New `audio-engine` test modules are serial unless listed there as engine-free or as playing only into their own `fakesink` (`capturing_engine` or `AudioEngine::with_sink`, never `AudioEngine::new`; these run four at a time); add a new test elsewhere that builds an engine or shares PulseAudio, `$XDG_RUNTIME_DIR` or fixed temp paths to the `serial` group.
- Audio fixtures are in the root `tests/fixtures/`. Network tests use a local test server, never real services.
- **Adding a DB column or table**: DDL + a migration step bumping `user_version` in `schema.rs` → fields in `models.rs` → queries in the domain submodule → a test in `crates/storage/tests/` (`schema_migrations_test.rs` for the migration itself).
