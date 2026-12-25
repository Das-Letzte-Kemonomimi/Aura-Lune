//! What files, folders and addresses sent to the queue become.

use auralune_desktop::commands::error::ErrorCode;
use auralune_desktop::commands::queue::{FolderLimits, expand_queue_uris};
use std::path::{Path, PathBuf};

const ROOMY: FolderLimits = FolderLimits {
    entries: 100,
    tracks: 100,
};

/// A folder of its own for one test, by its canonical path, removed afterwards.
struct TestDir(PathBuf);

impl TestDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("auralune_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(domain::paths::strip_verbatim_prefix(
            dir.canonicalize().unwrap(),
        ))
    }

    /// Creates a file, and the folders above it. `name` is written with `/` on every system.
    fn file(&self, name: &str) -> String {
        let path = name
            .split('/')
            .fold(self.0.clone(), |path, part| path.join(part));
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, b"x").unwrap();
        text(&path)
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn refusal(uris: Vec<String>, limits: &FolderLimits) -> ErrorCode {
    expand_queue_uris(uris, limits).unwrap_err().code
}

#[test]
fn a_folder_gives_its_audio_files_at_any_depth() {
    let dir = TestDir::new("queue_folder");
    let mut songs = vec![
        dir.file("one.flac"),
        dir.file("album/two.MP3"),
        dir.file("album/disc 2/three.opus"),
    ];
    dir.file("album/cover.jpg");
    dir.file("notes.txt");

    let mut found = expand_queue_uris(vec![text(&dir.0)], &ROOMY).unwrap();

    found.sort();
    songs.sort();
    assert_eq!(found, songs);
}

#[test]
fn a_folder_over_the_track_limit_is_refused() {
    let dir = TestDir::new("queue_many_tracks");
    for name in ["a/1.flac", "a/2.flac", "b/3.flac"] {
        dir.file(name);
    }
    let limits = |tracks| FolderLimits { tracks, ..ROOMY };

    assert_eq!(
        refusal(vec![text(&dir.0)], &limits(2)),
        ErrorCode::Validation
    );
    // The limit holds for all folders of one call together.
    let folders = vec![text(&dir.0.join("a")), text(&dir.0.join("b"))];
    assert_eq!(refusal(folders, &limits(2)), ErrorCode::Validation);
    assert_eq!(
        expand_queue_uris(vec![text(&dir.0)], &limits(3))
            .unwrap()
            .len(),
        3
    );
}

#[test]
fn a_folder_with_too_many_other_entries_is_refused() {
    let dir = TestDir::new("queue_many_entries");
    dir.file("song.flac");
    for i in 0..4 {
        dir.file(&format!("{i}.txt"));
    }
    let limits = |entries| FolderLimits { entries, ..ROOMY };

    assert_eq!(
        refusal(vec![text(&dir.0)], &limits(4)),
        ErrorCode::Validation
    );
    assert_eq!(
        expand_queue_uris(vec![text(&dir.0)], &limits(5))
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn the_filesystem_root_is_refused() {
    let temp = std::env::temp_dir().canonicalize().unwrap();
    let root = temp.ancestors().last().unwrap();

    assert_eq!(refusal(vec![text(root)], &ROOMY), ErrorCode::Validation);
}

#[test]
fn files_sent_one_by_one_have_no_limit() {
    let dir = TestDir::new("queue_single_files");
    let songs: Vec<String> = (0..5).map(|i| dir.file(&format!("{i}.flac"))).collect();
    let limits = FolderLimits {
        entries: 1,
        tracks: 1,
    };

    assert_eq!(expand_queue_uris(songs.clone(), &limits).unwrap(), songs);
}

#[test]
fn web_addresses_pass_and_missing_files_are_skipped() {
    let dir = TestDir::new("queue_addresses");
    let song = dir.file("song.flac");
    let stream = "http://192.168.1.10:8000/live".to_string();
    let sent = vec![
        stream.clone(),
        text(&dir.0.join("gone.flac")),
        dir.file("notes.txt"),
        song.clone(),
    ];

    assert_eq!(expand_queue_uris(sent, &ROOMY).unwrap(), vec![stream, song]);
}

#[test]
fn a_downloads_staging_folder_is_not_added() {
    let dir = TestDir::new("queue_staging");
    let song = dir.file("done.flac");
    dir.file(".auralune-download-0123456789abcdef-ytdlp-1/1/id/unfinished.flac");

    assert_eq!(
        expand_queue_uris(vec![text(&dir.0)], &ROOMY).unwrap(),
        [song]
    );
}
