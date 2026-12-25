# ADR 0035: Run resets and restores at the next start

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The running app holds settings, sound and session in memory and would write the old values back over a reset or restore.

## Decision

Jobs that touch those parts are written to a file, and the app restarts. They run before anything reads the database. A safety copy is made first, and without one nothing is changed.

## Consequences

- A reset or restore cannot be undone by the running app's own saves.
- These jobs always cost a restart, and their result is shown only afterwards.
- Safety copies take disk space.

## Sources

- **Files**: `src-tauri/src/commands/maintenance/jobs.rs`, `src-tauri/src/setup/pending_maintenance.rs`, `docs/developer/tauri-commands.md`
- **Commits**: `d4ca28d` (resets and safety copies); `e45e7eb` (backup files)
