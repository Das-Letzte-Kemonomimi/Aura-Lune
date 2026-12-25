# ADR 0034: Decide artists and albums from the whole library

- **Status**: Accepted. Replaces the direct tag-to-artist mapping of ADR 0003.
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

One tag alone cannot tell whether "A, B" is two people or one act, or which spelling of a name is right. Different screens compared raw tags in their own way.

## Decision

One set of rules looks at all tags together and decides the artists, spellings and album owners for the whole library. Every feature reads that stored result. Listeners can merge two artists by hand and undo it.

## Consequences

- The artist list, filters, playlists, Autoplay and Recap agree with each other.
- Adding or editing songs can change how other songs are grouped.
- Changing the rules means regrouping every library once at start-up, after a backup.

## Sources

- **Files**: `crates/domain/src/artist_directory.rs`, `crates/storage/src/library_reconcile/mod.rs`
- **Commits**: `5a8c3ee` (credit parsing and album rules); `fe1803f` (stored canonical artists); `cc052af` (one set of rules, manual merging)
