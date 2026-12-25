# Test debt report (2026-12-25)

A pass over the whole workspace: where the tests do not reach, what was added, which tests fail now and then, and what is left. Measured on `dev` between `3d94635a` and `11fb3514`.

## How coverage was measured

- **Rust**: the whole suite built with `-C instrument-coverage` and read with the system `llvm-cov` (same LLVM major as the pinned rustc, so no extra tool was installed). Line coverage per file. `llvm-cov` warned about 1,747 functions with mismatched data, so a file can read a few lines lower than it is; every gap acted on below was confirmed by reading the tests.
- **Frontend**: no coverage package is installed, so a scratch setup file recorded which named functions ran, through the V8 inspector. It counts functions, not lines, and it does not see functions nested in a function that never ran.

Neither recorder is in the repository.

## Coverage map

Rust line coverage before this pass:

| Crate | Lines covered | |
|---|---|---|
| `storage` | 9,215 / 9,669 | 95.3% |
| `downloads` | 270 / 291 | 92.8% |
| `sound-embed` | 269 / 293 | 91.8% |
| `library` | 2,150 / 2,368 | 90.8% |
| `lyrics-text` | 261 / 289 | 90.3% |
| `domain` | 5,249 / 5,861 | 89.6% |
| `audio-engine` | 9,577 / 11,114 | 86.2% |
| `dsp-soundtouch` / `dsp-rubberband` | 271 / 335 | 81% |
| `metadata` | 2,704 / 3,649 | 74.1% |
| `providers` | 3,296 / 5,061 | 65.1% |
| **`src-tauri` (host)** | 8,683 / 24,090 | **36.0%** |
| **`desktop-integration`** | 555 / 1,741 | **31.9%** |
| Total | 42,673 / 64,934 | 65.7% |

Frontend: 2,761 of 3,458 named functions ran (79.8%). The ones that never ran are mostly event handlers of dialogs and menus.

The data layer is well covered. The debt is in the host: most files under `src-tauri/src/commands/` are at 0%, because a `#[tauri::command]` function takes `State<AppState>` or an `AppHandle` and no test builds those.

## Untested paths, by what breaks if they are wrong

| # | Path | Covered | If it is wrong | State |
|---|---|---|---|---|
| 1 | `domain/queue/mutate.rs`: `move_item`, `move_items`, `update_item_metadata_by_uri`; wrap-around in `navigate.rs`; clean-ups around a removed playing song | 64% | The wrong song plays next after a drag; the playing marker moves to another row; the saved queue is wrong at the next start | **Tests added**; one defect found (below) |
| 2 | `metadata/cover_io.rs`: saving a picked or dropped cover, downloading one from an address | 9% | A file name or address from the UI reaches the disk or the network unchecked | **Tests added** |
| 3 | `domain/m3u.rs`: relative and Windows paths on import and export | 80% | An exported playlist names files that do not exist; an import matches nothing | **Tests added** |
| 4 | `hooks/bootstrap/useFileDrop.ts`: the HTML drop that WebKitGTK sends | 1 of 7 handlers | Dropping files on the window adds nothing, or adds them twice | **Tests added** |
| 5 | `PlaylistsView`: remove duplicates, add to queue | not run | The wrong entries leave a playlist | **Tests added** |
| 6 | `commands/library_refresh/mod.rs` | 0% | A refresh that removes songs runs without its safety copy, or prunes the copies it should keep | Open |
| 7 | `commands/queue/edit.rs`, `queue/navigation.rs`, `playback/transport.rs` | 9–15% | A queue change is not saved; the command and the engine disagree | Open |
| 8 | `media_protocol/mod.rs` (`handle_request`) | 12% | The WebView can read a file outside the allowed folders | Open (routes and ranges are covered at 91–94%) |
| 9 | `commands/playlists/{crud,tracks,files}.rs` | 0–3% | A playlist is lost or exported to the wrong place | Open (the storage layer under them is at 88–95%) |
| 10 | `commands/maintenance/{mod,repair}.rs`, `setup/restore.rs`, `setup/app_init.rs` | 0–37% | Repair, reset or the start after a restore leaves the library unusable | Open |
| 11 | `desktop-integration`: MPRIS handler (0%), control socket and FIFO (9%) | 32% | Media keys stop working; a command from another program is misread | Open |
| 12 | `commands/metadata/covers/apply.rs`, `commands/renamer.rs` (preview) | 0% / 54% | A cover lands on the wrong album; the rename preview misses a file it would replace | Open |
| 13 | `providers`: Jellyfin, Subsonic and YouTube browse | 0–23% | A server's library lists wrongly; nothing local is at risk | Open |
| 14 | `metadata`: ListenBrainz (16%), AcoustID (41%), MusicBrainz cover search (0%) | — | Scrobbles or lookups fail | Open |

## What was added

80 tests in five new files and one existing file. All pass.

| File | Tests | What they pin down |
|---|---|---|
| `crates/domain/tests/queue_reorder_test.rs` | 26 | Dragging a song across the playing one in both directions, dragging the playing song, moves with no effect, block moves, the gap a removed playing song leaves, play order under shuffle after a reorder, repeat-queue wrap-around in both directions, each clean-up around a gap and with nothing to do |
| `crates/domain/tests/queue_metadata_test.rs` | 9 | Late details fill in what is missing, never replace a known artist, album or length, treat a service name as no artist, reach every entry of the same stream and a playing song that left the queue, and report no change when nothing changed |
| `crates/domain/tests/m3u_paths_test.rs` | 16 | `..` and `.` in lines, lines that cannot climb above the root, absolute paths and addresses kept, Windows separators and drive letters, `#EXTINF` read as far as it makes sense, export relative to the folder only for songs inside it (also `/music2` beside `/music`, and `C:\MusicOld` beside `C:\Music`), and an export that reads back as the same songs |
| `crates/metadata/tests/cover_io_test.rs` | 11 | Covers stored under the album with an allowed extension, the original file left alone, nothing left half written, and a refusal before any write or request for an extension that is not a picture, an id or file name that is a path, and an address that is not public https |
| `src/hooks/bootstrap/useFileDrop.test.ts` | 16 | Paths from dropped files and from a URI list, one drop reported on two channels handled once, the same drop a second later handled again, the hint for files but not text or a drag inside the app, wallpaper mode, and clean-up on unmount |
| `src/views/playlists/PlaylistsView.test.tsx` | +2 | Removing duplicates keeps the first of each song and reports the count; adding a playlist to the queue keeps its order and repeats |

`docs/developer/testing.md` lists the new files.

## A defect the new tests found

**A block move loses the upcoming songs after the playing song was removed from the queue.** Not fixed: it changes playback, so it is your decision.

Steps: play the third of five songs, remove it from the queue (it keeps playing), then move the first song to the end with the block move the UI uses for a selection (`move_queue_items` → `PlaybackQueue::move_items`).

- Expected, and what the single-row move (`move_item`) does: the two songs after the gap are still next.
- Actual: `peek_next()` is `None` and `peek_upcoming()` is empty. Playback stops after the current song while two songs are still listed below it.

```rust
let mut q = PlaybackQueue::new();
q.set_items(items(5), Some(2));
q.remove_item("q-2");            // order: q-0 q-1 | q-3 q-4, gap at 2
q.move_items(&[0], 4);           // order: q-1 q-3 q-4 q-0
assert_eq!(q.vacated_slot, Some(4));   // should be 1
assert!(q.peek_next().is_none());      // should be q-3
```

Cause: `slot_after_move` in `crates/domain/src/queue/mutate.rs` takes the highest new index of *all* entries before the gap. Only the entry right before the gap matters, as its own doc comment says. No test for this case was committed, because it would fail.

## Flaky tests

Runs: five full Rust runs and seven full frontend runs, plus loops of single tests. Other sessions were compiling and testing on the same machine for the whole pass (load average 8–42 on 8 cores), which is what brought these out. It also means the rates below are for a busy machine.

### Rust: two engine tests, one cause

| Test (`audio-engine`, `pipeline::bus::tests`) | Full runs | Alone |
|---|---|---|
| `a_song_picked_before_the_deferred_end_of_track_runs_wins` | failed in 2 of 5 | 2/100, then 2/300 |
| `a_song_picked_while_paused_plays_and_so_does_the_one_after_it` | failed in 2 of 5 | 1/100, 0/300, 189/600 |

Everything else passed in every run (1,867 tests, 1,907 in the last).

**Cause (timing).** `play_index_at` in `pipeline/track_switch.rs` decides whether the picked song "is already playing" from `pipeline.current_state()`. With a real audio output a state change is asynchronous: for a few milliseconds after Play the pipeline still reports Ready or Paused, and after Pause it still reports Playing. The test queue holds one file three times, so every pick is "the same track", and which branch runs depends on that lag:

- still starting → the branch that does not seek → the pending end of track is not cancelled → the engine stops (`source_gen` 2 instead of 1);
- still reporting Playing after the pause → the branch that only seeks → the state stays `Paused`.

**Evidence.** A scratch probe printed the pipeline state at the pick. First test, 300 runs: both failures had a state change pending, all 298 passes had none. Second test, 600 runs: all 189 failures had `current = Playing, pending = Paused`. With a scratch wait for the pipeline to settle before the pick: 0 failures in 900 runs.

**Where it stands.**

- The first test was fixed on `dev` during this pass (`9c1c3c80`, by another session, same diagnosis): 0/300 since.
- The second is still flaky on `9c1c3c80`: 1/400.

**Needs a decision.** Waiting in the test would make it pass, and would hide that the app takes the same branch: pause, then pick the *same* song again within those few milliseconds, and it seeks to the start and stays paused. Either the engine reads its own state (`transport.state`) there, or the test waits and the narrow case in the app is accepted.

### Frontend: waits that expire on a busy machine

| Run | Machine | Failed tests |
|---|---|---|
| Coverage run | my own Rust build running | 0 of 2,660 |
| First run | my own Rust build running | 2 |
| Repeat 1 | load 17 | 30 |
| Repeat 2 | load 42 | 10 |
| Repeat 3 | load 30 | 5 |
| Final suite, first try | load 11–20 | 1 of 2,709 |
| Final suite, second try | load 8 | 0 of 2,753 |

Not one test failed in every run. The files, by how often they failed in the five runs with failures:

| File | Runs | Failing step |
|---|---|---|
| `components/modals/DescribePlaylist.test.tsx` | 4 | waits for the dialog, loaded with `React.lazy` |
| `components/modals/SongCreditsModal.test.tsx` | 4 | same |
| `components/layout/MainContentRouter.test.tsx` | 3 | waits for a lazily loaded view |
| `components/modals/auto-eq/AutoEqOnlinePane.test.tsx` | 3 | waits for results after a debounced search |
| `views/settings/UpdatesSettingsView.test.tsx` | 1 | waits for the lazily loaded changelog |
| `views/playlists/PlaylistsView.test.tsx` (long playlist), `views/library/sections/LibraryTracksView.test.tsx`, `views/stats/StatsDashboardView.test.tsx`, `components/player/ambienceScenes.test.ts`, `components/modals/CoverArtPickerModal.test.tsx` | 1 | the whole test ran past 5 s |
| `hooks/useCurrentTrackInfo.test.ts` (stale waveform answers) | 1 | an assertion, not a wait; seen once |

**Cause (timing).** Nearly every failure is a `findBy…` or `waitFor` that gave up after Testing Library's default of one second. In the lazy files it is the *first* tests of the file that fail and the later ones that pass: the first has to import and transform the lazily loaded module, and on a busy machine that takes longer than a second. No shared state or order dependence showed up: each file has its own module graph, and the failures move with the load.

**Evidence, and its limit.** Under an artificial load, the fourteen affected files gave 4 and then 30 failures with the default wait, and 0 with a five-second wait. The other sessions' load changed between those runs, so this supports the cause and does not prove it.

**Needs a decision.** Three more files have the same shape and did not fail here: `SongRadio.test.tsx`, `MusicAnalysisModal.test.tsx`, `TapeDeckWidget.test.tsx`. The choices are a longer default wait for the whole suite (one line in `src/test/setup.ts`; a test that is really broken then takes five seconds to say so), or importing the lazy module once before the tests of each such file. `useCurrentTrackInfo` is worth a look on its own if it shows up again.

## Why the rest is still open

- **Host commands (6, 7, 9, 10, 12).** They need an `AppState` and an `AppHandle`. The cheap route is the one the code already takes in places (`rename_tracks`, `save_track_tags`): move the body into a function that takes `&Database` and `&AudioEngine`, and test that. The complete route is Tauri's mock runtime, which no test uses yet. Either is a refactor, not a test, so it was left.
- **`media_protocol::handle_request` (8).** Generic over the Tauri runtime; the same two routes apply. Worth doing first among the open items: it is the boundary between the WebView and the disk.
- **Desktop integration (11).** The MPRIS handler needs a D-Bus session in the test; the control socket can be driven with a temporary runtime folder, as `waybar_and_ipc_test.rs` does for the status file.
- **Providers and metadata (13, 14).** `tests/common/mod.rs` in `providers` already has the recording local server; these need fixtures of server answers.
- **Frontend handlers.** The dialogs with the most handlers that never ran: `StemMixerModal` (15 of 16), `TrackBookmarksModal` (16 of 22), `CoverArtPickerModal` (12 of 14), the command palette's system actions (23 of 29), `QueueRowContextMenu` (15 of 16).

## Final run

`./tests/run_all_tests.sh --fix` on `11fb3514` plus the tests above.

The first try stopped at the frontend stage: `SongCreditsModal.test.tsx` ("lists who made the song and what it is connected to") gave up waiting for the dialog after one second, as described above. 2,708 of 2,709 tests passed and the Rust tests did not run. The second try, on a quieter machine, passed:

```text
 Test Files  383 passed (383)
      Tests  2753 passed (2753)

     Summary [  65.991s] 1907 tests run: 1907 passed, 5 skipped

  ✓ ALL CI/CD PARITY CHECKS PASSED! (107s)
  Formatting (cargo fmt --all --check)           [PASSED]    0s
  TypeScript & Production Vite Build             [PASSED]    2s
  Rust Clippy (--all-targets -D warnings)        [PASSED]   12s
  Compiling the Rust Tests                       [PASSED]   25s
  Frontend Lint & Vitest Suite (in background)   [PASSED]   12s
  Rust Workspace Tests                           [PASSED]   66s
  Shell Scripts Syntax Validation                [PASSED]    1s
```

`oxlint` printed one warning that this pass did not cause and did not touch: `src/hooks/useSleepTimer.ts:177`, a promise that is not awaited (`no-floating-promises`).
