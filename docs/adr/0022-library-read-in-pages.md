# ADR 0022: Read the library from SQLite in pages

- **Status**: Accepted
- **Recorded**: 2026-12-25, in retrospect, from the code and commit history

## Context

The frontend used to hold every track and to filter and sort locally. That meant sending very large lists (the code names 50,000 rows) over IPC.

## Decision

SQLite does the filtering, sorting, counting and grouping. Screens ask for one page, or for a narrow answer such as ids or totals. The commands that returned the whole library were removed.

## Consequences

- Memory use and start-up no longer grow with a full track list in the WebView.
- Every new sort or filter needs a backend query, and usually an index.
- Features that assumed the full list broke during the change and had to be repaired.

## Sources

- **Files**: `crates/storage/src/library_query/mod.rs`, `src-tauri/src/commands/library_lookup.rs`
- **Commits**: `1faab1f` (first paginated queries); `8643e4b` (artists and filters); `8b861ac` (removes the full list); `7339342` (repairs); `6388ea5` (indexes)
