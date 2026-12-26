//! Renames that change only upper and lower case, on Windows. The old path still leads to the
//! file there, so its track is not missing, and the new path looks like a new file.

use crate::LibraryError;
use crate::walk::ScannedFile;
use same_file::is_same_file;
use std::collections::{HashMap, HashSet};
use storage::Database;
use tracing::info;

/// A stored path whose file is now spelled differently.
pub(crate) struct Respelling {
    pub old: String,
    pub new: String,
}

/// Moves the tracks and merged copies of `files` to the new spelling of their paths, so that each
/// keeps its row. `tracks` (with their ids) and `aliases` are the stored paths.
pub(crate) async fn adopt_new_spellings<'a>(
    db: &Database,
    files: &'a [ScannedFile],
    tracks: impl Iterator<Item = (&'a str, i64)> + Clone,
    aliases: impl Iterator<Item = &'a str> + Clone,
) -> Result<Vec<Respelling>, LibraryError> {
    // Elsewhere names that differ in case are different files.
    if !cfg!(windows) {
        return Ok(Vec::new());
    }
    let walked: HashSet<&str> = files.iter().map(|file| file.path_str.as_str()).collect();
    let mut unknown = walked.clone();
    for path in tracks.clone().map(|(path, _)| path).chain(aliases.clone()) {
        unknown.remove(path);
    }
    if unknown.is_empty() {
        return Ok(Vec::new());
    }
    // Upper case, because that is how NTFS compares names. A folder can tell the cases apart on
    // Windows too, so there may be several.
    let mut by_key: HashMap<String, Vec<&str>> = HashMap::new();
    for path in unknown {
        by_key.entry(path.to_uppercase()).or_default().push(path);
    }
    // A path that was found as it is stored has not changed, even if it is a hard link.
    let new_spellings = |old: &str| match by_key.get(&old.to_uppercase()) {
        Some(new) if !walked.contains(old) => new.iter().map(|path| path.to_string()).collect(),
        _ => Vec::new(),
    };

    // Of several rows for one file the oldest wins: it has the plays.
    let mut old_tracks: Vec<(i64, &str)> = tracks.map(|(path, id)| (id, path)).collect();
    old_tracks.sort_unstable();
    let candidates: Vec<(String, Vec<String>)> = old_tracks
        .into_iter()
        .map(|(_, path)| path)
        .chain(aliases)
        .map(|old| (old, new_spellings(old)))
        .filter(|(_, new)| !new.is_empty())
        .map(|(old, new)| (old.to_string(), new))
        .collect();
    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    let respelled = tokio::task::spawn_blocking(move || {
        let mut taken = HashSet::new();
        let mut respelled = Vec::new();
        for (old, spellings) in candidates {
            let new = spellings
                .into_iter()
                .find(|new| !taken.contains(new) && is_same_file(&old, new).unwrap_or(false));
            if let Some(new) = new {
                taken.insert(new.clone());
                respelled.push(Respelling { old, new });
            }
        }
        respelled
    })
    .await?;
    let pairs: Vec<(&str, &str)> = respelled
        .iter()
        .map(|r| (r.old.as_str(), r.new.as_str()))
        .collect();
    db.respell_paths(&pairs).await?;
    if !respelled.is_empty() {
        info!(
            "{} files were renamed in upper or lower case only",
            respelled.len()
        );
    }
    Ok(respelled)
}
