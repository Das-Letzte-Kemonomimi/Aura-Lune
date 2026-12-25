# Testing

Where tests live and how CI verifies the workspace.

All tests across the workspace are decoupled from production source files into dedicated integration test files under each crate's `tests/` directory:

| Crate | Test Files | Description |
|---|---|---|
| `crates/storage` | `tests/database_crud_test.rs`<br>`tests/bookmarks_and_cues_test.rs`<br>`tests/settings_and_dsp_presets_test.rs`<br>`tests/waveforms_and_transcription_test.rs`<br>`tests/stem_projects_multitrack_test.rs`<br>`tests/smart_playlists_and_stats_test.rs`<br>`tests/playlist_and_queue_persistence_test.rs`<br>`tests/play_events_test.rs`<br>`tests/recap_test.rs`<br>`tests/backup_test.rs`<br>`tests/reset_test.rs`<br>`tests/repair_test.rs`<br>`tests/schema_migrations_test.rs` (incl. silence cache, v10 backfill) | Full SQLite persistence and query test suite |
| `crates/domain` | `tests/dsp_models_test.rs`<br>`tests/stem_and_library_models_test.rs`<br>`tests/cue_and_m3u_parsers_test.rs`<br>`tests/queue_test.rs`<br>`tests/listening_test.rs`<br>`tests/recap_range_test.rs`<br>`tests/silence_trim_test.rs`<br>`tests/version_test.rs`<br>`tests/autoeq_test.rs` | Domain entities, parsers (incl. AutoEq index and `FixedBandEQ`), DSP model math, and semver comparison |
| `crates/audio-engine` | `tests/it/playback_test.rs`<br>`tests/it/opus_and_transcode_test.rs`<br>`tests/it/metadata_editor_test.rs`<br>`tests/it/device_and_model_manager_test.rs`<br>`tests/it/dsp_boundary_and_concurrency_test.rs`<br>`tests/it/uri_test.rs`<br>`tests/it/silence_detection_test.rs`<br>`tests/it/decode_and_waveform_test.rs`<br>`tests/it/dsp_node_test.rs`<br>`tests/it/rt_helpers_test.rs`<br>`tests/it/spectrum_test.rs`<br>`tests/it/analyser_levels_test.rs`<br>`tests/it/graphic_eq_response_test.rs`<br>`src/hpss_test.rs`<br>`src/sync_test.rs` | GStreamer playback, bit-perfect bypass & DSP output length/PTS, aligned/unaligned sample casts, spectrum pooling, level meters, lock-order deadlock regression, URI encoding, DSP switching, tag editing, FFT |
| `crates/metadata` | `tests/acoustid_fingerprint_test.rs`<br>`tests/scrobbler_test.rs`<br>`tests/lyrics_parser_test.rs`<br>`tests/lrclib_test.rs`<br>`tests/cover_art_archive_test.rs`<br>`tests/http_retry_test.rs`<br>`tests/net_guard_test.rs`<br>`tests/autoeq_catalog_test.rs` | Network services, retry/backoff and rate limiting (local test server), LRC parsing, choosing LRCLIB records, AcoustID, SSRF guard, AutoEQ catalog download/cache/validation |
| `crates/downloads` | `tests/download_manager_test.rs` | Model download jobs & path traversal checks |
| `crates/desktop-integration` | `tests/desktop_integration_test.rs`<br>`tests/discord_rpc_test.rs`<br>`tests/late_media_controls_test.rs`<br>`tests/waybar_and_ipc_test.rs`<br>`tests/runtime_dir_test.rs` | Discord RPC, Waybar atomic status, private runtime dir |
| `crates/dsp-api` | `tests/dsp_api_test.rs` | DSP parameters, semitone math |
| `crates/library` | `tests/scanner_test.rs` | Incremental scan, album-artist grouping, scoped stale-track cleanup |
| `src-tauri` | `tests/it/app_state_test.rs`<br>`tests/it/commands_dto_test.rs`<br>`tests/it/ipc_contract_test.rs`<br>`tests/it/command_error_test.rs`<br>`tests/it/playback_ticker_test.rs`<br>`tests/it/install_identity_test.rs`<br>`tests/it/queue_item_id_test.rs`<br>`tests/it/security_config_test.rs`<br>`tests/it/updates_test.rs`<br>`tests/it/autoeq_dto_test.rs` | DTO validation, `AppState` Send+Sync safety, frontend `invoke()` ↔ `generate_handler!` ↔ `commands.generated.ts` contract, `CommandError` JSON shape and code mapping, updater logic (asset choice, `SHA256SUMS`, channel comparison, throttle, install kinds) incl. local-server release checks |

## Verification protocol (7-stage CI parity)

```bash
./tests/run_all_tests.sh
```

### The 7 Stages Verified by `run_all_tests.sh`:
1. **Rust Formatting**: `cargo fmt --all --check`
2. **Frontend TypeScript & Vite Production Build**: `tsc -b && vite build`
3. **Frontend Linting & Vitest Suite**: `oxlint` + all Vitest test suites, in the background while stage 4 and the Rust tests compile
4. **Rust Clippy**: `cargo clippy --workspace --all-targets --all-features -- -D warnings`
5. **Rust Workspace Tests**: `cargo nextest run --workspace --all-features` (falls back to `cargo test --workspace --all-features -- --test-threads=1`)
6. **Desktop Smoke Integration Test**: `desktop_smoke_test` (separately only with `--fast`; otherwise included in stage 5)
7. **Shell Scripts Syntax Validation**: `bash -n` across all `.sh` scripts

### Useful Script Flags:
- `./tests/run_all_tests.sh --fix`: Automatically runs `cargo fmt` before checking.
- `./tests/run_all_tests.sh --fast`: Runs checks without long-running audio playback tests.
- `./tests/run_all_tests.sh --bundle`: Tests local AppImage bundling if dependencies are present.

### On Windows
`tests/run_all_tests.ps1` runs the same stages, one after another, with `-Fix`, `-Fast` and `-Bundle` (NSIS installer instead of the AppImage). Stage 7 also parses the PowerShell scripts. It needs Git for Windows for `bash -n`, sets `AURALUNE_HEADLESS_AUDIO=1` unless you set it yourself, and restores the environment when it ends.

