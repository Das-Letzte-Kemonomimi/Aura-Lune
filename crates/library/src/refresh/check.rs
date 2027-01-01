//! Looks which stored files are there, and lets merged copies take over from vanished ones.

use super::*;
use crate::file_check::{FileChecker, check_again};
use crate::mounts::AbsentDrives;
use domain::paths::is_inside;
use std::collections::{BTreeMap, HashMap};

/// How often (in rows) the file check reports progress.
const CHECK_PROGRESS_EVERY: usize = 200;

#[derive(Default)]
pub(super) struct FileCheck {
    /// Every row that was there before the refresh.
    pub(super) statuses: HashMap<i64, MissingKind>,
    /// The merged copy that takes over from each track whose own file is gone.
    pub(super) promotions: BTreeMap<i64, String>,
    /// `(track id, alias path)`: aliases whose files are gone from a mounted drive.
    pub(super) dead_aliases: Vec<(i64, String)>,
    /// Tracks with a merged copy on an absent drive or in a folder that cannot be read.
    pub(super) copies_away: HashSet<i64>,
    /// Files outside the library folders, to read one by one: a song from the desktop must not
    /// bring in everything around it.
    pub(super) loose_files: Vec<PathBuf>,
}

impl FileCheck {
    fn is(&self, track_id: i64, kind: MissingKind) -> bool {
        self.statuses.get(&track_id) == Some(&kind)
    }

    fn count(&self, kind: MissingKind) -> usize {
        self.statuses.values().filter(|k| **k == kind).count()
    }

    pub(super) fn has_missing(&self) -> bool {
        self.count(MissingKind::Missing) > 0
    }

    /// The rows whose files are not there.
    pub(super) fn without_file(&self) -> HashSet<i64> {
        let gone =
            |(id, kind): (&i64, &MissingKind)| (*kind != MissingKind::Present).then_some(*id);
        self.statuses.iter().filter_map(gone).collect()
    }

    fn sort_alias(&mut self, track_id: i64, path: &str, kind: MissingKind) {
        match kind {
            MissingKind::Present => {
                let own_file_gone =
                    self.statuses.contains_key(&track_id) && !self.is(track_id, kind);
                if own_file_gone {
                    self.promotions.entry(track_id).or_insert(path.to_string());
                }
            }
            MissingKind::Missing => self.dead_aliases.push((track_id, path.to_string())),
            MissingKind::Unavailable => {
                self.copies_away.insert(track_id);
            }
        }
    }
}

impl Refresh<'_> {
    /// Looks for the files of all rows and merged copies, except those the walk has just seen.
    pub(super) async fn check_files(
        &self,
        state: &ScanState,
        walk_dirs: &[PathBuf],
    ) -> Result<FileCheck, LibraryError> {
        let mut check = FileCheck::default();
        let mut unseen: Vec<(i64, String)> = Vec::new();
        for (path, entry) in &state.known {
            if entry.visited {
                check.statuses.insert(entry.id, MissingKind::Present);
            } else {
                unseen.push((entry.id, path.clone()));
            }
        }
        // Sorted, so that the same one of several merged copies takes over in every run.
        let mut aliases: Vec<(String, i64)> = state
            .aliases
            .iter()
            .map(|(path, id)| (path.clone(), *id))
            .collect();
        aliases.sort_unstable();
        let absent = AbsentDrives::find(self.db, &self.roots).await?;
        let (roots, walk_dirs) = (self.roots.clone(), walk_dirs.to_vec());
        let (reporter, cancel) = (self.reporter.clone(), self.cancel.clone());
        Ok(tokio::task::spawn_blocking(move || {
            let checker = FileChecker::new(&roots, absent);
            let total = unseen.len();
            let report = |processed| {
                reporter(RefreshProgress {
                    phase: RefreshPhase::CheckingFiles,
                    processed,
                    total,
                });
            };
            let is_loose = |path: &Path| {
                path.is_absolute() && !walk_dirs.iter().any(|dir| is_inside(path, dir))
            };
            for (i, (id, path)) in unseen.iter().enumerate() {
                if i.is_multiple_of(CHECK_PROGRESS_EVERY) {
                    if is_set(cancel.as_deref()) {
                        return check;
                    }
                    report(i);
                }
                let path = Path::new(path);
                let kind = checker.classify(path);
                if kind == MissingKind::Present && is_loose(path) {
                    check.loose_files.push(path.to_path_buf());
                }
                check.statuses.insert(*id, kind);
            }
            for (path, track_id) in &aliases {
                check.sort_alias(*track_id, path, checker.classify(Path::new(path)));
            }
            let promoted = check.promotions.values().map(PathBuf::from);
            check
                .loose_files
                .extend(promoted.filter(|path| is_loose(path)));
            report(total);
            check
        })
        .await?)
    }

    /// Lets merged copies take over from vanished files, and forgets the copies that are gone at a
    /// second look too. The tracks of the other copies join `copies_away`.
    pub(super) async fn settle_copies(
        &mut self,
        check: &mut FileCheck,
    ) -> Result<(), LibraryError> {
        self.summary.relinked += check.promotions.len();
        let promotions: Vec<(i64, String)> = check.promotions.clone().into_iter().collect();
        self.db.promote_aliases(&promotions).await?;

        let (track_ids, paths): (Vec<i64>, Vec<String>) =
            std::mem::take(&mut check.dead_aliases).into_iter().unzip();
        let kinds = check_again(self.db, &self.roots, paths.clone()).await?;
        let mut confirmed = Vec::new();
        for ((track_id, path), kind) in track_ids.into_iter().zip(paths).zip(kinds) {
            if kind == MissingKind::Missing {
                confirmed.push(path);
            } else {
                check.copies_away.insert(track_id);
            }
        }
        self.db.delete_alias_paths(&confirmed).await?;

        for (track_id, _) in promotions {
            check.statuses.insert(track_id, MissingKind::Present);
        }
        self.summary.unavailable_kept = check.count(MissingKind::Unavailable);
        Ok(())
    }
}
