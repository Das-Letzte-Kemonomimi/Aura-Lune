//! Library folders: whether one is reachable, and removing one from the library.

use crate::LibraryError;
use std::collections::HashMap;
use std::path::Path;
use storage::Database;
use tracing::info;

/// Whether the folder is there and holds anything but hidden files. An empty directory counts
/// as unavailable: it is what an unmounted drive leaves behind, at most with a dot file that
/// marks the mount point. Blocking.
pub fn is_folder_available(dir: &Path) -> bool {
    std::fs::read_dir(dir).is_ok_and(|entries| {
        entries
            .flatten()
            .any(|entry| !entry.file_name().as_encoded_bytes().starts_with(b"."))
    })
}

fn is_path_under_root(path: &str, root: &Path) -> bool {
    let clean_path = domain::paths::strip_verbatim_prefix_str(path);
    let root_raw = root.to_string_lossy();
    let clean_root = domain::paths::strip_verbatim_prefix_str(&root_raw);
    if domain::paths::is_windows_path(&clean_path) || domain::paths::is_windows_path(&clean_root) {
        let p_norm = clean_path.replace('/', "\\");
        let r_norm = clean_root.replace('/', "\\");
        let r_trimmed = r_norm.trim_end_matches('\\');
        return p_norm.len() >= r_trimmed.len()
            && p_norm[..r_trimmed.len()].eq_ignore_ascii_case(r_trimmed)
            && (p_norm.len() == r_trimmed.len()
                || p_norm.as_bytes().get(r_trimmed.len()) == Some(&b'\\'));
    }
    Path::new(clean_path.as_ref()).starts_with(clean_root.as_ref())
}

/// Forgets every track inside `root`; the audio files are not touched. A track with a merged
/// copy outside the folder moves to that copy instead, so its plays survive. Returns the number
/// of tracks removed.
pub async fn remove_folder(db: &Database, root: &Path) -> Result<usize, LibraryError> {
    let mut copies_outside: HashMap<i64, String> = HashMap::new();
    let mut aliases_inside: Vec<String> = Vec::new();
    for (path, track_id) in db.list_track_aliases().await? {
        if is_path_under_root(&path, root) {
            aliases_inside.push(path);
        } else {
            copies_outside.entry(track_id).or_insert(path);
        }
    }
    db.delete_alias_paths(&aliases_inside).await?;

    let mut doomed: Vec<(i64, Option<i64>)> = Vec::new();
    let mut promotions: Vec<(i64, String)> = Vec::new();
    for (track_id, _, album_id) in db.tracks_under(&root.to_string_lossy()).await? {
        match copies_outside.remove(&track_id) {
            Some(copy) => promotions.push((track_id, copy)),
            None => doomed.push((track_id, album_id)),
        }
    }
    db.promote_aliases(&promotions).await?;
    let removed = db.delete_tracks_by_ids(&doomed).await?;
    info!(
        "Removed library folder {} ({removed} tracks)",
        root.display()
    );
    Ok(removed)
}
