---
name: tauri-ipc-feature
description: Implement or modify cross-layer Tauri 2 features in Aura-Lune (core crates, SQLite migrations, #[tauri::command] handlers, generate_handler!, commands.generated.ts codegen, src/api/ipc.ts, settings keys, events, and contract tests). Use when adding, renaming, or removing an IPC command, Tauri event, or persisted setting.
---

# Adding or Changing a Tauri IPC Feature

Follow this end-to-end checklist whenever a change spans the Rust backend and React frontend. Use Context7 (`resolve-library-id` → `query-docs`) for generic Tauri 2 or `sqlx` API details.

## 1. Core Logic & Database Migration (if needed)

1. Put domain models/pure rules in `crates/domain` (zero I/O) and side-effecting logic in the owning crate (`crates/storage`, `crates/audio-engine`, `crates/library`, `crates/metadata`, `crates/downloads`, `crates/desktop-integration`), returning that crate's `thiserror` enum.
2. If adding SQLite tables or columns in `crates/storage/src/schema.rs`:
   - Add the DDL **and** a transactional `migrate_vN` step bumping `PRAGMA user_version` (never unversioned `ALTER TABLE` in `init_db()`).
   - Update `crates/storage/src/models.rs` and domain query submodules.
   - Add a migration test in `crates/storage/tests/schema_migrations_test.rs`.

## 2. Host Command (`src-tauri/src/commands/`)

1. Implement the command in the matching module under `src-tauri/src/commands/` (`#[tauri::command]`).
2. **Blocking contract**: Make the function `pub async fn` and run blocking work (engine/pipeline locks, audio decoding, sleeps, subprocesses) inside `tokio::task::spawn_blocking` after cloning `AppState`; use `tokio::fs` for async file I/O.
3. **Path & security contract**:
   - Validate UI-supplied paths via `commands/paths.rs` (`paths::ensure_writable` / `paths::ensure_readable(path, &[AUDIO_EXTENSIONS|IMAGE_EXTENSIONS])`) and read/write only the returned `PathBuf`.
   - Validate outbound URLs from the UI via `metadata::net_guard::ensure_public_https_url` and fetch them with `metadata::http::LazyClient::public`. Never loosen WebView `connect-src` in `src-tauri/tauri.conf.json`.
   - Commands reading playback state must call `snapshot_status`, never `tick_status`.
4. **Error contract**: Return `Result<T, CommandError>` (`commands/error.rs`). Propagate crate errors with `?` or `.map_err(|e| CommandError::from(e).context("Failed to ..."))` — never `Result<_, String>` or `.to_string()`.
5. DTOs use `#[derive(Serialize, Deserialize)]` with `snake_case` fields (frontend invokes with `camelCase` args).

## 3. Register & Regenerate Frontend Command Union

1. Ensure the command module is `pub mod` in `src-tauri/src/commands/mod.rs` and glob-imported in `src-tauri/src/lib.rs`.
2. Add/rename/remove the command inside `tauri::generate_handler![...]` in `src-tauri/src/lib.rs`.
3. Run the generator from repo root:
   ```bash
   npm run gen:commands
   ```
   This updates `src/api/commands.generated.ts` (never hand-edit it).

## 4. Frontend Wiring (`src/`)

1. Define shared backend types once in `src/types/<domain>.ts` (re-export in `types/player.ts` if playback-related).
2. Call `invoke<T>('command_name', { camelCaseArgs })` exclusively from `src/api/ipc.ts` inside a domain hook (`src/hooks/use*Manager.ts`), handling errors via `catch (e: unknown)` + `errorMessage(e)` / `isIpcError(e, code?)`.
   - Persisted settings: use `getSetting` / `setSetting` from `src/api/settings.ts`. Add a new key to `SETTING_KEYS` there, to `UI_SETTING_KEYS` in `src-tauri/src/commands/ui_settings.rs` (any other key is refused with `validation`) and to a class in `crates/storage/src/backup/setting_class.rs`. If saving it needs a command of its own (e.g. to reload providers), use `READ_ONLY_SETTING_KEYS` / `UI_READ_ONLY_SETTING_KEYS` instead. Never list provider addresses, sign-ins or library folders.
   - Events (`auralune://<kebab-name>`): subscribe with `useTauriEvent(name, handler, enabled?)`, never raw `listen()`.
   - Modals: add open/payload state in `hooks/useModalManager.ts`, write a host in `components/modals/hosts/` that lazy-loads the modal and reads its values from the app contexts, and render it in `components/modals/AppModalsContainer.tsx`.

## 5. Verification Gates

Run tests covering both ends of the contract. Rerun `npm run gen:commands` first only if `lib.rs` changed after section 3:

```bash
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test -p auralune-desktop --test ipc_contract_test --test command_error_test --test commands_dto_test --test security_config_test
npm run lint && npm run typecheck && npm test
```

If you changed user-facing copy or listener behavior, follow `i18n-and-changelog`.
