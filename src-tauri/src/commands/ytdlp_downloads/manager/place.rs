//! Moves a staged song into the destination. Nothing is replaced except this app's own download of
//! the same item.

use super::staging::random_id;
use super::{Database, is_youtube_url};
use domain::paths::numbered_path;
use library::read_source_tag;
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};
use tracing::warn;

/// Where a song goes when it cannot be put in its place. The app never cleans it.
pub(super) const UNFINISHED_DIR: &str = "Auralune unfinished downloads";

/// How far apart two downloads of one item can be in length.
const SAME_LENGTH: Duration = Duration::from_secs(3);

/// How many numbered names are tried before giving up.
const MAX_NAMES: u32 = 10_000;

/// What makes an existing download the same item as the one being placed.
pub(super) struct Origin<'a> {
    /// The video, for a song from YouTube.
    pub(super) youtube_id: Option<&'a str>,
    /// The song's own page, for any other site.
    pub(super) page_url: Option<&'a str>,
}

impl Origin<'_> {
    /// Whether `address`, which an earlier download wrote into its file, is this item.
    pub(super) fn matches(&self, address: &str) -> bool {
        if is_youtube_url(address) {
            return self.youtube_id.is_some()
                && youtube_video_id(address).as_deref() == self.youtube_id;
        }
        self.page_url == Some(address)
    }
}

/// The video a YouTube address names. None if it also names a list: such an address was once stored
/// for every song of that list.
pub(super) fn youtube_video_id(address: &str) -> Option<String> {
    if !is_youtube_url(address) {
        return None;
    }
    let url = url::Url::parse(address.trim()).ok()?;
    if url.query_pairs().any(|(key, _)| key == "list") {
        return None;
    }
    let id = if url.host_str()? == "youtu.be" {
        url.path_segments()?.next().map(str::to_string)
    } else {
        url.query_pairs()
            .find(|(key, _)| key == "v")
            .map(|(_, value)| value.into_owned())
    };
    id.filter(|id| !id.is_empty())
}

/// The names a job has put songs under, each with the song it holds: a list can name one video
/// twice, and on some sites two videos share a page.
pub(super) type Claimed = HashMap<PathBuf, String>;

/// Where a staged song ended up.
pub(super) enum Placement {
    /// In its place, or under a numbered name beside it.
    Placed(PathBuf),
    /// In [`UNFINISHED_DIR`].
    Unfinished(PathBuf),
    /// Still in staging, which therefore has to stay.
    Stuck(io::Error),
}

/// Whether the file at `path` is this app's download of `origin`, so that `staged` may replace it.
/// The library tells that the app downloaded to this path. It reads every change of a file in,
/// though, so only the file itself can tell that it still is that download.
async fn is_own_download(db: &Database, path: &Path, staged: &Path, origin: &Origin<'_>) -> bool {
    let Ok(meta) = tokio::fs::symlink_metadata(path).await else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    let lookup = library_paths(path);
    let Ok(tracks) = db.get_tracks_with_album_by_paths(&lookup).await else {
        return false;
    };
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |age| age.as_secs() as i64);
    let downloaded = tracks.values().any(|(track, _)| {
        track.source.as_deref() == Some("ytdlp")
            // Changed since the library last looked.
            && track.file_size == meta.len() as i64
            && track.modified_time == modified
    });
    if !downloaded {
        return false;
    }
    let (old, new) = (path.to_path_buf(), staged.to_path_buf());
    let tags = tokio::task::spawn_blocking(move || (read_source_tag(&old), read_source_tag(&new)));
    let Ok((Some(old), Some(new))) = tags.await else {
        return false;
    };
    old.address.is_some_and(|address| origin.matches(&address))
        // Two items can share a page, but hardly a length too.
        && old.duration.abs_diff(new.duration) <= SAME_LENGTH
}

/// The spellings the library may know `path` by.
pub(super) fn library_paths(path: &Path) -> Vec<String> {
    let canonical = domain::paths::strip_verbatim_prefix(
        path.canonicalize().unwrap_or_else(|_| path.to_path_buf()),
    )
    .to_string_lossy()
    .into_owned();
    let raw = path.to_string_lossy().into_owned();
    if canonical == raw {
        vec![canonical]
    } else {
        vec![canonical, raw]
    }
}

/// Copies `staged` over `target` through a temporary file beside it: for a folder of the
/// destination that is on another drive, which a rename cannot reach.
fn copy_over(staged: &Path, target: &Path) -> io::Result<()> {
    let temp = target.with_file_name(format!(".auralune_tmp_{:016x}.part", random_id()));
    let copied = (|| {
        let mut from = std::fs::File::open(staged)?;
        let mut to = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        io::copy(&mut from, &mut to)?;
        // The staged file is removed next.
        to.sync_all()?;
        drop(to);
        std::fs::rename(&temp, target)
    })();
    if copied.is_err() {
        let _ = std::fs::remove_file(&temp);
        return copied;
    }
    if let Err(e) = std::fs::remove_file(staged) {
        warn!("Failed to remove {}: {e}", staged.display());
    }
    Ok(())
}

/// Moves `staged` over `target`, which the caller owns.
fn move_over(staged: &Path, target: &Path) -> io::Result<()> {
    match std::fs::rename(staged, target) {
        Err(e) if e.kind() == io::ErrorKind::CrossesDevices => copy_over(staged, target),
        moved => moved,
    }
}

/// Moves `staged` to `target` only if nothing has that name: an empty file claims it first.
pub(super) fn move_to_unused(staged: &Path, target: &Path) -> io::Result<()> {
    // `create_new` also refuses a link, even one that points nowhere.
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)?;
    move_over(staged, target).inspect_err(|_| {
        // Only the empty file made above: a network drive can report an error after the move.
        if std::fs::metadata(target).is_ok_and(|meta| meta.len() == 0) {
            let _ = std::fs::remove_file(target);
        }
    })
}

/// `wanted`, then `name (2).ext` and so on.
fn names(wanted: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    std::iter::once(wanted.to_path_buf())
        .chain((2..=MAX_NAMES).map(|number| numbered_path(wanted, number)))
}

/// Moves `staged` to the first free name. Blocking.
fn move_to_free_name(staged: &Path, wanted: &Path) -> io::Result<PathBuf> {
    if let Some(parent) = wanted.parent() {
        std::fs::create_dir_all(parent)?;
    }
    for name in names(wanted) {
        match move_to_unused(staged, &name) {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

/// Moves `staged` to the first name that is free or holds our own download of the same item.
/// `Ok(None)` if every name is taken.
async fn move_into_place(
    db: &Database,
    staged: &Path,
    wanted: &Path,
    origin: &Origin<'_>,
    claimed: &Claimed,
    song: &str,
) -> io::Result<Option<PathBuf>> {
    if let Some(parent) = wanted.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    for name in names(wanted) {
        if tokio::fs::symlink_metadata(&name).await.is_err() {
            match move_blocking(staged, &name, move_to_unused).await {
                Ok(()) => return Ok(Some(name)),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        }
        let ours = match claimed.get(&name) {
            Some(holder) => holder == song,
            None => is_own_download(db, &name, staged, origin).await,
        };
        if !ours {
            continue;
        }
        match move_blocking(staged, &name, move_over).await {
            Ok(()) => return Ok(Some(name)),
            // Windows does not replace a file that is open, such as the one that is playing.
            Err(e) => warn!("Cannot replace {}: {e}", name.display()),
        }
    }
    Ok(None)
}

async fn move_blocking(
    staged: &Path,
    target: &Path,
    how: fn(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    let (staged, target) = (staged.to_path_buf(), target.to_path_buf());
    tokio::task::spawn_blocking(move || how(&staged, &target)).await?
}

/// Puts `staged` at `relative` inside `dest_dir`. A song that cannot be put there is tried once
/// more under a free name, then goes to [`UNFINISHED_DIR`], so that it is never lost.
pub(super) async fn place(
    db: &Database,
    staged: &Path,
    dest_dir: &Path,
    relative: &Path,
    origin: &Origin<'_>,
    claimed: &mut Claimed,
    song: &str,
) -> Placement {
    let wanted = dest_dir.join(relative);
    let first = move_into_place(db, staged, &wanted, origin, claimed, song).await;
    if let Ok(Some(path)) = first {
        claimed.insert(path.clone(), song.to_string());
        return Placement::Placed(path);
    }
    if let Err(e) = first {
        warn!("Cannot move a download to {}: {e}", wanted.display());
    }
    let staged = staged.to_path_buf();
    let spare = wanted
        .file_name()
        .map(|name| dest_dir.join(UNFINISHED_DIR).join(name));
    let moved = tokio::task::spawn_blocking(move || {
        if let Ok(path) = move_to_free_name(&staged, &wanted) {
            return Placement::Placed(path);
        }
        let Some(spare) = spare else {
            return Placement::Stuck(io::ErrorKind::InvalidInput.into());
        };
        match move_to_free_name(&staged, &spare) {
            Ok(path) => Placement::Unfinished(path),
            Err(e) => Placement::Stuck(e),
        }
    })
    .await
    .unwrap_or_else(|e| Placement::Stuck(io::Error::other(e)));
    if let Placement::Placed(path) = &moved {
        claimed.insert(path.clone(), song.to_string());
    }
    moved
}

#[cfg(test)]
#[path = "place_test.rs"]
mod tests;
