# Audit Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan. One subagent owns one stream (S1–S14) and commits once per task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the valid findings of the 40-point read-only audit of `dev` @ `142afd08`, plus three data-loss bugs found while re-checking them.

**Architecture:** Work is grouped by the files it edits, not by audit category. Streams in the same wave share no file, so they run in parallel worktrees and merge without conflicts. Files that many fixes want (docs, `AGENTS.md`, changelog) belong only to the final integration task.

**Tech Stack:** Rust 1.100.1 (pinned), Tauri 2, GStreamer 0.25, sqlx/SQLite, reqwest 0.13, lofty 0.26, React 19, TypeScript, Vitest, npm.

**Spec:** the audit report (finding numbers `#1`–`#40` below are its numbers). Where this plan differs from the report's "smallest fix", this plan wins; the reason is given in the task.

## Verdicts

Every finding was re-read against the code. Nothing has been built or run yet. Three reviewers then checked this plan against the code, and their corrections are in it.

| Result | Findings |
|---|---|
| Fix | #1–#3, #5–#20, #22–#25, #27–#39 |
| Document, no behaviour change | #4 (`set_volume` stays sync, see S6) |
| Reject | #21, #26, #40 |

- **#21 rejected:** `AppSettingsHost` lives in `src/views/settings/` and `src/AGENTS.md` names it as an allowed context reader. The hook is that host's body.
- **#26 rejected:** `database_swap` runs only at startup under `rt.block_on` on the main thread, before any window or service exists. No Tokio worker is blocked.
- **#40 rejected:** the pause, seek and play fades hold no `source_lock`. The one ramp that does is 20 ms, next to preroll waits of up to 1500 ms. The sleep is what prevents the click.

**Added (data loss, found while re-checking):**

- **X1** `commands/renamer.rs`: with overwriting allowed, two songs of one batch with the same target replace each other. The preview checks only the disk, so it does not warn.
- **X2** `commands/renamer.rs`: overwriting a file that belongs to another library track breaks the UNIQUE path update, which is only logged. Both rows are then wrong.
- **X3** `setup/pending_maintenance.rs`: if bringing the old database back fails, `Database::open` creates an empty library, and the next start deletes the real one.

## Global Constraints

- npm only. No Python. English in code, comments, docs and commits.
- Commands return `Result<T, CommandError>`; crates return their own `thiserror` enums. Never `.map_err(|e| e.to_string())`.
- No inline `mod tests { … }`: use `tests/*.rs` or a companion `_test.rs` with `#[path]`.
- No `#[cfg(target_os)]` in `src-tauri` outside `platform/`. Unix-only tests are gated.
- Never loosen the CSP. Never make production URL checks weaker for a test.
- Do not add a resolver, redirect guard or `https_only` to `build_client`, `build_direct_client` or `remote_audio.rs`: self-hosted servers on a LAN must keep working.
- Do not bump the Rust toolchain. Do not push `main`. Do not skip hooks.
- Tests assert working behaviour only, never that something removed is absent.
- **A stream edits only the files it lists.** If it needs another file, it stops and reports. Changes to `AGENTS.md`, `docs/`, or `src/data/changelog/` go in the subagent's report as "Docs notes"; Task Z applies them.

## Review Focus

Each line is pinned by a test in the named stream.

1. A watched song renamed, or on a drive that was just unplugged: keeps its plays and playlists (S2).
2. Navidrome/Jellyfin at `http://192.168.x.x`, `http://localhost` or under a sub-path: still works (S1, S12).
3. A user behind a proxy named `localhost` or `proxy.lan`: covers and downloads still work (S1).
4. A song dated `2019-05-03`, or before 1900: a title-only edit saves and keeps the full date (S4).
5. Quick load of an http stream, a relative path, a `file://` address or a `.wma`: still plays (S6).

## Streams and ownership

| Stream | Theme | Findings | Wave | Lane |
|---|---|---|---|---|
| S1 | Network guard and downloads | #12 #3 #13 #33-downloads | 1 | A |
| S9 | Log redaction and updater tests | #14 #9 | 1 | A |
| S5 | Settings allowlist and command contract | #1 (host) #39 | 1 | A |
| S2 | Library cleanup data loss | #2 | 1 | B |
| S3 | Storage batching | #27 #28 #38 | 1 | B |
| S4 | Release year in tags | #36 | 1 | B |
| S8 | Restore, safety copies, file commands | X1 X2 X3 #34 #10 #11 #7 #8 | 1 | C |
| S7 | Engine end of track | #33-bus #5 #25 | 1 | C |
| S6 | Host playback and queue | #20 #18 #17 #4 #15 #35 | 1 | C |
| S12 | Provider clients | #1 (Jellyfin) #32 #33-jellyfin | 1 | A |
| S10 | Frontend live state and small fixes | #16 #6 #24 #30 #37 | 1 | F |
| S11 | Frontend boundaries and barrels | #22 #23 | 1 | F |
| S13 | Covers | #29 #31 #17 (one line) | 2, after S1 S5 | B |
| S14 | Platform env shim | #19 | 2, after S7 | C |
| Z | Docs, changelog, full suite | all | 3 | main |

Wave 2 exists because of real file overlaps: S13 and S1 both edit `cover_archive/` and `cover_io.rs`; S13 and S5 both edit `system.rs` and `app_state_test.rs`; S14 and S7 both edit `app_init.rs`.

**Order inside a lane** is by user impact. Data-loss work (S2, S8) starts first in its lane.

**Flow per stream:**

1. The lane starts with `git switch -c audit/sN dev`, only after its previous stream is merged.
2. The subagent does the tasks and runs the stream's checks. Rust streams also run `cargo fmt --all --check` and `cargo clippy -p <touched crates> --all-targets --all-features --profile ci -- -D warnings`.
3. A fresh reviewer reads the diff against this plan.
4. The controller merges into `dev` and removes the branch.

After the last Wave 1 merge the controller runs the Task 0 baseline commands on `dev`. Wave 2 starts only when they pass.

---

## Task 0: Environment and lanes (controller)

- [ ] Install the system packages listed in `DEVELOPMENT.md` §"Ubuntu/Debian" with `apt`. This container has none of them, so no Rust crate that links GStreamer or WebKit builds yet.
- [ ] Also install `pulseaudio pulseaudio-utils libasound2-plugins` and start a null sink as CI does: `pulseaudio -D --exit-idle-time=-1`, then `pactl load-module module-null-sink sink_name=DummyOutput`. Check `pactl info` before the baseline and before the S6, S7 and S8 test runs.
- [ ] Use Node 24 (`.nvmrc`); the container default is 22. If it cannot be installed, note it in the baseline.
- [ ] Install `cargo-nextest` (`cargo install cargo-nextest --locked`) and run `npm ci`.
- [ ] Create the stub `dist/index.html` as CI does.
- [ ] Baseline in the main checkout: `cargo clippy --workspace --all-targets --all-features --profile ci -- -D warnings`, `cargo nextest run --workspace --all-features --cargo-profile ci`, `npm run lint && npm run typecheck && npm test`. Record failures that exist before any change. **If the baseline cannot build, stop and report.**
- [ ] Commit this plan to `dev`, so every lane has it.
- [ ] Create lanes outside the repository, **after** the baseline build: `for l in a b c f; do git worktree add --detach "../aura-lanes/$l" dev; done`.
- [ ] Copy `Cargo.lock` into each Rust lane. It is gitignored, so without this every lane resolves its own dependency versions.
- [ ] Copy `target/` and `dist/` into lanes a, b, c with `cp -a`. A plain `cp -r` makes cargo treat the copied test binaries as fresh, and they then read the **main** checkout through `CARGO_MANIFEST_DIR`. Check that the first `cargo test` in each lane prints `Compiling` for workspace crates. Never share one `CARGO_TARGET_DIR`: worktrees overwrite each other's artifacts. If free disk falls below 10 GB, drop to two Rust lanes.
- [ ] Run `npm ci --prefer-offline` in every lane.
- [ ] In lane a, run `npm run skills:install`, then `npm run skills:check`. The links are gitignored, so the check fails without this. If the install cannot reach its sources, S5 only has to show no new problem.

Lanes use `--profile ci` for all cargo commands: unoptimised dependencies keep builds short on 4 cores. Test commands below omit it for brevity.

---

## Wave 1

### S1: Network guard and downloads

**Files:**
- M `crates/metadata/src/http.rs`
- M `crates/metadata/src/net_guard.rs`
- M `crates/metadata/src/fs_util.rs`
- M `crates/metadata/src/cover_archive/mod.rs`
- M `crates/metadata/src/cover_archive/stores.rs`
- M `crates/metadata/src/cover_archive/musicbrainz.rs`
- M `crates/metadata/src/cover_io.rs`
- M `crates/providers/src/shared.rs`
- M `crates/providers/src/youtube/mod.rs`
- M `crates/downloads/src/lib.rs`
- M `crates/downloads/src/manager.rs`
- M `crates/downloads/src/paths.rs`
- M `crates/downloads/src/provider.rs`
- M `src-tauri/src/commands/downloads.rs`
- M `src-tauri/src/commands/paths.rs`
- M `src/locales/en.json`
- M `src/locales/pl.json`
- M `src/locales/de.json`
- M `src/locales/es.json`
- M `src/locales/fi.json`
- M `src/locales/fr.json`
- M `src/locales/ja.json`
- M `src/locales/la.json`
- M `src/locales/pt-BR.json`
- M `src/locales/ru.json`
- M `src/locales/zh-CN.json`
- T `crates/metadata/tests/http_client_test.rs`
- T `crates/metadata/tests/net_guard_test.rs`
- T `crates/providers/tests/providers_test.rs`
- T `crates/downloads/tests/download_manager_test.rs`
- T `crates/downloads/tests/linked_home_test.rs`
- C `src-tauri/tests/downloads_command_test.rs`

**Produces:**
- `metadata::net_guard::PublicOnlyResolver` with `from_env()` and `with_exempt_hosts(impl IntoIterator<Item = String>)`, implementing `reqwest::dns::Resolve`
- `metadata::net_guard::BlockedAddress` (`thiserror`), `metadata::net_guard::proxy_host(&str) -> Option<String>`
- `metadata::http::build_public_client(Duration) -> Result<reqwest::Client, reqwest::Error>`, `LazyClient::public(Duration) -> Self`
- `providers::shared::ProviderHttp::new_public(Duration) -> Self`
- `HttpDownloadProvider::for_untrusted_urls() -> Self`
- `metadata::fs_util::resolve_for_write(&Path) -> io::Result<PathBuf>`
- `downloads::validate_safe_destination_path(&Path) -> Result<PathBuf, DownloadError>` (was `Result<(), _>`)
- `ensure_download_url(&str) -> Result<(), CommandError>` in `commands/downloads.rs` (not a Tauri command)

**Task S1.1 (#12): an opt-in guarded client**
- [ ] In these tests, build the guarded client by hand with `.no_proxy()`, `redirect_policy()` and `.dns_resolver(PublicOnlyResolver::with_exempt_hosts([]))`, and the plain one with `.no_proxy()`, so proxy variables on the machine cannot change the result.
- [ ] Write failing tests in `http_client_test.rs`: `a_guarded_client_refuses_a_name_that_resolves_locally` (`http://localhost:{port}` errors, 0 server hits); `a_guarded_client_refuses_a_redirect_to_a_local_name` (start at a `127.0.0.1` literal, redirect to `localhost`, 0 hits on the second server); `a_refused_address_is_not_retried` (under 400 ms); `the_plain_client_still_reaches_local_names`.
- [ ] In `net_guard_test.rs`: `the_configured_proxy_host_may_be_local`; `proxy_host` for `http://localhost:7890`, `localhost:7890`, `http://u:p@proxy.lan:3128`, `""`; `64:ff9b::7f00:1`, `2002:7f00:1::`, `fec0::1` refused and `64:ff9b::101:101` allowed.
- [ ] In `providers_test.rs`: `self_hosted_client_reaches_localhost_by_name` with `ProviderHttp::new_direct`.
- [ ] Implement the resolver: refuse if the answer is empty or any address is not public, except hosts named in the six proxy variables. `build_public_client` is `build_client` plus this resolver. `send_with_retry` must not retry when the error's source chain holds `BlockedAddress`.
- [ ] Use it only where the UI or a server answer chooses the URL: a second client field in `CoverArtArchiveClient` (for `download_cover_from_url` and the non-Deezer branch of `verify_candidate_tracks`), YouTube `cover_http`, and `DownloadManager`.
- [ ] Keep every existing `ensure_public_https_url` call: IP literals never reach a resolver. Redact the URL in its error texts with `domain::redact::redact_urls`.
- [ ] `cargo test -p metadata -p providers -p downloads` passes. Commit `fix(metadata): check addresses when connecting to untrusted hosts`.

*Differs from the report: a resolver in `build_client` would cut off all online features for users of fake-IP DNS (198.18.0.0/15).*

**Task S1.2 (#3): the Download Hub accepts only public https**
- [ ] Failing test `download_urls_must_be_https_and_public`: `http://archive.org/x.flac`, `https://127.0.0.1/x`, `https://localhost/x`, `https://[::1]/x`, `https://192.168.1.10/x`, `file:///etc/passwd` are all `Err`.
- [ ] Call `ensure_download_url` first in `add_download_job`. `DownloadManager::new()` uses `for_untrusted_urls()`, which keeps the downloads crate's own client settings (30 s connect timeout, its User-Agent) and only adds the resolver. `HttpDownloadProvider::new()` is unchanged for models, tools and the updater.
- [ ] Change `downloadHub.directUrl` in all 11 locales from "HTTP / HTTPS" to HTTPS, and the crate doc in `lib.rs`.
- [ ] Commit `fix(downloads): accept only public https addresses in the download hub`.

*Differs from the report: the check does not go inside `HttpDownloadProvider`, which would break its local-server tests and the pinned-host callers.*

**Task S1.3 (#13): resolve links in download targets**
- [ ] Unix tests. The folder-link and `~/.ssh` cases fail today; the target-file links and the linked `models` folder pass today and guard the change: `a_folder_link_into_a_system_directory_is_refused`; `a_link_as_the_target_file_is_replaced_not_followed`; `a_dangling_link_as_the_target_file_can_be_replaced`. In `linked_home_test.rs`: `~/Music/evil -> ~/.ssh` refused; a linked `auralune/models` folder still allowed; `auralune/other -> ~/.ssh` refused.
- [ ] Move the I/O half of `resolve_for_write` from `commands/paths.rs` to `metadata::fs_util`; `commands/paths.rs` keeps a thin wrapper with today's messages.
- [ ] Validate in this order: the path as given (refuses `..`), then resolve the **parent** only and append the file name, then validate again. The second check also allows the resolved app folder, its `models` and its `bin`.
- [ ] The provider writes through the returned path. `cargo test -p auralune-desktop --test paths_contract_test` stays green unedited.
- [ ] Commit `fix(downloads): resolve links before writing a download`.

**Task S1.4 (#33-downloads): cancelling**
- [ ] Tests: `a_finished_download_is_listed_as_completed`; `cancelling_a_running_download_ends_it_and_leaves_no_files`; `a_download_can_be_cancelled_before_the_server_answers`; `cancelling_an_unknown_job_does_nothing`; `a_wrong_checksum_is_listed_as_failed`; `cancelling_one_download_leaves_the_others_running`. Use `127.0.0.1`, not `localhost`.
- [ ] The third fails today: `send().await` ignores the cancel flag for up to an hour. Poll the flag and `STALL_TIMEOUT` while waiting for headers, as the body loop does.
- [ ] In `manager.rs`, remove the cancel flag before `list.finish`.
- [ ] Commit `fix(downloads): cancel a download before the server answers`.

**Checks:** `cargo test -p metadata -p providers -p downloads`; `cargo test -p auralune-desktop --test downloads_command_test --test paths_contract_test --test updates_test --test ipc_contract_test`; `npm run lint && npm run typecheck && npm test`.

---

### S2: Library cleanup data loss (#2)

**Files:**
- C `crates/library/src/refresh/changed_paths.rs`
- M `crates/library/src/refresh/mod.rs`
- M `crates/library/src/lib.rs`
- M `crates/library/src/scanner/mod.rs`
- M `crates/library/src/scanner/save.rs`
- M `src-tauri/src/commands/library_refresh/mod.rs`
- T `crates/library/tests/folders_test.rs`
- T `crates/library/tests/refresh_test.rs`

**Produces:** `pub async fn refresh_changed_paths(scanner: &LibraryScanner, db: &Database, roots: &[PathBuf], paths: Vec<PathBuf>, backup_path: Option<PathBuf>) -> Result<RefreshSummary, LibraryError>`

The bug is wider than reported. Besides deleting the keeper when a merged copy goes, `run_watched_paths` loses plays and playlists on every rename inside a watched folder, treats an unplugged drive as deletion, and can match another song through percent-decoding. A plain scan of folder A also drops a song whose only surviving copy is in folder B.

- [ ] **S2.1** Failing tests in `folders_test.rs`: `a_deleted_merged_copy_leaves_its_track_alone`; `a_deleted_file_with_a_merged_copy_moves_to_it` (same id, `relinked` 1); `a_renamed_file_keeps_its_playlists`; `a_deleted_file_is_removed_after_a_backup`; `a_vanished_file_on_an_absent_drive_is_kept`; `a_changed_file_is_read_without_a_backup`; `an_unknown_vanished_path_changes_nothing`; `a_percent_in_a_vanished_name_never_removes_another_song`; `a_changed_album_tag_is_regrouped`.
- [ ] Implement `refresh_changed_paths`: split the paths into existing and vanished; a vanished path counts only on an **exact** match (`get_tracks_with_album_by_paths` or `aliases_among`). If one matches, run `refresh_library(…, RefreshMode::Quick, backup_path, …)` **first**, then `scan_paths_with_options` on existing files. Scanning first could relink plays to the wrong song. If the scan indexed anything, add its counts and then run `regroup()` and `tidy_after_scan` here: neither the scan nor the shared notify tail regroups albums.
- [ ] `run_watched_paths` keeps its signature and calls it with a `WATCH_BACKUP_PREFIX` backup. Share the "notify when changed" tail with `check_watched_folders` in one private helper. Do not call `check_watched_folders` itself: the library lock is not re-entrant.
- [ ] Do **not** change `find_track_ids_by_paths_or_uris`: playlist import and backup matching rely on its alias lookup.
- [ ] Commit `fix(library): keep songs whose merged copy was deleted or renamed`.
- [ ] **S2.2** Failing test in `refresh_test.rs`: `a_plain_scan_moves_a_track_to_its_copy_in_another_folder`; with both files gone, `removed_stale` is 1.
- [ ] In `remove_stale`, before marking a row stale, look for its aliases outside this scan, check that one exists, and promote it.
- [ ] Commit `fix(library): use a surviving copy before removing a song`.

**Checks:** `cargo test -p library`; `cargo test -p auralune-desktop --test library_refresh_test --test library_folders_test`.

---

### S3: Storage batching (#27, #28, #38)

**Files:**
- M `crates/storage/src/library_merge.rs`
- M `crates/storage/src/library/write.rs`
- M `crates/storage/src/library/edit.rs`
- M `crates/storage/src/library_reconcile/albums.rs`
- M `crates/storage/src/cover_lookup.rs`
- M `crates/storage/src/sql_helpers.rs`
- M `crates/storage/src/library_query/builder.rs`
- D `src/utils/tagValues.ts`
- T `crates/storage/tests/library_maintenance_test.rs`
- T `crates/storage/tests/database_crud_test.rs`
- T `crates/storage/tests/library_regroup_test.rs`

**Must not change:** behaviour or signatures of `promote_aliases`, `delete_alias_paths`, `aliases_among`, `merge_tracks_batch` (S2 uses them).

- [ ] **S3.1 (#27)** Tests: `merging_several_copies_keeps_one_cached_analysis` (one row, from the copy analysed last); `the_kept_songs_own_analysis_wins`.
- [ ] One statement per table, choosing exactly one source track: `UPDATE {table} SET track_id = ?1 WHERE track_id = (SELECT track_id FROM {table} WHERE track_id IN ({dup_list}) ORDER BY id DESC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM {table} WHERE track_id = ?1)`. A plain `IN` update moves every copy's rows and inflates the Recap counts.
- [ ] Commit `perf(storage): move cached analyses in one statement`.
- [ ] **S3.2 (#28)** Tests: `re_read_tags_are_saved_in_one_batch` (returns 2 for two known ids and one unknown; `tag_version` never goes down; the new composer is searchable); `found_covers_are_saved_and_end_the_cooldown`; `a_merged_album_keeps_the_cover_attempt_of_its_best_source`.
- [ ] Batch tags, disc numbers and covers with `json_each` CTEs, qualifying `tracks.id` and `albums.id`. Add `prune_empty_albums_conn(&mut SqliteConnection, &[i64])` to `sql_helpers.rs` and use it in `albums.rs`, `edit.rs` and `library_merge.rs`.
- [ ] Cover attempts keep **one statement per write**, choosing the first source in list order. `UPDATE OR IGNORE … IN (…)` would pick the lowest album id instead.
- [ ] Commit `perf(storage): batch tag, disc and cover updates`.
- [ ] **S3.3 (#38)** Delete `tagValues.ts`; reword the comment at `builder.rs:214` to name `domain::genre::split_genres`. Commit `chore(library): remove the unused tag value helper`.

**Checks:** `cargo test -p storage`; `cargo test -p library --test scanner_test --test writer_error_test`; `npm run lint && npm run typecheck`.

---

### S4: Release year in tags (#36)

**Files:**
- C `crates/domain/src/release_year.rs`
- M `crates/domain/src/lib.rs`
- M `crates/audio-engine/src/metadata_editor.rs`
- M `crates/library/src/tag_reader.rs`
- M `src/components/modals/TagEditorModal.tsx`
- C `crates/domain/tests/release_year_test.rs`
- T `crates/audio-engine/tests/it/metadata_editor_test.rs`
- T `crates/audio-engine/tests/it/tag_preservation_test.rs`

**Produces:** `domain::release_year::release_year<'a>(recording_date: Option<&'a str>, year: Option<&'a str>, original_date: Option<&'a str>) -> Option<u16>`

Worse than reported: a year typed for an MP3, M4A or WAV is never written, and any save of such a file clears the year in the library. Reading and writing must change together, or every save would cut `2019-05-03` down to `2019`.

- [ ] Confirm the resolved lofty version in `Cargo.lock` still maps `ItemKey::Year` as described (Vorbis, APE and ID3v1 have it; ID3v2, MP4 and RIFF do not).
- [ ] Failing tests. `release_year_test.rs`: `2019`, `2019-05-03`, `2019-05-03T07:00:00Z`, ` 2012/06 `, `20240115` are read; `""`, `abcd`, `99`, `0000` give `None`; order is recording date, year, original date. `tag_preservation_test.rs`: `a_title_edit_keeps_the_full_date` (flac, mp3, m4a). `metadata_editor_test.rs`: `an_edited_year_reaches_every_format`, `an_edited_year_replaces_an_old_full_date`, `a_cleared_year_stays_cleared`.
- [ ] `extract_track_year` in `tag_reader.rs` keeps its signature and calls the helper. Do not bump `CURRENT_TAG_VERSION`.
- [ ] Editor write: same year → touch no date field; changed → remove `Year`, set `RecordingDate`; cleared → remove both, and `OriginalReleaseDate` too if the helper still finds a year.
- [ ] Widen the year input to `min={1000} max={9999}`, or an old file could no longer be saved at all.
- [ ] Commit `fix(tags): read and write the release year in every format`.

**Checks:** `cargo test -p domain --test release_year_test`; `cargo test -p audio-engine --test it metadata_editor_test`; `cargo test -p audio-engine --test it tag_preservation_test`; `cargo test -p library --test scanner_test`; `npm run lint && npm run typecheck && npm test`.

---

### S5: Settings allowlist and command contract (#1 host part, #39)

**Files:**
- C `src-tauri/src/commands/ui_settings.rs`
- M `src-tauri/src/commands/mod.rs`
- M `src-tauri/src/commands/system.rs`
- M `src-tauri/src/commands/dsp/dynamics.rs`
- M `src-tauri/src/commands/dsp/equalizer.rs`
- M `src/api/settings.ts`
- M `skills/backend/tauri-ipc-feature/SKILL.md`
- T `src/api/settings.test.ts`
- T `src-tauri/tests/ipc_contract_test.rs`
- T `src-tauri/tests/app_state_test.rs`
- T `src-tauri/tests/backup_file_test.rs`

**Produces** (`commands/ui_settings.rs`): `UI_SETTING_KEYS`, `UI_READ_ONLY_SETTING_KEYS` (`&[&str]`); `ensure_ui_may_read(&str)`, `ensure_ui_may_write(&str) -> Result<(), CommandError>`; `readable_by_ui(HashMap<String, String>) -> HashMap<String, String>` (replaces `without_provider_secrets`).

- [ ] **S5.1 (#1)** Failing tests in `ipc_contract_test.rs`: `ui_setting_keys_match_the_frontend_lists` (set equality both ways, naming missing and stale keys); `the_ui_cannot_write_provider_or_library_settings` (every `PROVIDER_SECRET_KEYS` entry, `jellyfin_server_url`, `jellyfin_user_id`, `navidrome_server_url`, `search_active_provider`, `library.scanRoots`, `library.mountPoints`, `youtube_stream_quality`, an unknown key); `the_ui_reads_only_listed_settings`.
- [ ] In `settings.ts`, remove six keys no UI code uses: `navidrome_server_url`, `navidrome_username`, `playback_session_state`, `search_active_provider`, `youtube_account_label`, `update_last_checked`. Add `READ_ONLY_SETTING_KEYS = ['youtube_stream_quality'] as const` and `ReadableSettingKey`. `setSetting` takes `SettingKey`, `getSetting` takes `ReadableSettingKey`.
- [ ] Guard both commands before any database access or side effect. A refused key is `CommandError::validation`, not `Ok(None)`. The guard stays out of `storage`: Rust code writes internal keys through it.
- [ ] Keep `lastfm_*` and `listenbrainz_*` readable and writable, or scrobbling settings are lost.
- [ ] Update `app_state_test.rs` (uses the replaced function), `backup_file_test.rs:360-374` (cover both lists; its `> 40` threshold now passes by one, so lower it), `settings.test.ts:58-65` (uses a removed key).
- [ ] Commit `fix(settings): let the ui touch only its own settings`.
- [ ] **S5.2 (#39)** Failing test `every_command_returns_a_command_error`: scans `src-tauri/src` for `#[tauri::command]`, and also asserts that the number found equals the registered commands.
- [ ] Wrap `get_dynamics_presets`, `get_equalizer_presets`, `get_parametric_eq_presets`, `get_app_version`, `get_window_activity` in `Result<_, CommandError>`. They stay sync.
- [ ] Commit `refactor(ipc): return CommandError from every command`.

*Differs from the report: an allowlist copied from today's `SETTING_KEYS` would leave the same hole open for Navidrome.*

**Checks:** `cargo test -p auralune-desktop --test ipc_contract_test --test app_state_test --test backup_file_test`; `npx vitest run src/api src/hooks/useProvidersConfig.test.ts`; `npm run lint && npm run typecheck && npm run skills:check`.

---

### S6: Host playback and queue (#20, #18, #17, #4, #15, #35)

**Files:**
- M `src-tauri/src/commands/playback/commands.rs`
- M `src-tauri/src/commands/playback/transport.rs`
- M `src-tauri/src/commands/playback/paths.rs`
- M `src-tauri/src/commands/playback/desktop_sync/host_bridge.rs`
- M `src-tauri/src/commands/playback/desktop_sync/mpris.rs`
- M `src-tauri/src/commands/playback/radio_covers/resolution.rs`
- M `src-tauri/src/commands/stems/models.rs`
- M `src-tauri/src/commands/stems/projects/playback.rs`
- M `src-tauri/src/commands/dsp/presets.rs`
- M `src-tauri/src/commands/metadata/covers/apply.rs`
- M `src-tauri/src/commands/playlists/crud.rs`
- M `src-tauri/src/commands/queue/navigation.rs`
- M `src-tauri/src/commands/queue/edit.rs`
- M `src-tauri/src/setup/session.rs`
- M `src-tauri/src/setup/sound_profiles.rs`
- M `src/hooks/usePlaybackQueue.ts`
- T `src/hooks/usePlaybackQueue.test.ts`
- C `src-tauri/tests/playable_source_test.rs`
- C `src-tauri/tests/queue_index_test.rs`
- C `src-tauri/tests/queue_uris_test.rs`

**Produces:**
- `set_volume_internal(&AppState, f64, Option<Duration>) -> Result<(), CommandError>` and `async load_internal(&AppState, &str) -> Result<(), CommandError>` in `transport.rs`
- `PLAYABLE_EXTENSIONS` and blocking `playable_source(&str) -> Result<String, CommandError>` in `playback/paths.rs` (not `commands/paths.rs`, which S1 owns)
- `queue_row_to_play(&[QueueItem], usize, Option<&str>) -> Option<usize>`
- `FolderLimits { entries, tracks }` and blocking `expand_queue_uris(Vec<String>, &FolderLimits) -> Result<Vec<String>, CommandError>`

- [ ] **S6.1 (#20)** Extract both `*_internal` functions; `set_volume`, `load_file` and `HostPlaybackBridge` become thin callers. `open_uri` runs `load_internal` through `rt.block_on`, then `play_internal`. It is only ever called from blocking threads; say so in its doc. Commit `refactor(player): share volume and load between ui and desktop controls`.
- [ ] **S6.2 (#18)** Failing tests in `playable_source_test.rs`: `network_and_provider_addresses_pass_through`; `a_file_uri_with_spaces_and_non_ascii_resolves_to_its_path`; `a_relative_path_resolves`; `wma_and_webm_are_playable`; `a_playlist_a_text_file_and_a_folder_are_refused`; `a_missing_file_is_not_found`; Unix `a_song_link_to_a_private_file_is_refused`.
- [ ] `PLAYABLE_EXTENSIONS` is `AUDIO_EXTENSIONS` plus `wave wma webm weba mka mp4`. If only the extension fails and the raw path is a library track, accept it. Load through the returned path but give `resolve_queue_item` the original string. Commit `fix(player): check local files before loading them`.
- [ ] **S6.3 (#17)** Move engine calls that wait on `engine.inner` off Tokio workers: `load_file`, `update_mpris_metadata` (re-check `is_latest_metadata` after the new await), `load_track_stems`, the three calls in `stems/projects/playback.rs`, `set_active_track`, `enqueue_and_play_files`, `save_dsp_preset`, both Discord cache calls in `covers/apply.rs:73-77`, the radio cover task, the state read in the sound profile watcher (`setup/sound_profiles.rs:354`), `SessionSaver` (snapshot still under `write_gate`), `save_queue_as_playlist`.
- [ ] `get_stem_mixer_state`, `get_stem_project_live_mix` and the preset read use `run_in_order`, **not** `spawn_blocking`: a view opened right after a change must read the new value. Commit `perf(player): keep engine locks off the async workers`.
- [ ] **S6.4 (#4)** Leave `set_volume` sync. Add a doc comment like the one on `start_visualizer`: it takes no pipeline lock (atomics, the fader's short mutex, one property) and must keep the order of a fast drag. Commit `docs(player): explain why set_volume is not async`.
- [ ] **S6.5 (#15)** Failing tests in `queue_index_test.rs`: `the_row_at_the_index_wins_when_its_id_matches`; `a_moved_row_is_found_by_its_id`; `a_removed_row_is_not_replaced_by_its_neighbour`; `without_an_id_the_index_is_used`. In `usePlaybackQueue.test.ts`: a `not_found` error reverts the index, fetches the queue again and notifies.
- [ ] Return `CommandError::not_found("This track is no longer in the queue")` before touching the engine. The hook refreshes the queue on error and on `null`; without that the stale row fails on every click. Commit `fix(queue): do not play a neighbour of a removed track`.
- [ ] **S6.6 (#35)** Failing tests in `queue_uris_test.rs`: `a_folder_gives_its_audio_files_at_any_depth`; `a_folder_over_the_track_limit_is_refused`; `a_folder_with_too_many_other_entries_is_refused`; `the_filesystem_root_is_refused`; `files_sent_one_by_one_have_no_limit`; `web_addresses_pass_and_missing_files_are_skipped`.
- [ ] Each folder passes `validate_library_folder`; limits are 200 000 entries and 10 000 tracks per call. Going over is an error, never a silent cut. Commit `fix(queue): limit how far a dropped folder is searched`.

**Checks:** `cargo test -p auralune-desktop --test playable_source_test --test queue_index_test --test queue_uris_test --test commands_dto_test --test saver_close_test --test session_restore_test --test radio_covers_test --test ipc_contract_test -- --test-threads=1`; `cargo test -p desktop-integration`; `npx vitest run src/hooks/usePlaybackQueue.test.ts`; `npm run lint && npm run typecheck`.

---

### S7: Engine end of track (#33-bus, #5, #25)

**Files:**
- M `crates/audio-engine/src/pipeline/bus/mod.rs`
- M `crates/audio-engine/src/pipeline/bus/eos.rs`
- M `crates/audio-engine/src/pipeline/gapless.rs`
- M `crates/audio-engine/src/pipeline/mod.rs`
- M `crates/audio-engine/src/pipeline/graph.rs`
- M `crates/audio-engine/src/pipeline/queue_ops.rs`
- M `crates/audio-engine/src/pipeline/track_switch.rs`
- M `crates/audio-engine/src/pipeline/reverb.rs`
- M `crates/audio-engine/src/lib.rs`
- C `src-tauri/src/commands/playback/engine_events.rs`
- M `src-tauri/src/commands/playback/mod.rs`
- M `src-tauri/src/commands/playback/status.rs`
- M `src-tauri/src/setup/playback_ticker.rs`
- M `src-tauri/src/setup/app_init.rs`
- T `crates/audio-engine/src/pipeline/bus/bus_test.rs`
- T `crates/audio-engine/tests/it/eos_transition_test.rs`
- T `crates/audio-engine/tests/it/main.rs`
- C `crates/audio-engine/tests/it/reverb_toggle_test.rs`
- T `src-tauri/tests/playback_ticker_test.rs`

**Produces:** `audio_engine::EosTicket` (private `load_generation`, `source_gen`, `seek_seq`), `PlayerEvent::EosPending(EosTicket)`, `AudioEngine::set_defer_eos(bool)` (renames `set_defer_remote_eos`), `AudioEngine::finish_eos(EosTicket) -> Vec<PlayerEvent>`.

- [ ] **S7.1 (#33-bus)** Failing tests in `bus_test.rs`: `a_deferred_seek_that_never_lands_gives_the_sound_back`; `a_deferred_seek_still_within_its_time_stays_muted`; `a_timed_out_seek_leaves_a_running_fade_in_alone`; `an_async_done_without_a_waiting_seek_changes_nothing`. Backdate `deferred_seek_started_at` with `checked_sub`; do not wait 8 s.
- [ ] Name the limit `DEFERRED_SEEK_TIMEOUT`. On timeout also reset `base_media_pos` and `base_sink_pts` to zero, or the shown position sticks at the target. Commit `fix(engine): show the right position after a seek times out`.
- [ ] **S7.2 (#5)** Failing tests in `bus_test.rs`: `a_deferred_end_of_track_changes_nothing_until_the_host_finishes_it`; `a_song_picked_before_the_deferred_end_of_track_runs_wins`; `stop_before_the_deferred_end_of_track_runs_stays_stopped`; `a_second_end_of_track_is_ignored_while_one_is_pending`; `stop_after_current_is_honoured_when_the_end_of_track_is_deferred`; `a_remote_next_track_is_still_handed_over_as_advance_pending`; `a_missing_next_file_is_reported_and_skipped_when_deferred`; `a_seek_back_before_the_deferred_end_of_track_runs_wins`; `an_end_of_track_during_the_deferred_load_is_not_lost`; `a_deferred_repeat_gives_way_to_a_song_that_is_still_resolving`. In `eos_transition_test.rs`: `a_deferred_repeat_does_not_replace_a_song_picked_meanwhile`. In `playback_ticker_test.rs`: `a_stopped_status_that_is_loading_keeps_the_fast_tick`.
- [ ] With the flag on, `handle_eos` emits one `EosPending` and changes **no** state. Its current body moves to a private `run_eos`, called directly when the flag is off (the default, which every other engine test relies on) and by `finish_eos`, which returns nothing if a newer load, switch or seek happened.
- [ ] A pending mark makes a second end of track a no-op. `finish_eos` clears it when it takes the ticket, stale or not, **before** `run_eos` starts, so the end of a very short next track is not lost. Do not use `source_gen` for this: a repeated stem mix keeps it.
- [ ] In `advance_after_eos`, drop the leading `mark_stopped()` and set it only in the `AdvancePending` branch.
- [ ] `finish_replay` returns `Ok(false)` before its own load when the current address changed **or** `is_changing_track()` (`gapless.rs`, made `pub(super)`) is true: the address stays the old one while a picked song fades out or resolves. The advance retry loop stops if a newer load started.
- [ ] Host: share event handling between the ticker and a `spawn_blocking` task in `engine_events.rs`; skip it while the app is stopping. `next_interval` keeps the fast tick while `is_loading`.
- [ ] Commit `perf(engine): load the next track off the playback ticker`.
- [ ] **S7.3 (#25)** Test `toggling_reverb_with_a_stalled_output_returns_quickly` (under 600 ms, applied once the output runs again). Name the waits `RELINK_WAIT_PAUSED` = 20 ms and `RELINK_WAIT` = 250 ms (was 1000). Keep the wait synchronous. Fix the stale comment at `graph.rs:228`. Commit `perf(engine): wait less for a stalled reverb switch`.

*Differs from the report (#5): sending every track through `AdvancePending` marks the player stopped for the whole load and loses the per-track error message. Here only the short teardown can show as stopped, with `is_loading` set, as in a manual skip.*
*Differs from the report (#25): parking the reverb from the probe could leave a dead element in the live chain.*

**Checks:** `cargo test -p audio-engine -- --test-threads=1`; `cargo test -p auralune-desktop --test playback_ticker_test --test session_restore_test -- --test-threads=1`.

---

### S8: Restore, safety copies, file commands (X1, X2, X3, #34, #10, #11, #7, #8)

**Files:**
- M `src-tauri/src/commands/renamer.rs`
- M `src-tauri/src/commands/metadata/tags.rs`
- M `src-tauri/src/commands/backup/mod.rs`
- M `src-tauri/src/commands/maintenance/mod.rs`
- M `src-tauri/src/setup/pending_maintenance.rs`
- M `src-tauri/src/setup/database_swap.rs`
- M `.config/nextest.toml`
- C `src-tauri/tests/file_commands_test.rs`
- T `src-tauri/tests/maintenance_test.rs`

**Produces:**
- `rename_tracks(&Database, &Arc<AudioEngine>, Vec<(i64, String)>, bool) -> Result<usize, CommandError>`
- `save_track_tags(&Database, &Arc<AudioEngine>, i64, &str, TrackMetadataFullDto) -> Result<(), CommandError>`
- `old_database_waits(&Path) -> bool`
- `prepare_restore(db, data_dir, path, parts, interface, update_waiting: bool) -> Result<Option<String>, CommandError>`

- [ ] **S8.1 (#7, X1, X2)** Extract `rename_tracks` with unchanged behaviour; the command keeps the library lock for the whole batch and its first doc line.
- [ ] Tests in `file_commands_test.rs` (engine built with `AudioEngine::with_sink`, a fakesink): `a_rename_moves_the_file_and_the_library_follows`; `a_rename_can_create_folders_below_the_song`; `targets_outside_the_folder_or_with_another_ending_are_refused`; `an_existing_file_is_kept_unless_overwriting_is_allowed`; `one_bad_item_does_not_stop_the_others`; Unix `a_link_is_never_replaced_nor_followed_out_of_the_folder`. Add `file_commands` to the serial list in `.config/nextest.toml`. Commit `test(library): cover the file renamer`.
- [ ] Failing tests, both with overwriting allowed: `two_songs_with_one_target_never_replace_each_other` (returns 1, both contents still exist); `a_file_of_another_library_track_is_not_overwritten`; `a_merged_copy_is_not_overwritten`. Also `a_name_freed_earlier_in_the_batch_can_be_used` and `two_songs_swapping_names_are_both_kept`.
- [ ] Skip an item whose resolved target was already produced in this batch or belongs to another library track. Ask the database just before each rename, not the map read before the batch: `get_track_by_path(target)` with another id, or a hit in `aliases_among`. A case-only rename of the same track is allowed. Compare without case where `REQUIRES_HANDLE_RELEASE_BEFORE_WRITE` is true. Commit `fix(library): never rename one song over another`.
- [ ] **S8.2 (#8)** Extract `save_track_tags`; regroup and the event stay in the command, after success. Tests: `edited_tags_reach_the_file_and_the_library`; `tags_are_only_written_to_the_file_of_the_track`; `an_unknown_track_is_not_found`; `a_failed_write_leaves_the_library_as_it_was`; `a_file_uri_names_the_same_track`. Commit `test(tags): cover saving edited tags`.
- [ ] **S8.3 (#10, X3)** Tests in `maintenance_test.rs` with real WAL data (copy the open database's files; assert the `-wal` is not empty; a control shows the main file alone lacks the value): `a_restore_cut_short_brings_the_write_ahead_log_back`; `a_restore_cut_short_before_the_log_moved_is_undone`; `the_old_write_ahead_log_does_not_reach_the_restored_copy`; `an_unusable_copy_keeps_the_write_ahead_log`.
- [ ] Failing test `a_library_that_cannot_be_brought_back_is_never_replaced_by_an_empty_one`: `open_database` errors, no new database exists and `.previous` is untouched. To make the rename fail even for root, block a companion: `.previous-shm` is a directory and `<db>-shm` a file (Unix only). Failing test `a_waiting_library_survives_a_pending_restore_copy`: the job file is still there too.
- [ ] In `open_database`, return an error while `old_database_waits` (main file missing, `.previous` exists), at two points: right after `finish_interrupted_swap` and **before** `take_job`, and again after `restore_copy`. A guard only before `Database::open` is too late: a pending restore would swap its copy in and delete `.previous`. `app_init.rs` already shows it as a startup error. Commit `fix(maintenance): never start empty over a waiting library`.
- [ ] **S8.4 (#11)** Tests: `a_database_sqlite_cannot_copy_is_kept_as_it_is` (close the pool first, so `VACUUM INTO` fails); `a_healthy_database_is_copied_the_normal_way`; `the_raw_copy_has_the_latest_changes`; `without_any_copy_the_error_says_nothing_was_changed`; `the_raw_copy_spares_the_one_in_use`. Commit `test(maintenance): cover the copy of a damaged library`.
- [ ] **S8.5 (#34)** Failing tests through `prepare_restore`: `a_restore_that_needs_a_restart_is_refused_before_anything_is_written`; `parts_restored_live_ignore_a_waiting_update`.
- [ ] Make `ensure_can_restart` `pub(super)`. Check early in `restore_safety_copy`, and in `restore_backup` **only when a part needs a restart**. Keep the late check in `restart_for`. Delete the staged file when a later step fails. Commit `fix(backup): refuse a restore before writing when an update waits`.

**Checks:** `cargo test -p auralune-desktop --test file_commands_test --test maintenance_test --test backup_file_test --test ipc_contract_test -- --test-threads=1`.

---

### S9: Log redaction and updater tests (#14, #9)

**Files:**
- M `src-tauri/src/logging/redact.rs`
- M `src-tauri/src/updater/install.rs`
- C `src-tauri/src/updater/install_test.rs`
- T `src-tauri/tests/logging_test.rs`
- T `src-tauri/tests/updates_test.rs`

- [ ] **S9.1 (#14)** Failing tests: `sanitize_redacts_prefixed_setting_names`; `sanitize_redacts_emby_token_in_header_tuple_and_structure_forms`; `sanitize_redacts_camel_case_keys`; `sanitize_looks_past_a_word_that_only_starts_like_a_key` (`used 3 tokens, token=v`); `sanitize_redacts_a_whole_cookie`; `sanitize_twice_changes_nothing`; `sanitize_keeps_harmless_words` (`max_tokens=4096`, `token_count=3`, `cookies_file_path=/x`).
- [ ] In `redact_secret_kv_pairs`: accept `_`, `-` and camelCase as a left boundary; check every occurrence of a key, not only the first; treat `cookie` as a key whose bare value runs to the end of the line; skip `Some(` and `(string)`; copy an existing `[REDACTED]` through; accept the quoted tuple form; skip `::`.
- [ ] Commit `fix(logging): redact prefixed and camel case secrets`.

*Differs from the report: adding names to the list is not enough, because the `_` check still rejects them. `crates/domain/src/redact.rs` needs no change.*

- [ ] **S9.2 (#9)** Split `download_and_replace` into the unchanged public entry, a private `install_asset` (address check first) and a private `fetch_and_replace` (no check, reached only by the companion test).
- [ ] `install_test.rs` with a local server: `a_url_outside_github_is_refused_before_anything_is_touched` (0 hits); `a_verified_download_replaces_the_app` (0o755 on Linux); `a_wrong_checksum_keeps_the_old_app`; `a_download_that_is_not_an_app_keeps_the_old_one_and_removes_the_work_file`; `an_http_error_keeps_the_old_app`; `a_stale_work_file_is_replaced`.
- [ ] `updates_test.rs`, Linux only: `finalize_makes_the_appimage_executable_and_replaces_the_old_file`; `finalize_refuses_a_file_that_is_not_elf`; `finalize_reports_a_missing_work_file`; `finalize_reports_a_failed_replacement`.
- [ ] Commit `test(updater): cover download, checks and replacement`.

**Checks:** `cargo test -p auralune-desktop --lib updater::install`; `cargo test -p auralune-desktop --test logging_test --test updates_test`.

---

### S10: Frontend live state and small fixes (#16, #6, #24, #30, #37)

**Files:**
- M `src/hooks/useSleepTimer.ts`
- M `src/hooks/useSeekAndLoop.ts`
- M `src/hooks/useVolumeController.ts`
- M `src/hooks/usePlaybackStatusSync.ts`
- M `src/hooks/usePlaybackController.ts`
- M `src/state/livePlayback.ts`
- M `src/components/player/spectrum/modes/ferrofluid.ts`
- M `src/contexts/createDomainContext.tsx`
- T `src/hooks/useSleepTimer.test.ts`
- T `src/hooks/usePlaybackController.test.ts`
- T `src/components/player/spectrum/modes.test.ts`
- T `src/contexts/createDomainContext.test.tsx`

- [ ] **S10.1 (#16)** Failing tests: `a muted player stays muted through the fade and after it`; `starting a new timer during the fade brings the original volume back first`.
- [ ] Capture with `preFadeVolumeRef.current ??= currentVolume(currentStatus.volume)` and multiply that. `null` still means "not captured". Share one restore function between set, cancel and end. Commit `fix(player): keep a muted player muted when the sleep timer ends`.
- [ ] **S10.2 (#6)** Rewrite the volume and seek tests that expect `setStatus`: volume and seek publish to `livePlayback` and never touch App state. Add `smooth jump ends on the exact target without an App commit` and `mute after a drag restores the dragged level`.
- [ ] Drop `setStatus` from the options of `useSeekAndLoop` and `useVolumeController`, and the status clone from the progress handler. **Keep** the once-a-second `statusRef` write at `usePlaybackStatusSync.ts:68`. Correct the header of `livePlayback.ts`. Commit `perf(player): keep seek and volume out of App state`.
- [ ] **S10.3 (#24)** Failing test `reads the status when events stop, but not while the window is hidden`. Replace the interval with `useVisibleInterval`; the first read on mount stays unconditional, or a start in the tray shows an empty player. Commit `fix(player): use window activity for the status watchdog`.
- [ ] **S10.4 (#30)** Test: after a wide frame, a narrow frame matches a fresh runtime. Fill `rt.scratch('ferro:x', n)` and `rt.scratch('ferro:h', n)` once per row; loop to `n`, never to the buffer's length. Commit `perf(visualizer): stop allocating per spike in ferrofluid`.
- [ ] **S10.5 (#37)** Test `does not render readers when the provider renders with an equal value`. Run `useShallowMemo(value)` first, then split in a `useMemo`. **Keep** both inner `useShallowMemo` calls and leave `AppProviders.tsx` alone: the report's version would re-render the whole app. Commit `perf(contexts): split a domain only when it changed`.

**Checks:** `npm run lint && npm run typecheck && npm test`.

---

### S11: Frontend boundaries and barrels (#23, #22)

**Files:**
- D `src/components/charts/index.ts`
- D `src/components/track-table/index.ts`
- M `src/components/modals/TrackStatsModal.tsx`
- M `src/components/modals/recap/slides/RhythmSlide.tsx`
- M `src/views/stats/sections/TopChartsSection.tsx`
- M `src/views/stats/tabs/OverviewTab.tsx`
- M `src/views/stats/tabs/SoundTab.tsx`
- M `src/views/stats/tabs/RhythmTab.tsx`
- M `src/views/stats/tabs/LibraryTab.tsx`
- M `src/views/library/sections/useLibraryVirtualRows.ts`
- M `src/views/library/sections/LibraryTracksView.tsx`
- M `src/views/library/sections/LibraryTrackRow.tsx`
- M `src/views/playlists/sections/PlaylistTrackRow.tsx`
- M `src/views/playlists/sections/PlaylistTrackTable.tsx`
- M `src/views/player/sections/queue/QueueRow.tsx`
- M `src/views/player/sections/queue/useQueuePanelController.ts`
- M `src/views/player/sections/PlayerQueuePanel.tsx`
- M `src/views/downloads/DownloadsWindow.tsx`
- M `src/views/stems/StemProjectsLibraryView.tsx`
- M `src/views/library/LibraryView.tsx`
- M `src/components/layout/viewHosts/LibraryViewHost.tsx`
- M `src/views/library/sections/LibraryArtistsView.tsx`
- M `src/components/modals/StemProjectStudioModal.tsx`
- C `src/hooks/downloadsWindowActions.ts`
- C `src/hooks/useStemProjects.ts`
- C `src/components/modals/stem-studio/useStemProjectStudio.ts`
- C `src/hooks/downloadsWindowActions.test.ts`
- C `src/hooks/useStemProjects.test.ts`
- C `src/components/modals/stem-studio/useStemProjectStudio.test.ts`
- T `src/components/charts/charts.test.tsx`
- T `src/views/library/sections/LibraryArtistsView.test.tsx`
- T `src/components/modals/StemProjectStudioModal.test.tsx`

- [ ] **S11.1 (#23)** Point every import at its own module, then delete both barrels. `RankChip` and `BarListItem` live in `charts/BarList`; row sizes in `track-table/rowStyles`; gutters in `track-table/useTrackTableFit`. Leave `components/ui`, `player/spectrum` and `player/ambienceScenes` alone. Commit `refactor(ui): import charts and track tables from their modules`.
- [ ] **S11.2 (#22, downloads window)** Tests: `plays only after the file loaded`; `a failed load does not call play or reject`. Move the calls to a module constant `DOWNLOADS_WINDOW_ACTIONS` with a catch on each. That window has no `AppProviders`, so no context hook works there.
- [ ] **S11.3 (#22, artists)** Use the existing `handleAddUrisToQueue` prop instead of `refreshQueue`, and drop the local message, which would otherwise show twice. Make `handleAddUrisToQueue` required in `LibraryViewProps`, and remove `refreshQueue` there and in `LibraryViewHost`. Update `LibraryArtistsView.test.tsx`.
- [ ] **S11.4 (#22, stem projects)** `useStemProjects(loc)` owns the list, progress, delete and rename. Tests: `loads and reports a failed read`; `a ready event reloads`; `progress updates only its own project`; `a failed rename keeps the editor open`; `delete removes the row only after success`.
- [ ] **S11.5 (#22, stem studio)** `useStemProjectStudio` owns all ten calls and moves its refs together. Tests: `loads the stems once per opened project`; `a slow answer for another project is ignored`; `a mix saved with master volume 0 loads as 0` (fixes `|| 1.0` at line 332). Commit each subtask as `refactor(<area>): …`.

About 38 more view and modal files call `invoke()` directly. They are out of scope.

**Checks:** `npm run lint && npm run typecheck && npm test`.

---

### S12: Provider clients (#1 Jellyfin part, #33-jellyfin, #32)

**Files:**
- M `crates/providers/src/jellyfin/client.rs`
- M `crates/providers/src/youtube/innertube.rs`
- C `crates/providers/tests/common/mod.rs`
- C `crates/providers/tests/innertube_http_test.rs`
- T `crates/providers/tests/jellyfin_test.rs`

**Produces:** `JellyfinClient::require_configured(&self, &JellyfinConfig) -> Result<String, ProviderError>` (was `&str`); `InnerTubeClient::with_base_urls(music, web) -> Self`.

- [ ] **S12.1** Shared mock server in `tests/common/mod.rs` that reads whole requests, records them and lets the path choose the status. Never answer 429, 502, 503 or 504 in these tests: the client retries them with pauses.
- [ ] **S12.2 (#33-jellyfin)** Tests: `sign_in_refuses_empty_credentials_without_a_request`; `sign_in_refuses_an_invalid_address`; `rejected_credentials_are_an_auth_error`; `a_failing_server_is_a_network_error`; `a_reply_that_is_not_json_is_a_network_error`; `a_sign_in_reply_without_token_or_user_is_an_auth_error`; `an_expired_session_asks_to_sign_in_again`. Commit `test(providers): cover jellyfin sign-in failures`.
- [ ] **S12.3 (#1)** Failing test `a_stored_server_url_is_checked_before_the_token_is_sent` (`ftp://nas`, `http://user:pass@host`); plus `lan_http_servers_keep_working` (`http://192.168.1.50:8096/`, `http://localhost:8096`, `https://host/jellyfin/`). The empty check stays first, so a signed-out user still sees "not configured". Never use `ensure_public_https_url` here. Commit `fix(providers): check the stored jellyfin address`.
- [ ] **S12.4 (#32)** Add `with_base_urls`; replace only request addresses, and keep `Origin`, `Referer` and the `SAPISIDHASH` input on the constants. Tests in `innertube_http_test.rs`: cookie check (missing `SAPISID` sends nothing; good cookie returns the account and sends the right headers; 401/403 → `Auth`; 500 and bad JSON → `Network`); start page (keys are used; fallback without them; two callers fetch once); search (fallback on 500 and on no results; not used when there are results; the first error is reported when both fail; a signed-in 401 is `Auth`). Do not pin what a **guest** 403 does. Commit `test(providers): cover youtube music requests`.

**Checks:** `cargo test -p providers`.

---

## Wave 2

Both streams start from the merged and checked Wave 1.

### S13: Covers (#29, #31, #17 last call)

**Files:**
- M `crates/metadata/src/cover_archive/mod.rs`
- M `crates/metadata/src/cover_archive/stores.rs`
- M `crates/metadata/src/cover_archive/musicbrainz.rs`
- M `crates/metadata/src/cover_io.rs`
- M `src-tauri/src/setup/background_covers.rs`
- M `src-tauri/src/state.rs`
- M `src-tauri/src/commands/system.rs`
- M `src-tauri/src/commands/integrations/search/runtime.rs`
- M `src-tauri/src/media_protocol/mod.rs`
- M `src-tauri/src/media_protocol/covers.rs`
- M `src-tauri/src/media_protocol/provider_covers.rs`
- C `src-tauri/src/setup/background_covers_test.rs`
- C `src-tauri/src/media_protocol/covers_test.rs`
- C `src-tauri/src/media_protocol/provider_covers_test.rs`
- T `src-tauri/tests/app_state_test.rs`
- T `crates/metadata/tests/cover_search_ladder_test.rs`
- T `crates/metadata/tests/cover_art_archive_test.rs`

**Produces:** `CoverArtArchiveClient::sent_requests(&self) -> u64`; `SettingsCache.auto_fetch_covers: AtomicBool`; `ProviderRuntime::ready_registry(&self) -> Arc<ProviderRegistry>` (async).

- [ ] **S13.1 (#29)** Tests: `requests_without_an_answer_still_count_as_sent`; `a_cached_search_sends_nothing`; `own_sent_requests_do_not_include_other_handles`; `progress_is_paced`; extend `mirrored_settings_are_on_unless_switched_off`.
- [ ] Count a request just before it is sent, on every path. The existing `answered_requests()` misses timeouts and 429, so using it would drop the pause exactly when a store is limiting us.
- [ ] The worker pauses only if the count changed and another album follows. Send progress at most every 150 ms, always with the first and the final event: today the sleep is what limits those events.
- [ ] In `set_app_setting`, store the mirror before notifying, and also when switched off. Keep the check per album, so switching off stops a running pass.
- [ ] Wrap the Discord cover sync call at `background_covers.rs:365` in `spawn_blocking` (#17).
- [ ] Commit `perf(covers): pause only after a real request`.
- [ ] **S13.2 (#31)** Pass `&ProviderRuntime` instead of `&AppState` in `provider_covers`; extract `store_cover`, `cover_extension`, `album_cover_sources` and `track_cover_sources`. The registry is still awaited only after a cache miss.
- [ ] Companion tests: `requests_for_one_cover_download_it_once`; `a_failed_download_is_tried_again_by_the_next_request`; `a_cover_up_to_the_size_limit_is_kept_and_one_byte_more_is_refused`; `the_mime_type_picks_the_extension`; `an_uncached_cover_is_not_written_and_runs_one_at_a_time`; `storing_a_cover_trims_the_oldest_but_keeps_the_new_one`; `a_cached_cover_is_sent_whole_with_its_etag`; `a_matching_etag_gives_304_without_a_body`; `head_reports_the_length_without_a_body`; `remote_and_empty_album_covers_have_no_local_source`; `a_track_falls_back_from_the_album_cover_to_its_own_audio_file`.
- [ ] Do not call `init_app_data_dir` in them (process-wide). `CurrentCover` stays untested: it needs a full engine. Do not pin how a non-image answer is stored.
- [ ] Commit `test(covers): cover provider and local cover serving`.

**Checks:** `cargo test -p metadata`; `cargo test -p auralune-desktop --lib media_protocol`; `cargo test -p auralune-desktop --lib background_covers`; `cargo test -p auralune-desktop --test media_protocol_test --test app_state_test`.

---

### S14: Platform env shim (#19)

**Files:**
- D `src-tauri/src/setup/linux_env.rs`
- M `src-tauri/src/setup/mod.rs`
- M `src-tauri/src/setup/app_init.rs`
- M `src-tauri/src/commands/tools/mod.rs`
- M `src-tauri/src/commands/tools/auto_update.rs`
- M `src-tauri/src/commands/tools/install.rs`
- M `src-tauri/src/commands/tools/versions.rs`
- M `src-tauri/src/commands/ytdlp_downloads/args.rs`
- M `src-tauri/src/commands/ytdlp_downloads/probe.rs`
- M `src-tauri/src/commands/ytdlp_downloads/manager/mod.rs`
- M `src-tauri/src/commands/ytdlp_downloads/manager/runner.rs`
- M `src-tauri/src/commands/integrations/search/registry.rs`
- M `src-tauri/src/commands/integrations/search/auth_browser.rs`
- M `src-tauri/src/commands/integrations/search/resolution.rs`
- M `crates/providers/src/youtube/ytdlp.rs`
- D `src-tauri/tests/linux_env_test.rs`
- C `src-tauri/tests/platform_env_test.rs`
- T `src-tauri/tests/tools_test.rs`

- [ ] Replace every `crate::setup::<env item>` with `crate::platform::env::<env item>`, then delete the shim and both re-export blocks. The shim is not dead: 11 production files use it.
- [ ] `git mv` the test file and keep its `#![cfg(target_os = "linux")]`.
- [ ] Check that each name is exported by `platform/env/mod.rs`, not only `linux.rs`: Windows cannot be compiled here.
- [ ] Commit `refactor(platform): use platform::env directly`.

**Checks:** `cargo test -p auralune-desktop --test platform_env_test --test tools_test --test ytdlp_downloads_test`.

---

## Wave 3

### Task Z: Docs, changelog, full verification (controller)

**Files:** `AGENTS.md` files, `docs/architecture.md`, `docs/developer/*.md`, `src/data/changelog/unreleased.json`. No code.

- [ ] Apply the streams' "Docs notes":
  - `src-tauri/AGENTS.md`: settings allowlist; `set_volume` as an ordered sync exception; `platform/env`; end-of-track handling
  - `crates/AGENTS.md`: when to use the guarded client; download targets are resolved
  - `src/AGENTS.md`: a new setting also goes in `ui_settings.rs` and `setting_class.rs`; `OnboardingHost` reads contexts
  - `docs/developer/`: `rust-architecture.md`, `tauri-commands.md`, `frontend-architecture.md`, `architecture-guide.md`, `testing.md`
- [ ] `npm run ipc:docs`, then `npm run ipc:check`. No stream edits `tauri-commands-index.md`; it is generated.
- [ ] Changelog entries in English and Polish with `npm run changelog:add`: #2 (songs keep plays and playlists when a copy is deleted or a file renamed), #36 (release year), #16 (sleep timer), X1/X2 (renaming), #15 (queue), #3 (Download Hub is https only). Then `npm run changelog:validate`.
- [ ] `./tests/run_all_tests.sh --fix`: 0 errors, 0 warnings. Compare with the Task 0 baseline.
- [ ] One fresh reviewer reads the whole diff against this plan, looking for effects between streams.
- [ ] Report which checks could not run. Windows code is not compiled here.
- [ ] Remove the lanes and local `audit/*` branches.

## Not in this plan

Small issues seen on the way. None is needed for the fixes above.

- A guest refused by YouTube Music search (401/403) never gets the web fallback its comment promises.
- A server's error page can be stored for good as a cover image.
- Covers searched while offline are not retried for 7 days.
- `build_direct_client` has no redirect rule, so a redirect can carry `X-Emby-Token` to another host. reqwest 0.13.5 drops only the standard auth and cookie headers on such a redirect. **Worth fixing soon**; a fix must keep http→https and same-host redirects.
- The Deezer check in `stores.rs:149` compares a prefix, not the host.
