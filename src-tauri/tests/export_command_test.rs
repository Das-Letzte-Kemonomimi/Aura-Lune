//! Exports: which files at the output path may be replaced, and what is proposed instead.

use auralune_desktop::commands::error::{CommandError, ErrorCode};
use auralune_desktop::commands::export::{
    ExportJob, ExportTarget, export_audio, inspect_export_target,
};
use domain::transcode::{ExportFormat, TimeRange};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use storage::Database;

/// A music folder with `Song.flac` (a real recording the library does not know) and an empty
/// library. Removed afterwards.
struct Music {
    dir: PathBuf,
    db: Database,
}

impl Music {
    async fn new() -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune-export-{}-{seq}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/tagged/tone.flac");
        std::fs::copy(fixture, dir.join("Song.flac")).unwrap();
        Self {
            dir: domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap()),
            db: Database::new_in_memory().await.unwrap(),
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    /// A file whose content is its name.
    fn add_file(&self, name: &str) -> PathBuf {
        let path = self.path(name);
        std::fs::write(&path, name).unwrap();
        path
    }

    /// A file of the library.
    async fn add_song(&self, name: &str) -> i64 {
        let path = self.add_file(name);
        self.add_row(&path).await
    }

    async fn add_row(&self, path: &Path) -> i64 {
        self.db.upsert_track(&track_at(path)).await.unwrap();
        let found = self.db.get_track_by_path(&text(path)).await.unwrap();
        found.unwrap().id
    }

    async fn export(&self, output: &Path, allow_overwrite: bool) -> Result<PathBuf, CommandError> {
        self.export_range(output, allow_overwrite, None).await
    }

    async fn export_range(
        &self,
        output: &Path,
        allow_overwrite: bool,
        time_range: Option<TimeRange>,
    ) -> Result<PathBuf, CommandError> {
        let job = self.job(output, allow_overwrite, time_range);
        export_audio(&self.db, job, |_, _, _| {}).await
    }

    fn job(
        &self,
        output: &Path,
        allow_overwrite: bool,
        time_range: Option<TimeRange>,
    ) -> ExportJob {
        ExportJob {
            input_path: text(&self.path("Song.flac")),
            output_path: text(output),
            format: ExportFormat::Wav,
            dsp_settings: None,
            time_range,
            allow_overwrite,
        }
    }

    async fn inspect(&self, output: &Path) -> ExportTarget {
        inspect_export_target(&self.db, &text(&self.path("Song.flac")), &text(output))
            .await
            .unwrap()
    }

    /// The names in the folder, sorted: nothing temporary may be left.
    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }
}

impl Drop for Music {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn text(path: &Path) -> String {
    path.to_str().unwrap().to_string()
}

/// The start of a file: all of one made by [`Music::add_file`], `RIFF` and more of an export.
fn content(path: &Path) -> String {
    let bytes = std::fs::read(path).unwrap();
    String::from_utf8_lossy(&bytes[..bytes.len().min(32)]).into_owned()
}

fn is_wav(path: &Path) -> bool {
    content(path).starts_with("RIFF")
}

fn track_at(path: &Path) -> storage::TrackRecord {
    serde_json::from_value(serde_json::json!({
        "id": 0,
        "path": text(path),
        "title": "Title",
        "artist": "Artist",
        "duration_ms": 1_000,
        "format": "WAV",
        "sample_rate": 44_100,
        "channels": 2,
        "file_size": 1_000,
        "modified_time": 1_700_000_000,
    }))
    .unwrap()
}

#[tokio::test]
async fn a_free_name_is_exported_to() {
    let music = Music::new().await;
    let output = music.path("Song.wav");
    assert_eq!(music.inspect(&output).await, ExportTarget::Free);

    let written = music.export(&output, false).await.unwrap();

    assert_eq!(written, output);
    assert!(is_wav(&output));
    assert_eq!(music.names(), ["Song.flac", "Song.wav"]);
}

#[tokio::test]
async fn an_existing_file_is_kept_unless_overwriting_is_allowed() {
    let music = Music::new().await;
    let output = music.add_file("Song.wav");

    let error = music.export(&output, false).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Validation);
    assert_eq!(content(&output), "Song.wav");
    assert_eq!(music.names(), ["Song.flac", "Song.wav"]);

    let written = music.export(&output, true).await.unwrap();
    assert_eq!(written, output);
    assert!(is_wav(&output));
    assert_eq!(music.names(), ["Song.flac", "Song.wav"]);
}

#[tokio::test]
async fn an_existing_loop_export_is_kept_too() {
    let music = Music::new().await;
    let output = music.add_file("Song_loop_0-200.wav");
    let range = TimeRange::new(0, Some(200)).unwrap();

    let error = music.export_range(&output, false, Some(range)).await;
    assert_eq!(error.unwrap_err().code, ErrorCode::Validation);
    assert_eq!(content(&output), "Song_loop_0-200.wav");
}

#[tokio::test]
async fn a_song_of_the_library_is_never_replaced() {
    let music = Music::new().await;
    music.add_song("Song.wav").await;
    let output = music.path("Song.wav");

    for allow_overwrite in [false, true] {
        let error = music.export(&output, allow_overwrite).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Validation);
        assert_eq!(content(&output), "Song.wav");
    }
}

#[tokio::test]
async fn a_merged_copy_is_never_replaced() {
    let music = Music::new().await;
    let keeper = music.add_song("Keeper.wav").await;
    let copy = music.add_song("Song.wav").await;
    let output = music.path("Song.wav");
    music
        .db
        .merge_tracks(keeper, &[copy], &[text(&output)])
        .await
        .unwrap();

    assert!(music.export(&output, true).await.is_err());
    assert_eq!(content(&output), "Song.wav");
}

/// On a drive that ignores capitals (exFAT, NTFS) both names lead to the one file. Elsewhere a hard
/// link does the same.
#[tokio::test]
async fn a_song_of_the_library_is_recognised_with_other_capitals() {
    let music = Music::new().await;
    music.add_song("SONG.wav").await;
    let output = music.path("Song.wav");
    if !output.exists() {
        std::fs::hard_link(music.path("SONG.wav"), &output).unwrap();
    }

    assert!(music.export(&output, true).await.is_err());
    assert_eq!(content(&output), "SONG.wav");
}

#[cfg(unix)]
#[tokio::test]
async fn a_song_of_the_library_is_recognised_through_a_linked_folder() {
    let music = Music::new().await;
    music.add_song("Song.wav").await;
    std::os::unix::fs::symlink(&music.dir, music.path("link")).unwrap();
    let output = music.path("link/Song.wav");

    assert_eq!(
        music.inspect(&output).await,
        ExportTarget::Protected {
            free_path: text(&music.path("link/Song (2).wav"))
        }
    );
    assert!(music.export(&output, true).await.is_err());
    assert_eq!(content(&music.path("Song.wav")), "Song.wav");
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_is_not_a_target() {
    let music = Music::new().await;
    let recording = music.add_file("Other.wav");
    let link = music.path("Song.wav");
    std::os::unix::fs::symlink(&recording, &link).unwrap();

    assert!(music.export(&link, true).await.is_err());
    let inspected =
        inspect_export_target(&music.db, &text(&music.path("Song.flac")), &text(&link)).await;
    assert_eq!(inspected.unwrap_err().code, ErrorCode::Validation);
    assert_eq!(content(&recording), "Other.wav");
}

/// Every progress report, also the last one, comes before the export gets its final name.
#[tokio::test]
async fn an_export_gets_a_free_name_when_a_file_appears_meanwhile() {
    let music = Music::new().await;
    let output = music.path("Song.wav");
    let job = music.job(&output, false, None);
    let newcomer = output.clone();

    let written = export_audio(&music.db, job, move |_, _, _| {
        std::fs::write(&newcomer, "newcomer").unwrap();
    })
    .await
    .unwrap();

    assert_eq!(content(&output), "newcomer");
    assert_eq!(written, music.path("Song (2).wav"));
    assert!(is_wav(&written));
    assert_eq!(music.names(), ["Song (2).wav", "Song.flac", "Song.wav"]);
}

#[tokio::test]
async fn a_file_that_joins_the_library_during_the_export_is_kept() {
    let music = Music::new().await;
    let output = music.add_file("Song.wav");
    let job = music.job(&output, true, None);
    let (db, runtime) = (music.db.clone(), tokio::runtime::Handle::current());
    let track = track_at(&output);

    let written = export_audio(&music.db, job, move |_, _, _| {
        runtime.block_on(db.upsert_track(&track)).unwrap();
    })
    .await
    .unwrap();

    assert_eq!(content(&output), "Song.wav");
    assert_eq!(written, music.path("Song (2).wav"));
    assert!(is_wav(&written));
}

#[tokio::test]
async fn the_source_is_never_replaced() {
    let music = Music::new().await;
    let source = music.path("Song.flac");
    let before = std::fs::read(&source).unwrap();

    assert!(music.export(&source, true).await.is_err());
    assert!(std::fs::read(&source).unwrap() == before);
    assert_eq!(
        music.inspect(&source).await,
        ExportTarget::Protected {
            free_path: text(&music.path("Song (2).flac"))
        }
    );
}

#[tokio::test]
async fn a_free_name_is_proposed_for_a_taken_one() {
    let music = Music::new().await;
    let output = music.add_file("Song.wav");
    music.add_file("Song (2).wav");
    let free_path = text(&music.path("Song (3).wav"));

    assert_eq!(
        music.inspect(&output).await,
        ExportTarget::Exists {
            free_path: free_path.clone()
        }
    );

    music.add_row(&output).await;
    assert_eq!(
        music.inspect(&output).await,
        ExportTarget::Protected { free_path }
    );
}

#[tokio::test]
async fn a_folder_is_not_a_target() {
    let music = Music::new().await;
    let folder = music.path("Song.wav");
    std::fs::create_dir(&folder).unwrap();

    for allow_overwrite in [false, true] {
        let error = music.export(&folder, allow_overwrite).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::Validation);
    }
    let inspected =
        inspect_export_target(&music.db, &text(&music.path("Song.flac")), &text(&folder)).await;
    assert_eq!(inspected.unwrap_err().code, ErrorCode::Validation);
}
