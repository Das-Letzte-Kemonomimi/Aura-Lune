# ADR 0018: The track library is paged, searched and sorted in SQLite

- **Status**: Accepted
- **Date**: 2026-12-22, completed on 2026-12-24
- **Recorded**: 2026-12-25, from the code and history of `dev` at `142afd08`

---

## Context

The page used to load every track with `get_library_tracks`, then filter and sort the list in JavaScript. The project targets libraries of 50,000 tracks and more.

## Decision

SQLite does the searching, filtering, sorting, grouping and paging of tracks. The page holds only the rows on screen and asks the backend for anything else. "Shuffle All" picks its tracks in the backend, too.

- **Why**: stated briefly in the code: to avoid sending 50,000 rows to the page.
- **Why numbered pages (`LIMIT`/`OFFSET`) and not a cursor**: rationale unknown.

## Consequences

- The page has no track list to look things up in. A feature that needs a track must query it.
- A new filter or sort order needs SQL, and usually an index and a migration ([ADR 0024](0024-hand-written-sqlite-migrations.md)).
- Pages far down a list need special handling: the query picks the IDs first and reads the rows afterwards.
- Playing or shuffling a filtered list queues at most 2,000 tracks. Playing one still reads those rows through the page.
- **Exception**: albums are not paged. The page loads all albums with their totals, then filters and sorts them itself.

## Evidence

- [`crates/storage/src/library_query/mod.rs`](../../crates/storage/src/library_query/mod.rs), [`crates/storage/src/library_query/page_sql.rs`](../../crates/storage/src/library_query/page_sql.rs), [`src-tauri/src/commands/library.rs`](../../src-tauri/src/commands/library.rs), [`src/hooks/useLibraryQueryState.ts`](../../src/hooks/useLibraryQueryState.ts), [`src/hooks/useLibraryData.ts`](../../src/hooks/useLibraryData.ts), [`src/hooks/localAlbumListModel.ts`](../../src/hooks/localAlbumListModel.ts), [`src/views/library/LibraryView.tsx`](../../src/views/library/LibraryView.tsx)
- [`1faab1fc`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/1faab1fc52554a05b66dc4feb36858cce09a07c9) (2026-12-22): adds the paged queries
- [`8643e4b3`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/8643e4b3f06b9bcce8ad95e443c8b2c46c403913) (2026-12-24): does the same for artists and filter counts
- [`8b861acd`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/8b861acd69992607fc16e85abc4fc4c9d723335f) (2026-12-24): removes the full track list from the page
- [`6388ea50`](https://github.com/Das-Letzte-Kemonomimi/Aura-Lune/commit/6388ea50a6790916fa8f4cd62af3fe30d808c71a) (2026-12-24): adds indexes and cheaper deep pages
