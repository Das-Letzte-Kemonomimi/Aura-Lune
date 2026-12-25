# ADR 0027: Use yt-dlp as an external program

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

YouTube playback and downloads depend on `yt-dlp`, which the packages bundled for a short time in development. Bundling stopped once the app could install and update the tool itself. Why it is run as a separate program at all: **rationale unknown**.

## Decision

The app runs `yt-dlp` (and Deno) as child processes. The user can install a copy managed by the app, verified by checksum and updated in the background; otherwise a system copy is used. Its output is not trusted: user configuration is ignored, and returned paths count only inside the expected folder.

## Consequences

- `yt-dlp` can be updated without an app release.
- The features do not work until the tool is installed, so a missing tool has its own error code and settings page.
- The app must cope with different `yt-dlp` versions.

## Sources

- **Files**: `crates/providers/src/youtube/ytdlp.rs`, `src-tauri/src/commands/tools/mod.rs`, `src-tauri/src/commands/tools/install.rs`
- **Commits**: `481e4f0` (first use, for URL import); `a0f94cc` (tools managed by the app); `6254c5b` (stops bundling); `3981392` (hardening); `dc39cd0` (version differences); `87c831b` (download manager)
