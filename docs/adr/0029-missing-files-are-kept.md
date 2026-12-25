# ADR 0029: A missing file is not a deleted file

- **Status**: Accepted. Narrows ADR 0003, which removed any track whose file was missing.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

Deleting a track also loses its plays, rating and playlist entries. An unmounted drive often leaves an empty folder behind, which looks exactly like every file having been deleted.

## Decision

A track is removed only when its file is proven gone. Empty or unreadable folders, dropped network mounts and absent drives keep their tracks, and the check is repeated right before deleting.

## Consequences

- Unplugging a drive no longer wipes the library.
- Tracks that really were deleted can linger, for example when a whole folder was emptied on purpose.
- Scans must remember where drives were mounted.

## Sources

- **Files**: `crates/library/src/file_check.rs`, `crates/library/src/mounts.rs`
- **Commits**: `9b99e12` (unmounted-drive guard); `e7adf58` (empty folders); `e45e63c` (only "not found" counts as deleted)
