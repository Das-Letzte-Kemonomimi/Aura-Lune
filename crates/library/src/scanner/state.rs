//! What a scan knows of the library before and while it runs.

use crate::LibraryError;
use crate::cover_finder::ScanContext;
use crate::respell::Respelling;
use crate::walk::ScannedFile;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use storage::{CURRENT_TAG_VERSION, Database, TrackScanEntry};

#[derive(Default)]
pub(crate) struct ScanState {
    pub(crate) known: HashMap<String, TrackScanEntry>,
    /// Paths of merged duplicate copies (`track_path_aliases`) and the track each resolves to.
    pub(crate) aliases: HashMap<String, i64>,
    missing_covers: HashMap<String, i64>,
    pub(super) recovered_albums: HashSet<i64>,
    checked_cover_dirs: HashSet<(i64, PathBuf)>,
    pub(super) context: Arc<ScanContext>,
}

/// What a scan does with the files of a folder.
#[derive(Default)]
pub(super) struct Findings {
    pub(super) to_parse: Vec<ScannedFile>,
    /// Folders to look through for the cover of an album without one.
    pub(super) cover_folders: Vec<(i64, PathBuf)>,
}

impl ScanState {
    /// The state for reading single files, which needs to know only which albums have a cover.
    pub(crate) async fn for_files(db: &Database) -> Result<Self, LibraryError> {
        let covers = db.album_cover_status_map().await?;
        Ok(Self {
            context: Arc::new(ScanContext::from_cover_map(covers)),
            ..Self::default()
        })
    }

    pub(crate) async fn load(db: &Database) -> Result<Self, LibraryError> {
        let (known, aliases, missing_covers, state) = tokio::try_join!(
            async { Ok(db.track_scan_index().await?) },
            async { Ok(db.list_track_aliases().await?) },
            async { Ok(db.track_album_ids_without_cover().await?) },
            Self::for_files(db),
        )?;
        Ok(Self {
            known,
            aliases: aliases.into_iter().collect(),
            missing_covers,
            ..state
        })
    }

    /// Follows paths that [`crate::respell::adopt_new_spellings`] changed in the database.
    pub(super) fn respell(&mut self, respelled: Vec<Respelling>) {
        for Respelling { old, new } in respelled {
            if let Some(entry) = self.known.remove(&old) {
                self.known.insert(new.clone(), entry);
            }
            if let Some(album_id) = self.missing_covers.remove(&old) {
                self.missing_covers.insert(new.clone(), album_id);
            }
            if let Some(track_id) = self.aliases.remove(&old) {
                self.aliases.insert(new, track_id);
            }
        }
    }

    /// Marks the tracks of these files as still there.
    pub(super) fn mark_seen(&mut self, paths: &[String]) {
        for path in paths {
            if let Some(entry) = self.known.get_mut(path) {
                entry.visited = true;
            }
        }
    }

    /// Marks the known files as seen, and sorts out the new and changed ones. `force` reads the
    /// unchanged ones too.
    pub(super) fn take_stock(&mut self, files: Vec<ScannedFile>, force: bool) -> Findings {
        let mut findings = Findings::default();
        for file in files {
            // A merged duplicate copy: never parsed or added back as its own track.
            if self.aliases.contains_key(&file.path_str) {
                continue;
            }
            let is_unchanged = self.known.get_mut(&file.path_str).is_some_and(|entry| {
                entry.visited = true;
                entry.file_size == file.file_size
                    && entry.modified_time == file.modified_time
                    && entry.tag_version >= CURRENT_TAG_VERSION
            });
            if force || !is_unchanged {
                findings.to_parse.push(file);
                continue;
            }
            let Some(&album_id) = self.missing_covers.get(&file.path_str) else {
                continue;
            };
            let folder = file.path.parent().map(|dir| (album_id, dir.to_path_buf()));
            findings.cover_folders.extend(folder.filter(|folder| {
                !self.recovered_albums.contains(&album_id)
                    && self.checked_cover_dirs.insert(folder.clone())
            }));
        }
        findings
    }
}
