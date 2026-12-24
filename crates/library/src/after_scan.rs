//! Tidying the database after many tracks were written at once.

use crate::LibraryError;
use storage::Database;

/// From this many changed tracks on, the statistics SQLite plans its queries with are out of date.
const STATISTICS_MIN_CHANGES: usize = 500;

/// From this many changed tracks on, the search index is worth merging.
const SEARCH_INDEX_MIN_CHANGES: usize = 1000;

/// Keeps the library fast after a scan that wrote or removed `changed` tracks. Small scans skip
/// it, as SQLite keeps up with those by itself.
pub async fn tidy_after_scan(db: &Database, changed: usize) -> Result<(), LibraryError> {
    if changed >= STATISTICS_MIN_CHANGES {
        db.optimize().await?;
    }
    if changed >= SEARCH_INDEX_MIN_CHANGES {
        db.optimize_search_index().await?;
    }
    Ok(())
}
