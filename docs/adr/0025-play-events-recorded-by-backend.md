# ADR 0025: Record listening as play events in the backend

- **Status**: Accepted. Replaces the `listening_history` table of ADR 0011.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The frontend used to report each play with its own command. Why this moved to the backend: **rationale unknown** (the commit describes the change, not the reason).

## Decision

The playback ticker feeds a pure tracker that produces snapshots of each play: time listened, and how it ended. Storage writes them so that repeated or reordered snapshots are harmless. A play counts after 15 seconds or half the track, whichever is shorter.

## Consequences

- Statistics can tell skips, completed plays and interruptions apart.
- The counting rules can be tested without audio or a clock.
- Old history was carried over but marked `legacy`, because it lacks that detail.

## Sources

- **Files**: `crates/domain/src/listening.rs`, `crates/storage/src/play_events.rs`, `crates/storage/src/schema.rs`
- **Commits**: `309a86b` (introduces play events); `9bdb043` (corrects recap calculations and old plays)
