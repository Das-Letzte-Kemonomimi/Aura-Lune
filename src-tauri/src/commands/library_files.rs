//! Which files belong to the library, so that nothing the app writes or renames replaces them.

use std::collections::{HashMap, HashSet};
use storage::{Database, StorageError};

/// How paths are compared when a file could be replaced: without case on every system, because Linux
/// also uses drives that ignore it (exFAT, network drives). Upper case, as those drives compare:
/// lower case would keep the two forms of the Greek sigma apart.
pub fn path_key(path: &str) -> String {
    domain::paths::strip_verbatim_prefix_str(path)
        .replace('\\', "/")
        .to_uppercase()
}

/// The [`path_key`]s of the library's files, kept up to date during a batch.
pub struct LibraryFiles {
    tracks: HashMap<i64, String>,
    merged_copies: HashSet<String>,
}

impl LibraryFiles {
    pub async fn read(db: &Database) -> Result<Self, StorageError> {
        let tracks = db.track_scan_index().await?;
        let merged_copies = db.track_alias_paths().await?;
        Ok(Self {
            tracks: tracks
                .iter()
                .map(|(path, entry)| (entry.id, path_key(path)))
                .collect(),
            merged_copies: merged_copies.iter().map(|path| path_key(path)).collect(),
        })
    }

    /// Notes the new path of a renamed track.
    pub fn track_moved(&mut self, track_id: i64, path: &str) {
        self.tracks.insert(track_id, path_key(path));
    }

    /// Whether one of `paths` is a merged copy or the file of a track other than `except`.
    fn contain(&self, except: Option<i64>, paths: [&str; 2]) -> bool {
        let keys = paths.map(path_key);
        keys.iter().any(|key| self.merged_copies.contains(key))
            || self
                .tracks
                .iter()
                .any(|(id, key)| Some(*id) != except && keys.contains(key))
    }
}

/// Whether a file belongs to a track other than `except` or is a merged copy of any track. The
/// library may know it by the path as `spelled` or, with its links followed, as `resolved`.
pub async fn is_library_file(
    db: &Database,
    files: &LibraryFiles,
    except: Option<i64>,
    spelled: &str,
    resolved: &str,
) -> Result<bool, StorageError> {
    let paths = [spelled, resolved];
    for path in paths {
        let owner = db.get_track_by_path(path).await?;
        if owner.is_some_and(|track| Some(track.id) != except) {
            return Ok(true);
        }
    }
    if !db.aliases_among(&paths).await?.is_empty() {
        return Ok(true);
    }
    // Two new names may differ only in capitals where the drive tells them apart. Where it does
    // not, the second one is found on the disk.
    Ok(tokio::fs::try_exists(resolved).await.unwrap_or(true) && files.contain(except, paths))
}
