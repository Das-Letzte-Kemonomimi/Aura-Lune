//! Downloads never touch files they did not make, and lose no finished song.

#![cfg(unix)]

use crate::ytdlp_downloads_test::{TestSandbox, wait_for_job, wait_until_terminal, write_tagged};
use auralune_desktop::commands::ytdlp_downloads::{
    YtDlpDownloadManager, YtDlpEnqueueRequest, YtDlpJobDto,
};
use domain::paths::is_in_download_staging;
use downloads::DownloadJobState;
use library::LibraryScanner;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::ItemKey;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};
use storage::Database;

const TRACK_URL: &str = "https://music.youtube.com/watch?v=vid1";
const ALBUM_URL: &str = "https://music.youtube.com/playlist?list=OLAK5uy_abc";
const UNFINISHED: &str = "Auralune unfinished downloads";

async fn library(sb: &TestSandbox) -> (Arc<Database>, Arc<LibraryScanner>) {
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    (db, scanner)
}

/// A manager over `db` that runs `body` instead of yt-dlp.
fn manager(
    sb: &TestSandbox,
    (db, scanner): &(Arc<Database>, Arc<LibraryScanner>),
    body: &str,
) -> YtDlpDownloadManager {
    let script = sb.fake_ytdlp(body);
    YtDlpDownloadManager::with_command_factory(db.clone(), scanner.clone(), move || {
        tokio::process::Command::new(&script)
    })
}

fn request(sb: &TestSandbox, url: &str, layout: &str) -> YtDlpEnqueueRequest {
    YtDlpEnqueueRequest {
        url: url.to_string(),
        target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
        folder_structure: Some(layout.to_string()),
        download_playlist: Some(url.contains("list=")),
        ..Default::default()
    }
}

async fn download(manager: &YtDlpDownloadManager, request: YtDlpEnqueueRequest) -> YtDlpJobDto {
    let job = manager.enqueue(request).await.unwrap();
    wait_until_terminal(manager, &job.id).await
}

/// Every file in `dir`, as paths inside it, sorted.
fn files_in(dir: &Path) -> Vec<String> {
    let mut files: Vec<String> = walkdir::WalkDir::new(dir)
        .into_iter()
        .map(Result::unwrap)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| {
            let inside = entry.path().strip_prefix(dir).unwrap();
            inside.to_string_lossy().into_owned()
        })
        .collect();
    files.sort();
    files
}

fn staging_folders(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| is_in_download_staging(path))
        .collect()
}

fn address_of(job: &YtDlpJobDto, item: usize) -> Option<&str> {
    job.items[item]
        .track
        .as_ref()
        .unwrap()
        .source_url
        .as_deref()
}

#[tokio::test]
async fn a_users_file_of_the_same_name_stays_and_downloads_make_one_copy_of_their_own() {
    let sb = TestSandbox::new("users-file");
    let users = sb.dest_dir.join("Song.opus");
    fs::write(&users, "the user's own music").unwrap();
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");

    for _ in 0..3 {
        let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;
        assert_eq!(job.state, DownloadJobState::Completed, "{:?}", job.error);
        assert!(
            job.items[0]
                .file_path
                .as_ref()
                .unwrap()
                .ends_with("Song (2).opus")
        );
    }

    assert_eq!(fs::read_to_string(&users).unwrap(), "the user's own music");
    assert_eq!(files_in(&sb.dest_dir), ["Song (2).opus", "Song.opus"]);
}

#[tokio::test]
async fn a_download_the_user_has_replaced_is_their_file_from_then_on() {
    let sb = TestSandbox::new("replaced");
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");
    download(&manager, request(&sb, TRACK_URL, "flat")).await;
    let path = sb.dest_dir.join("Song.opus");
    fs::write(&path, "the user's own music").unwrap();

    download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(fs::read_to_string(&path).unwrap(), "the user's own music");
    assert_eq!(files_in(&sb.dest_dir), ["Song (2).opus", "Song.opus"]);
}

#[tokio::test]
async fn two_songs_of_one_title_both_survive_and_keep_their_names() {
    let sb = TestSandbox::new("one-title");
    let library = library(&sb).await;
    let manager = manager(
        &sb,
        &library,
        "finish vidA Intro opus 2\nfinish vidB Intro opus 2",
    );

    for _ in 0..2 {
        let job = download(&manager, request(&sb, ALBUM_URL, "flat")).await;
        assert_eq!((job.completed_items, job.total_items), (2, 2));
        assert_eq!(files_in(&sb.dest_dir), ["Intro (2).opus", "Intro.opus"]);
        assert_eq!(
            address_of(&job, 0),
            Some("https://music.youtube.com/watch?v=vidA")
        );
        assert_eq!(
            address_of(&job, 1),
            Some("https://music.youtube.com/watch?v=vidB")
        );
    }
}

#[tokio::test]
async fn a_video_listed_twice_is_one_file_and_one_song() {
    let sb = TestSandbox::new("listed-twice");
    let library = library(&sb).await;
    let manager = manager(
        &sb,
        &library,
        "finish vidA First opus 3\nfinish vidB Second opus 3\nfinish vidA First opus 3",
    );

    let job = download(&manager, request(&sb, ALBUM_URL, "flat")).await;

    assert_eq!((job.completed_items, job.total_items), (2, 2));
    assert_eq!(job.error, None);
    assert_eq!(files_in(&sb.dest_dir), ["First.opus", "Second.opus"]);
}

#[tokio::test]
async fn a_song_that_cannot_be_put_in_its_place_outlives_the_next_job() {
    let sb = TestSandbox::new("unfinished");
    // A file where the layout wants a folder.
    fs::write(sb.dest_dir.join("Downloads"), "the user's file").unwrap();
    let library = library(&sb).await;
    let first = manager(&sb, &library, "finish vid1 Song opus");

    let job = download(&first, request(&sb, TRACK_URL, "playlist")).await;

    assert_eq!(job.state, DownloadJobState::Completed);
    let saved = sb.dest_dir.join(UNFINISHED).join("Song.opus");
    assert!(saved.is_file());
    assert!(job.error.unwrap().contains(UNFINISHED));
    assert!(job.items[0].track.is_some(), "it is still in the library");

    let next = manager(&sb, &library, "finish vid2 Other opus");
    download(
        &next,
        request(&sb, "https://music.youtube.com/watch?v=vid2", "flat"),
    )
    .await;
    assert!(saved.is_file());
    assert_eq!(staging_folders(&sb.dest_dir), Vec::<PathBuf>::new());
}

#[tokio::test]
async fn a_song_that_cannot_be_moved_at_all_stays_in_staging_for_good() {
    let sb = TestSandbox::new("stuck");
    fs::write(sb.dest_dir.join("Downloads"), "the user's file").unwrap();
    fs::write(sb.dest_dir.join(UNFINISHED), "another one").unwrap();
    let library = library(&sb).await;
    let first = manager(&sb, &library, "finish vid1 Song opus");

    let job = download(&first, request(&sb, TRACK_URL, "playlist")).await;

    assert_eq!(job.state, DownloadJobState::Failed);
    let error = job.error.unwrap();
    assert!(error.contains("could not be moved"), "{error}");
    let staging = staging_folders(&sb.dest_dir);
    assert_eq!(staging.len(), 1);
    let song = staging[0].join("1/_/_/_/vid1/Downloads/Song.opus");
    assert!(song.is_file(), "{error}");

    // However old it gets, no later job clears it away.
    make_old(&staging[0]);
    let next = manager(&sb, &library, "finish vid2 Other opus");
    download(
        &next,
        request(&sb, "https://music.youtube.com/watch?v=vid2", "flat"),
    )
    .await;
    assert!(song.is_file());
}

/// Dates `path` a week back.
fn make_old(path: &Path) {
    let then = SystemTime::now() - Duration::from_secs(7 * 24 * 60 * 60);
    fs::File::open(path).unwrap().set_modified(then).unwrap();
}

#[tokio::test]
async fn a_crashed_runs_folder_is_removed_once_it_is_old() {
    let sb = TestSandbox::new("abandoned");
    let abandoned = sb
        .dest_dir
        .join(".auralune-download-0123456789abcdef-ytdlp-1");
    let recent = sb
        .dest_dir
        .join(".auralune-download-fedcba9876543210-ytdlp-2");
    let users = sb.dest_dir.join(".auralune-download-notes");
    for dir in [&abandoned, &recent, &users] {
        fs::create_dir_all(dir.join("1")).unwrap();
        fs::write(dir.join("auralune.lock"), "").unwrap();
    }
    for dir in [&abandoned, &users] {
        make_old(&dir.join("auralune.lock"));
        make_old(dir);
    }
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");

    download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert!(!abandoned.exists());
    assert!(recent.exists());
    assert!(users.exists(), "a folder this app did not name");
}

#[tokio::test]
async fn a_job_leaves_no_staging_folder_whether_it_succeeds_or_fails() {
    let sb = TestSandbox::new("no-leftovers");
    let library = library(&sb).await;
    for body in [
        "finish vid1 Song opus",
        "mkdir -p _/_/_/vid1\necho cover > _/_/_/vid1/Song.png\necho 'ERROR: [youtube] vid1: Private video' >&2\nexit 1",
        "exit 1",
    ] {
        let manager = manager(&sb, &library, body);
        download(&manager, request(&sb, TRACK_URL, "flat")).await;
        assert_eq!(
            staging_folders(&sb.dest_dir),
            Vec::<PathBuf>::new(),
            "{body}"
        );
    }
    assert_eq!(files_in(&sb.dest_dir), ["Song.opus"]);
}

#[tokio::test]
async fn cancel_keeps_the_finished_songs_and_removes_the_rest() {
    let sb = TestSandbox::new("cancel-list");
    let library = library(&sb).await;
    let manager = manager(
        &sb,
        &library,
        "finish vidA First opus 2\nmkdir -p _/_/_/vidB\necho half > _/_/_/vidB/Second.opus.part\nexec sleep 30",
    );
    let job = manager
        .enqueue(request(&sb, ALBUM_URL, "flat"))
        .await
        .unwrap();
    wait_for_job(&manager, &job.id, "the first song", |j| {
        j.completed_items == 1
    })
    .await;

    manager.cancel(&job.id).unwrap();
    let cancelled = wait_until_terminal(&manager, &job.id).await;

    assert_eq!(cancelled.state, DownloadJobState::Cancelled);
    assert_eq!(files_in(&sb.dest_dir), ["First.opus"]);
    assert_eq!(staging_folders(&sb.dest_dir), Vec::<PathBuf>::new());
}

#[tokio::test]
async fn each_run_starts_in_an_empty_folder_of_its_own() {
    let sb = TestSandbox::new("fresh-retry");
    let library = library(&sb).await;
    // The first run leaves a broken file and is refused; the second must not find it.
    let manager = manager(
        &sb,
        &library,
        "if [ -e _/_/_/vid1/Song.opus ]; then echo 'ERROR: found the broken file' >&2; exit 2; fi\n\
         case \"$all\" in *player_client=visionos*)\n\
           mkdir -p _/_/_/vid1; echo broken > _/_/_/vid1/Song.webm; echo broken > _/_/_/vid1/Song.opus\n\
           echo 'ERROR: [youtube] vid1: Requested format is not available' >&2\n\
           echo 'ERROR: Conversion failed!' >&2\n\
           exit 1;;\n\
         esac\n\
         finish vid1 Song opus",
    );

    let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(job.state, DownloadJobState::Completed, "{:?}", job.error);
    assert_eq!(files_in(&sb.dest_dir), ["Song.opus"]);
}

#[tokio::test]
async fn a_finished_song_yt_dlp_did_not_report_is_imported_and_a_half_converted_one_is_not() {
    let sb = TestSandbox::new("unreported");
    let library = library(&sb).await;
    // ffmpeg writes straight to the final name and the source stays until it is done.
    let manager = manager(
        &sb,
        &library,
        "finish vidA First opus 3\n\
         mkdir -p _/_/_/vidB _/_/_/vidC\n\
         cp \"$fix\" _/_/_/vidB/Second.opus; echo cover > _/_/_/vidB/Second.jpg\n\
         cp \"$fix\" _/_/_/vidC/Third.opus; echo source > _/_/_/vidC/Third.webm\n\
         exit 1",
    );

    let job = download(&manager, request(&sb, ALBUM_URL, "flat")).await;

    assert_eq!(files_in(&sb.dest_dir), ["First.opus", "Second.opus"]);
    let second = job
        .items
        .iter()
        .find(|i| i.external_id.as_deref() == Some("vidB"))
        .expect("the unreported song is an item of the job");
    assert_eq!(second.state, DownloadJobState::Completed);
    assert_eq!(
        second.track.as_ref().unwrap().source_url.as_deref(),
        Some("https://music.youtube.com/watch?v=vidB")
    );
}

/// The fixtures of two lengths.
fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures")
        .join(name)
}

#[tokio::test]
async fn a_users_file_is_safe_after_the_library_has_read_it_in() {
    let sb = TestSandbox::new("rescanned");
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");
    download(&manager, request(&sb, TRACK_URL, "flat")).await;
    let path = sb.dest_dir.join("Song.opus");
    // Their own music under the same name, which the next refresh takes over into the row.
    fs::copy(fixture("test_sine_440hz.opus"), &path).unwrap();
    library
        .1
        .scan_paths(std::slice::from_ref(&path), &library.0)
        .await
        .unwrap();

    download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(
        fs::read(&path).unwrap(),
        fs::read(fixture("test_sine_440hz.opus")).unwrap()
    );
    assert_eq!(files_in(&sb.dest_dir), ["Song (2).opus", "Song.opus"]);
}

/// A line yt-dlp prints for a site that is not YouTube, once the song before it has been taken.
fn done_elsewhere(sb: &TestSandbox, id: &str, source: &Path, address: &str) -> String {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    let tagged = sb.root.join(format!("elsewhere-{number}.opus"));
    write_tagged(source, &tagged, address);
    format!(
        "mkdir -p _/_/_/{id}\n\
         while [ -e _/_/_/{id}/Episode.opus ]; do sleep 0.02; done\n\
         cp '{}' _/_/_/{id}/Episode.opus\n\
         printf 'AURALUNE_DONE\\t{id}\\t{address}\\t\"%s/_/_/_/{id}/Episode.opus\"\\t{{}}\\tNA\\n' \"$PWD\"\n",
        tagged.display()
    )
}

#[tokio::test]
async fn two_items_of_another_site_with_one_id_do_not_replace_each_other() {
    let sb = TestSandbox::new("one-id");
    let source = fixture("test_sine_440hz.opus");
    let body = done_elsewhere(&sb, "audio", &source, "https://example.com/1/audio.mp3")
        + &done_elsewhere(&sb, "audio", &source, "https://example.com/22/audio.mp3");
    let library = library(&sb).await;
    let manager = manager(&sb, &library, &body);

    download(
        &manager,
        request(&sb, "https://example.com/feed?list=1", "flat"),
    )
    .await;

    assert_eq!(files_in(&sb.dest_dir), ["Episode (2).opus", "Episode.opus"]);
}

#[tokio::test]
async fn a_page_that_now_holds_something_else_keeps_the_earlier_download() {
    let sb = TestSandbox::new("same-page");
    let page = "https://example.com/latest";
    let library = library(&sb).await;
    for (name, expected) in [
        ("test_sine_440hz.opus", 1),
        ("test_sine_440hz.opus", 1),
        ("tagged/tone.opus", 2),
    ] {
        let body = done_elsewhere(&sb, "audio", &fixture(name), page);
        download(&manager(&sb, &library, &body), request(&sb, page, "flat")).await;
        assert_eq!(files_in(&sb.dest_dir).len(), expected, "{name}");
    }
}

#[tokio::test]
async fn a_title_of_dots_neither_loses_the_song_nor_leaves_the_staging_folder() {
    let sb = TestSandbox::new("dots");
    let users = sb.dest_dir.join("Mine.opus");
    fs::write(&users, "the user's own music").unwrap();
    let library = library(&sb).await;
    // Where `_/_/_/%(id)s/%(playlist_title)s/…` lands when the title is `..`.
    let manager = manager(
        &sb,
        &library,
        "mkdir -p _/_/_/vid1\n\
         cp \"$fix\" _/_/_/Mine.opus\n\
         printf 'AURALUNE_DONE\\tvid1\\tNA\\t\"%s/_/_/_/vid1/../Mine.opus\"\\t{}\\tNA\\n' \"$PWD\"",
    );

    let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(job.state, DownloadJobState::Completed, "{:?}", job.error);
    assert_eq!(fs::read_to_string(&users).unwrap(), "the user's own music");
    assert_eq!(files_in(&sb.dest_dir), ["Mine (2).opus", "Mine.opus"]);
}

#[tokio::test]
async fn a_killed_yt_dlp_is_not_trusted_about_files_it_did_not_report() {
    let sb = TestSandbox::new("killed");
    let library = library(&sb).await;
    let manager = manager(
        &sb,
        &library,
        "finish vidA First opus 2\nmkdir -p _/_/_/vidB\necho half > _/_/_/vidB/Second.opus\nkill -9 $$",
    );

    download(&manager, request(&sb, ALBUM_URL, "flat")).await;

    assert_eq!(files_in(&sb.dest_dir), ["First.opus"]);
}

fn file_path(job: &YtDlpJobDto, item: usize) -> &str {
    job.items[item].file_path.as_deref().unwrap()
}

/// Changes the title as a tag editor does, and lets the library read the file in again.
async fn retitle(path: &Path, (db, scanner): &(Arc<Database>, Arc<LibraryScanner>)) {
    let mut file = lofty::read_from_path(path).unwrap();
    let tag = file.primary_tag_mut().unwrap();
    tag.insert_text(ItemKey::TrackTitle, "My own title".to_string());
    file.save_to_path(path, WriteOptions::default()).unwrap();
    scanner.scan_paths(&[path.to_path_buf()], db).await.unwrap();
}

#[tokio::test]
async fn downloading_a_song_again_keeps_the_one_file_in_every_format() {
    for ext in ["opus", "flac", "m4a", "mp3"] {
        let sb = TestSandbox::new(&format!("again-{ext}"));
        let library = library(&sb).await;
        let manager = manager(&sb, &library, &format!("finish vid1 Song {ext}"));

        for _ in 0..3 {
            let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;
            assert_eq!(job.state, DownloadJobState::Completed, "{:?}", job.error);
            assert!(file_path(&job, 0).ends_with(&format!("Song.{ext}")));
            assert_eq!(address_of(&job, 0), Some(TRACK_URL), "{ext}");
        }

        assert_eq!(files_in(&sb.dest_dir), [format!("Song.{ext}")]);
    }
}

#[tokio::test]
async fn tags_edited_in_the_app_survive_a_retry_and_a_repeat() {
    let sb = TestSandbox::new("edited");
    let library = library(&sb).await;
    let first = manager(
        &sb,
        &library,
        "finish vidA First opus 2\necho 'ERROR: [youtube] vidB: Private video' >&2\nexit 1",
    );
    download(&first, request(&sb, ALBUM_URL, "flat")).await;
    let path = sb.dest_dir.join("First.opus");
    retitle(&path, &library).await;
    let edited = fs::read(&path).unwrap();

    let retry = manager(
        &sb,
        &library,
        "finish vidA First opus 2\nfinish vidB Second opus 2",
    );
    for _ in 0..2 {
        let job = download(&retry, request(&sb, ALBUM_URL, "flat")).await;
        assert_eq!((job.completed_items, job.total_items), (2, 2));
        assert!(file_path(&job, 0).ends_with("First.opus"));
        assert_eq!(job.items[0].track.as_ref().unwrap().title, "My own title");
        assert_eq!(fs::read(&path).unwrap(), edited);
        assert_eq!(files_in(&sb.dest_dir), ["First.opus", "Second.opus"]);
    }
}

#[tokio::test]
async fn a_download_a_refresh_merged_into_another_track_gets_no_numbered_copy() {
    let sb = TestSandbox::new("merged");
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");
    let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;
    let merged = job.items[0].track.as_ref().unwrap();
    let other = sb.dest_dir.join("Other.opus");
    fs::copy(fixture("test_sine_440hz.opus"), &other).unwrap();
    library
        .1
        .scan_paths(std::slice::from_ref(&other), &library.0)
        .await
        .unwrap();
    let keeper = library
        .0
        .find_track_by_path_or_uri(&other.to_string_lossy())
        .await
        .unwrap()
        .unwrap();
    library
        .0
        .merge_tracks(keeper.id, &[merged.id], std::slice::from_ref(&merged.path))
        .await
        .unwrap();

    let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(job.state, DownloadJobState::Completed, "{:?}", job.error);
    assert!(file_path(&job, 0).ends_with("Song.opus"));
    assert_eq!(job.items[0].track.as_ref().unwrap().id, keeper.id);
    assert_eq!(files_in(&sb.dest_dir), ["Other.opus", "Song.opus"]);
}

#[tokio::test]
async fn a_users_own_copy_of_the_song_is_kept_and_stays_theirs() {
    let sb = TestSandbox::new("own-copy");
    let path = sb.dest_dir.join("Song.opus");
    write_tagged(&fixture("test_sine_440hz.opus"), &path, TRACK_URL);
    let copy = fs::read(&path).unwrap();
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");

    let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(job.state, DownloadJobState::Completed, "{:?}", job.error);
    assert_eq!(fs::read(&path).unwrap(), copy);
    assert_eq!(files_in(&sb.dest_dir), ["Song.opus"]);
    let track = job.items[0].track.as_ref().expect("read into the library");
    assert_eq!(track.source, None, "not marked as a download");
}

#[tokio::test]
async fn a_video_listed_twice_leaves_a_file_the_user_changed_in_between() {
    let sb = TestSandbox::new("changed-between");
    let library = library(&sb).await;
    let marker = sb.root.join("changed");
    let manager = manager(
        &sb,
        &library,
        &format!(
            "finish vidA First opus 2\nwhile [ ! -e '{}' ]; do sleep 0.02; done\nfinish vidA First opus 2",
            marker.display()
        ),
    );
    let job = manager
        .enqueue(request(&sb, ALBUM_URL, "flat"))
        .await
        .unwrap();
    wait_for_job(&manager, &job.id, "the first song", |j| {
        j.completed_items == 1
    })
    .await;
    let path = sb.dest_dir.join("First.opus");
    fs::write(&path, "the user's own music").unwrap();
    fs::write(&marker, "").unwrap();

    wait_until_terminal(&manager, &job.id).await;

    assert_eq!(fs::read_to_string(&path).unwrap(), "the user's own music");
    assert_eq!(files_in(&sb.dest_dir), ["First.opus"]);
}

#[tokio::test]
async fn two_songs_of_one_page_do_not_share_a_file() {
    let sb = TestSandbox::new("one-page");
    let source = fixture("test_sine_440hz.opus");
    let page = "https://example.com/page";
    let body =
        done_elsewhere(&sb, "one", &source, page) + &done_elsewhere(&sb, "two", &source, page);
    let library = library(&sb).await;
    let manager = manager(&sb, &library, &body);

    for _ in 0..2 {
        let job = download(
            &manager,
            request(&sb, "https://example.com/feed?list=1", "flat"),
        )
        .await;
        assert_eq!(files_in(&sb.dest_dir), ["Episode (2).opus", "Episode.opus"]);
        // The second song never takes the first one's file for its own.
        assert!(file_path(&job, 0).ends_with("Episode.opus"));
        assert!(file_path(&job, 1).ends_with("Episode (2).opus"));
    }
}

/// A day-old folder of a run that ended without its app, with a finished and a half-made song.
fn crashed_run(sb: &TestSandbox) -> PathBuf {
    let root = sb
        .dest_dir
        .join(".auralune-download-0123456789abcdef-ytdlp-1");
    let video = root.join("1/_/_/_/vid9/Album");
    fs::create_dir_all(&video).unwrap();
    fs::write(root.join("auralune.lock"), "").unwrap();
    fs::write(video.join("Done.opus"), "a finished song").unwrap();
    fs::write(video.join("Half.opus"), "half").unwrap();
    fs::write(video.join("Half.webm"), "source").unwrap();
    make_old(&root.join("auralune.lock"));
    make_old(&root);
    root
}

#[tokio::test]
async fn a_finished_song_a_crashed_run_left_is_kept() {
    let sb = TestSandbox::new("rescue");
    let root = crashed_run(&sb);
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");

    download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert!(!root.exists());
    let kept = sb.dest_dir.join(UNFINISHED).join("Done.opus");
    assert_eq!(fs::read_to_string(kept).unwrap(), "a finished song");
    assert_eq!(
        files_in(&sb.dest_dir),
        [format!("{UNFINISHED}/Done.opus"), "Song.opus".to_string()]
    );
}

#[tokio::test]
async fn a_crashed_runs_folder_stays_while_its_song_cannot_be_moved_out() {
    let sb = TestSandbox::new("no-rescue");
    let root = crashed_run(&sb);
    fs::write(sb.dest_dir.join(UNFINISHED), "the user's file").unwrap();
    let library = library(&sb).await;
    let manager = manager(&sb, &library, "finish vid1 Song opus");

    download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert!(root.join("1/_/_/_/vid9/Album/Done.opus").is_file());
}

#[tokio::test]
async fn a_folder_name_that_may_be_a_cut_id_is_not_taken_for_one() {
    let sb = TestSandbox::new("cut-id");
    let library = library(&sb).await;
    let folder = "x".repeat(80);
    let manager = manager(
        &sb,
        &library,
        &format!("mkdir -p _/_/_/{folder}\ncp \"$fix\" _/_/_/{folder}/Long.opus\nexit 1"),
    );

    let job = download(&manager, request(&sb, TRACK_URL, "flat")).await;

    assert_eq!(files_in(&sb.dest_dir), ["Long.opus"]);
    assert_eq!(address_of(&job, 0), Some(TRACK_URL));
}
