//! Answers folder watching: looks only at the audio files it reported, unless one that belongs
//! to a track is gone.

use super::*;
use crate::scan_options::ScanOptions;

/// The reported paths, sorted out by what is there now.
#[derive(Default)]
struct ReportedPaths {
    existing: Vec<PathBuf>,
    vanished: Vec<String>,
}

/// Blocking.
fn sort_out(paths: Vec<PathBuf>) -> ReportedPaths {
    let mut reported = ReportedPaths::default();
    for path in paths {
        match path.try_exists() {
            Ok(true) if path.is_file() => reported.existing.push(path),
            Ok(false) => {
                let path = domain::paths::strip_verbatim_prefix(path);
                reported.vanished.push(path.display().to_string());
            }
            // A folder, or a place that cannot be read: it says nothing about any track.
            _ => {}
        }
    }
    reported
}

/// Whether one of `paths` is exactly the path of a track or of a merged copy.
async fn any_known(db: &Database, paths: &[String]) -> Result<bool, LibraryError> {
    if paths.is_empty() {
        return Ok(false);
    }
    if !db.get_tracks_with_album_by_paths(paths).await?.is_empty() {
        return Ok(true);
    }
    let paths: Vec<&str> = paths.iter().map(String::as_str).collect();
    Ok(!db.aliases_among(&paths).await?.is_empty())
}

/// Brings the library in line with audio files that were created, changed, renamed or deleted.
///
/// Files that are there are read again. If a known one is gone, a [`RefreshMode::Quick`] refresh
/// of `roots` decides what became of it: a merged copy takes over, a renamed file keeps its plays
/// and playlists, a track on an absent drive stays, and `backup_path` receives a database copy
/// before a row moves or goes.
///
/// Once the refresh has changed something, a failing scan only counts as an error in the summary.
pub async fn refresh_changed_paths(
    scanner: &LibraryScanner,
    db: &Database,
    roots: &[PathBuf],
    paths: Vec<PathBuf>,
    backup_path: Option<PathBuf>,
) -> Result<RefreshSummary, LibraryError> {
    let ReportedPaths { existing, vanished } =
        tokio::task::spawn_blocking(move || sort_out(paths)).await?;

    // Before the scan: the refresh takes a file it adds itself for the likeliest new home of a
    // renamed one. If the scan added it first, the plays could go to another song like it.
    let mut summary = if any_known(db, &vanished).await? {
        let quick = RefreshMode::Quick;
        refresh_library(scanner, db, roots, quick, backup_path, None, |_| {}).await?
    } else {
        RefreshSummary::default()
    };
    if existing.is_empty() {
        return Ok(summary);
    }

    let options = ScanOptions::default();
    let scanned = match scanner
        .scan_paths_with_options(&existing, db, &options)
        .await
    {
        Ok(scanned) => scanned,
        Err(err) if summary.has_changes() => {
            warn!("Reading changed files failed after the library was refreshed: {err}");
            summary.errors += 1;
            return Ok(summary);
        }
        Err(err) => return Err(err),
    };
    summary.add_scan(&scanned);
    if scanned.new_or_updated_tracks == 0 {
        return Ok(summary);
    }
    let mut rest = Refresh {
        summary,
        ..Refresh::new(scanner, db, roots, None, None, |_| {})
    };
    rest.regroup_and_tidy(scanned.new_or_updated_tracks).await;
    Ok(rest.summary)
}
