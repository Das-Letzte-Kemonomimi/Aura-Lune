# AGENTS.md: Tauri Host (`src-tauri/`)

## Overview

`src-tauri/` is the crate `auralune-desktop`: the Tauri 2 host that wires the core crates in `crates/` together and exposes them to the React frontend as IPC commands and events. It owns app lifecycle (setup, tray, shutdown), the playback ticker that drives the audio engine, and the self-updater. Repository-wide rules are in the root [`AGENTS.md`](../AGENTS.md). Rules for the engine and storage crates are in [`crates/AGENTS.md`](../crates/AGENTS.md). The full command table and updater design are in [`docs/developer/tauri-commands.md`](../docs/developer/tauri-commands.md).

## Module Structure

```
src-tauri/
├── build.rs              # Embeds AURALUNE_BUILD_COMMIT / AURALUNE_BUILD_CHANNEL
├── tauri.conf.json       # Window, bundle, strict CSP + devCsp (guarded by tests)
├── capabilities/         # Tauri v2 permission sets
├── icons/                # App/tray icons (also used by packaging/)
├── src/
│   ├── main.rs           # Entry point, calls lib::run()
│   ├── lib.rs            # Builder: plugins, AppState, generate_handler![…], run events
│   ├── setup/            # app_init, pending_maintenance, damaged_library, database_swap, restore, window_layout, startup_tasks, autoplay, playback_ticker, silence_trim, tray, window_activity,
│   │                     # update_checker, shutdown, fatal
│   ├── platform/         # OS façades (mod.rs + linux.rs/windows.rs): browser, dialogs, env,
│   │                     # fonts, health, icons, notifications, paths, secrets, updater
│   ├── commands/         # Command handlers by domain (playback, queue, dsp, library,
│   │                     # playlists, metadata, stems, analysis, themes, updates, …)
│   │   ├── mod.rs        # Re-exports every command module
│   │   ├── error.rs      # CommandError (the only error type commands return)
│   │   ├── paths.rs      # ensure_writable / ensure_readable (UI path contract)
│   │   └── ui_settings.rs # The settings the UI may read and write
│   └── updater/          # Build identity, GitHub release check, AppImage / Windows install
└── tests/                # DTO, IPC contract, CommandError, ticker, security, updater, smoke
```

## Adding New Commands

1. Implement the command in the matching `src/commands/<domain>.rs` with `#[tauri::command]`. Use `pub async fn` unless it is trivially non-blocking (see the blocking contract).
2. Return `Result<T, CommandError>` and use `?` on crate errors. DTOs are `#[derive(Serialize, Deserialize)]` structs with `snake_case` fields; the frontend passes camelCase arguments.
3. Make sure the module is re-exported in `src/commands/mod.rs` and glob-imported in `lib.rs`.
4. Register the function in `tauri::generate_handler![…]` in `src/lib.rs`.
5. Run `npm run gen:commands` at the repository root to refresh `src/api/commands.generated.ts`.
6. Call it from the frontend through `src/api/ipc.ts` (see [`src/AGENTS.md`](../src/AGENTS.md)) and add tests: Rust in `tests/`, the hook in Vitest.

A command that no frontend `invoke()` uses is dead: remove the wrapper, but keep the storage/engine method. `tests/it/ipc_contract_test.rs` checks that every `invoke('…')` in `src/` targets a registered command and that the generated file matches `generate_handler!`.

## Contracts (CRITICAL)

### Error contract

- Every command returns `Result<T, CommandError>` (`commands/error.rs`), serialized as `{ "code": "…", "message": "…" }` with codes `storage | engine | io | not_found | validation | network | tool_missing | internal`.
- `From` impls exist for every crate error (`StorageError`, `AudioEngineError`, `AnalysisError`, `TagError`, `DomainError`, `MetadataError`, `DownloadError`, `LibraryError`, `DspError`, `io::Error`, …), so use `?` directly.
- Add context with `.map_err(|e| CommandError::from(e).context("Failed to …"))`. **Never `.map_err(|e| e.to_string())`**: it flattens the code to `internal`. The frontend `IpcErrorCode` union in `src/api/ipc.ts` must match the codes (`tests/it/command_error_test.rs`).

### Blocking contract

Tauri runs non-`async` commands on the main thread. Anything that sleeps (fades), spawns a process (`pactl`), decodes audio, or touches engine pipeline state is `pub async fn` and runs its body with `AppState::run_blocking` (`try_blocking` when the job can fail). Quick engine setters and queue edits use `AppState::run_in_order` (`try_in_order`), so that of two rapid changes the later one wins; so do getters that must show a change made just before. `set_volume`, `start_visualizer` and `stop_visualizer` are not `async` on purpose: their order matters and they take no pipeline lock. `after_track_switch`, `sync_mpris_from_queue_item` and `build_session_snapshot` block, so async code runs them with `run_blocking`. Blocking file I/O inside async commands uses `tokio::fs` or `spawn_blocking`; check UI paths there with `paths::ensure_readable_async` / `ensure_writable_async`.

### Path contract

Commands that write a file the UI names call `paths::ensure_writable`. Commands that read a file and return or store its content call `paths::ensure_readable(path, &[extensions])`, using `paths::AUDIO_EXTENSIONS` / `paths::IMAGE_EXTENSIONS`. Both resolve symlinks and return a `#[must_use]` `PathBuf`. **Always read or write through the returned path**, never the original string. In Flatpak, a single file picked through the document portal can be written only under its own name: a temporary file beside it that is renamed to that name works, but a file left under any other name never reaches the user, although writing it succeeds. `ensure_writable` refuses a name beside a picked file that exists. Code that changes a picked name itself (adds an ending) must check `domain::paths::is_picked_portal_file`. A file to play goes through `playback::playable_or_library_source` (`PLAYABLE_EXTENSIONS`: what the library reads, plus containers it can only play; or any library track) instead. Tag writes (`update_track_metadata`) resolve the file from `track_id` in the database, not from a UI path. Renames never replace a file of the library or of the same batch, even with overwriting allowed; a target that the library knows only through another link is not recognised. Exports follow the same rule (`commands/export.rs`, shared check in `commands/library_files.rs`): an existing target is replaced only with `allow_overwrite`, and never the source or a file of the library. Their target goes through `paths::ensure_exportable`, and `transcode_file` returns the path that was written: use that one, because a name taken during the export gets a number. A single file from the document portal is the exception: it is replaced with `allow_overwrite` or the export fails, never numbered. The portal shows one file under several paths with different inode numbers, so for such a target the library and the source are also compared by name, size and time (`library_files::looks_like_same_file`). Media URLs carry only database IDs or SHA-256 content hashes (never filesystem paths) and use the OS-aware `media_origin()` (`auralune-media://localhost` on Linux, `https://auralune-media.localhost` on Windows via `useHttpsScheme: true`) — never hardcode the scheme/host in code or tests. Protocol handlers validate `{sha}.{ext}` with `domain::paths::is_safe_file_token` + an extension allow-list and resolve paths through `paths::ensure_readable`.

### Settings contract

The UI reads and writes only the keys in `commands/ui_settings.rs`, which mirror `src/api/settings.ts` (`tests/it/ipc_contract_test.rs`); any other key is refused with `validation`. Never list provider addresses, provider sign-ins or library folders there. Backend code uses `Database` directly.

### Playback & state

- `setup/playback_ticker.rs` is **the only driver of the engine bus**: it calls `tick_status` (drains `poll_events`: end of track, loops, errors; Waybar), caches `Arc<PlaybackStatusDto>` in `AppState.last_status`, and emits the full `auralune://playback-status` when anything but the position changed or at the 1 s keepalive, and the small `auralune://playback-progress` on the other ticks (every second tick while the window is in the background, only the 1 Hz status while it is hidden; an A-B loop and the last 3 s of a track always get every tick, see `emit_pace`) alongside `auralune://playback-error`. Commands that need a status call `snapshot_status` (no bus side effects), **never `tick_status`**. Playback must never depend on the webview.
- `commands/playback/engine_events.rs` acts on the engine's events. The end of a track arrives as `EosPending` and is finished on a blocking thread, because loading the next track can wait for a slow disk or the network. Never load a track in the event handler itself.
- `setup/window_activity.rs` works out how much of the main window can be seen (`Active` / `Background` / `Hidden`) and emits `auralune://window-activity`. Report a new signal with `window_activity::update`, never by writing the state directly. Page logic that needs exact positions while hidden must be covered in `emit_pace`.
- Queue persistence: `persist_queue_state` only signals `AppState.queue_saver` (`QueueSaver`, one debounced writer, 300 ms). Never spawn ad-hoc save tasks.
- YouTube songs that were downloaded are queued as library songs (`commands/queue/downloaded.rs`): put items of a provider in the queue only after `with_downloads`. A finished download swaps the waiting rows (`swap_queued_downloads`), never the one playing, which the engine knows by its address.
- Queue items not from the library get `queue::new_queue_item_id(prefix)` (time + process-wide counter). Never build IDs from a timestamp alone.
- Tray actions, desktop media controls and the single-instance handler call the same `*_internal` functions as the commands (`play_internal`, `play_next_internal`, `load_internal`, `set_volume_internal`, …). Never duplicate the logic.
- The file opened last wins: `load_internal` and `load_file` return `false` when another one was opened since, and only the newest load is announced to the desktop. On `false` the caller stops, without `play`, `seek` or a message, because they would reach the later file.
- `shutdown::on_exit` stops the ticker (waiting for the in-flight tick), closes `SessionSaver` and `QueueSaver` (so no debounced write lands after the final save), saves the session, queue and master volume synchronously, then stops the engine and the control IPC.
- Startup failures (DB, app data dir, GStreamer) go through `setup/fatal.rs` (delegates to `platform::dialogs` + exit), never `panic!`.

### Updater

- All GitHub traffic runs in Rust. The WebView CSP blocks it, and `tests/it/security_config_test.rs` must keep passing: never loosen `connect-src`.
- **Single stable release track**: all update checks compare `releases/latest` with the running version via `domain::version::is_newer`.
- Only https asset URLs on `github.com` / `*.githubusercontent.com`. A SHA-256 (the asset `digest` or a `SHA256SUMS` line) is required, otherwise `install_update` refuses with `validation`. On Linux AppImage, the download is verified, ELF-checked, `chmod 755`'d and atomically renamed over `$APPIMAGE`; Windows installs handle NSIS/Portable via `platform::updater`.
- **Going back a version** (`find_previous_version`, `install_previous_version`): the newest older stable release, but none before `storage::schema::OLDEST_COMPATIBLE_RELEASE`. It makes a safety copy first, then uses the download, checksum and restart of an update.
- Self-install applies only to managed install kinds (`app_image_managed`, etc.); other install kinds get a notice. The background check (`setup/update_checker.rs`) only emits `auralune://update-checked` (every result, also "up to date"); nothing downloads without the user.

## Cross-Platform Boundary & Plugins

- **Zero `#[cfg(target_os|unix|windows)]` in application logic** (`setup/app_init.rs`, `setup/playback_ticker.rs`, `commands/*`, `shutdown.rs`). Isolate OS code behind `platform/<area>/{mod,linux,windows}.rs` façades, pure `PathFlavor`/`TargetOs` enums, and frontend `PlatformCapabilities`.
- **Mirror `#[cfg(...)]` gates onto re-exports and tests**: whenever an item is gated behind `#[cfg(target_os = "linux")]` or `#[cfg(unix)]`, gate its `pub use` re-export (e.g., `platform/env/mod.rs`) and Unix-only test imports/cases (`#![cfg(unix)]` or `#[cfg(not(windows))]`) to prevent Windows `E0432` compile failures.
- **Windows bindings**: use the single slim workspace `windows` crate with minimal Win32/WinRT feature flags (no duplicate `windows-sys` / extra WinRT crates).
- `platform::env` (`platform/env/linux.rs` on Linux) sets GStreamer plugin/runtime paths and WebView environment variables before the builder runs. On Windows, runtime DLLs sit beside `auralune-desktop.exe` (`./`) and `exe_dir` is prepended to `PATH`.
- Plugins are registered in `lib.rs`. **The single-instance plugin is registered first**: it forwards a second launch's audio-file arguments to the running instance.
- Icons and `.desktop` files use the `auralune` desktop identity (skipped under Flatpak).

## Conventions

| Pattern | Example |
|---|---|
| Command naming | `snake_case` (`get_library_summary`, not `getLibrarySummary`) |
| Error returns | `Result<T, CommandError>`, never `Result<T, String>` |
| Logging | `tracing::{info, warn, error, debug}`, never `println!` |
| String formatting | `format!("{variable}")`, not `format!("{}", variable)` |
| App handle | Pass `AppHandle` / `State<'_, AppState>`, not `Window`, when possible |
| Locks | `lock_safe()`, `read_safe()`, `write_safe()` from `audio_engine::sync`, not `lock().unwrap()` and not `if let Ok(…)`, which skips the work. Bind the value before an `if let`: its body would run with the lock held |
| Files | Replace a file with `fs_util::write_atomic` (or `StagedFile` when it is written in pieces; both live in the `metadata` crate) |
| One at a time | `single_flight::SingleFlightLocks` for work that must not run twice at once per key |
| Track switches | `commands::queue::after_track_switch` after every one: MPRIS, radio state, queue and session |
| Events | `auralune://<kebab-name>`; the frontend subscribes with `useTauriEvent` |
| Tests | `tests/it/*.rs` (integration; declare the file in `tests/it/main.rs`) or `#[cfg(test)] #[path = "…_test.rs"]`, never inline modules |

## Testing

```bash
cargo test -p auralune-desktop                              # all host tests
cargo test -p auralune-desktop --test it -- ipc_contract_test  # invoke() ↔ generate_handler! ↔ generated TS
cargo test -p auralune-desktop --test desktop_smoke_test -- --nocapture
```

`tests/it/ipc_contract_test.rs` and `tests/it/command_error_test.rs` read frontend files through `CARGO_MANIFEST_DIR/../src`, so `src/` and `src-tauri/` must stay siblings at the repository root.
