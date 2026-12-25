//! Fake-`yt-dlp` integration tests for `YtDlpDownloadManager` and `probe_url_with_command`.

#![cfg(unix)]

use auralune_desktop::commands::ytdlp_downloads::probe::probe_url_with_command;
use auralune_desktop::commands::ytdlp_downloads::{YtDlpDownloadManager, YtDlpEnqueueRequest};
use downloads::DownloadJobState;
use library::LibraryScanner;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use storage::Database;

fn fixture_opus() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("tests/fixtures/test_sine_440hz.opus")
}

struct TestSandbox {
    root: PathBuf,
    dest_dir: PathBuf,
    cache_dir: PathBuf,
}

impl TestSandbox {
    fn new(tag: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "auralune-ytdlp-dl-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let dest_dir = root.join("downloads");
        let cache_dir = root.join("cache");
        std::fs::create_dir_all(&dest_dir).unwrap();
        std::fs::create_dir_all(&cache_dir).unwrap();
        Self {
            root,
            dest_dir,
            cache_dir,
        }
    }

    fn write_script(&self, name: &str, body: &str) -> PathBuf {
        let script = self.root.join(name);
        std::fs::write(&script, body).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        script
    }
}

impl Drop for TestSandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

async fn wait_until_terminal(
    manager: &YtDlpDownloadManager,
    job_id: &str,
) -> auralune_desktop::commands::ytdlp_downloads::YtDlpJobDto {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(job) = manager.list_jobs().into_iter().find(|j| j.id == job_id)
            && matches!(
                job.state,
                DownloadJobState::Completed
                    | DownloadJobState::Failed
                    | DownloadJobState::Cancelled
            )
        {
            return job;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for job {job_id}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[tokio::test]
async fn enqueue_downloads_indexes_and_marks_track_source() {
    let sb = TestSandbox::new("complete");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));

    let out_file = sb.dest_dir.join("Test Track.opus");
    let script = sb.write_script(
        "fake-yt-dlp.sh",
        &format!(
            "#!/bin/sh\n\
             printf 'AURALUNE_PROGRESS\\tvid1\\tTest Track\\t 50.0%%\\t100\\t200\\t500.0\\t1\\n'\n\
             cp '{}' '{}'\n\
             printf 'AURALUNE_DONE\\tvid1\\thttps://music.youtube.com/watch?v=vid1\\t{}\\n'\n",
            fixture_opus().display(),
            out_file.display(),
            out_file.display()
        ),
    );

    let manager =
        YtDlpDownloadManager::with_command_factory(db.clone(), scanner.clone(), move || {
            tokio::process::Command::new(&script)
        });

    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=vid1".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            format: Some("original".to_string()),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!(finished.completed_items, 1);
    assert_eq!(finished.items.len(), 1);
    assert_eq!(finished.items[0].state, DownloadJobState::Completed);
    assert_eq!(finished.items[0].format.as_deref(), Some("OPUS"));
    // The frontend matches a search result to its download by this id.
    assert_eq!(finished.items[0].external_id.as_deref(), Some("vid1"));

    let track = finished.items[0]
        .track
        .as_ref()
        .expect("downloaded file must be indexed into library");
    assert_eq!(track.source.as_deref(), Some("ytdlp"));
    assert_eq!(
        track.source_url.as_deref(),
        Some("https://music.youtube.com/watch?v=vid1")
    );

    // Rescanning the library folder must preserve the yt-dlp marker.
    scanner
        .scan_paths(std::slice::from_ref(&sb.dest_dir), &db)
        .await
        .unwrap();
    let canonical = out_file.canonicalize().unwrap();
    let reloaded = db
        .get_track_by_path(&canonical.to_string_lossy())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(reloaded.source.as_deref(), Some("ytdlp"));
    assert_eq!(
        reloaded.source_url.as_deref(),
        Some("https://music.youtube.com/watch?v=vid1")
    );
}

#[tokio::test]
async fn cancel_kills_running_process_and_cleans_part_files() {
    let sb = TestSandbox::new("cancel");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));

    let part_file = sb.dest_dir.join("in_progress.opus.part");
    let ready_flag = sb.root.join("started");
    let script = sb.write_script(
        "fake-yt-dlp.sh",
        &format!(
            "#!/bin/sh\n\
             touch '{}'\n\
             touch '{}'\n\
             printf 'AURALUNE_PROGRESS\\tvid2\\tLong Track\\t 12.0%%\\t100\\t800\\t100.0\\t7\\n'\n\
             sleep 30\n",
            part_file.display(),
            ready_flag.display()
        ),
    );

    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    });

    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=vid2".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();

    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !ready_flag.exists() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "fake yt-dlp never started"
        );
        tokio::time::sleep(Duration::from_millis(15)).await;
    }
    assert!(part_file.exists());

    manager.cancel(&job.id).unwrap();
    let cancelled = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(cancelled.state, DownloadJobState::Cancelled);
    assert!(
        !part_file.exists(),
        ".part temp file must be removed on cancel"
    );
}

/// A fake yt-dlp that logs its arguments, one run per line, and downloads `out_file`. With
/// `fail_first_client` it refuses a run that names the first player client, as YouTube sometimes does.
fn logging_script(
    sb: &TestSandbox,
    log_file: &std::path::Path,
    out_file: &std::path::Path,
    fail_first_client: bool,
) -> PathBuf {
    let refusal = if fail_first_client {
        "case \"$*\" in *player_client=visionos*)\n\
           echo 'ERROR: [youtube] vid1: Requested format is not available' >&2\n\
           exit 1;;\n\
         esac\n"
    } else {
        ""
    };
    sb.write_script(
        "fake-yt-dlp.sh",
        &format!(
            "#!/bin/sh\n\
             echo \"$*\" >> '{log}'\n\
             {refusal}\
             cp '{fix}' '{out}'\n\
             printf 'AURALUNE_DONE\\tvid1\\thttps://music.youtube.com/watch?v=vid1\\t{out}\\n'\n",
            log = log_file.display(),
            fix = fixture_opus().display(),
            out = out_file.display(),
        ),
    )
}

fn logged_runs(log_file: &std::path::Path) -> Vec<String> {
    std::fs::read_to_string(log_file)
        .unwrap()
        .lines()
        .map(str::to_string)
        .collect()
}

#[tokio::test]
async fn guest_download_retries_once_with_the_default_clients() {
    let sb = TestSandbox::new("retry");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    let log_file = sb.root.join("runs.log");
    let script = logging_script(&sb, &log_file, &sb.dest_dir.join("Retried.opus"), true);

    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    });
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=vid1".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!(finished.error, None);
    assert_eq!(finished.completed_items, 1);

    let runs = logged_runs(&log_file);
    assert_eq!(runs.len(), 2, "one refused run, then one retry");
    assert!(runs[0].contains("player_client=visionos"));
    assert!(!runs[1].contains("--extractor-args"));
}

#[tokio::test]
async fn failed_download_from_another_site_is_not_run_twice() {
    let sb = TestSandbox::new("no-retry");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    let log_file = sb.root.join("runs.log");
    let script = sb.write_script(
        "fake-yt-dlp.sh",
        &format!(
            "#!/bin/sh\necho \"$*\" >> '{}'\necho 'ERROR: Unable to download webpage' >&2\nexit 1\n",
            log_file.display()
        ),
    );

    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    });
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://soundcloud.com/artist/track".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Failed);
    assert!(
        finished
            .error
            .unwrap()
            .contains("Unable to download webpage")
    );
    assert_eq!(logged_runs(&log_file).len(), 1);
}

#[tokio::test]
async fn signed_in_download_uses_the_youtube_session() {
    let sb = TestSandbox::new("cookies");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    let log_file = sb.root.join("runs.log");
    let cookies = sb.root.join("cookies.txt");
    std::fs::write(&cookies, "# Netscape HTTP Cookie File\n").unwrap();
    let script = logging_script(&sb, &log_file, &sb.dest_dir.join("Signed In.opus"), false);

    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    })
    .with_youtube_cookies(cookies.clone());
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=vid1".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);

    let runs = logged_runs(&log_file);
    assert_eq!(runs.len(), 1);
    assert!(runs[0].contains(&format!("--cookies {}", cookies.display())));
    assert!(!runs[0].contains("--extractor-args"));
}

#[tokio::test]
async fn signed_out_download_passes_no_cookie_file() {
    let sb = TestSandbox::new("signed-out");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    let log_file = sb.root.join("runs.log");
    let script = logging_script(&sb, &log_file, &sb.dest_dir.join("Guest.opus"), false);

    // The sign-in keeps its cookies here, but nobody is signed in: the file does not exist.
    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    })
    .with_youtube_cookies(sb.root.join("cookies.txt"));
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=vid1".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);

    let runs = logged_runs(&log_file);
    assert!(!runs[0].contains("--cookies"));
    assert!(runs[0].contains("player_client=visionos"));
}

#[tokio::test]
async fn fifo_queue_respects_concurrency_one() {
    let sb = TestSandbox::new("fifo");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));

    let log_file = sb.root.join("order.log");
    let out1 = sb.dest_dir.join("first.opus");
    let out2 = sb.dest_dir.join("second.opus");
    let script = sb.write_script(
        "fake-yt-dlp.sh",
        &format!(
            "#!/bin/sh\n\
             url=\"\"\n\
             for a in \"$@\"; do url=\"$a\"; done\n\
             echo \"start:$url\" >> '{log}'\n\
             if echo \"$url\" | grep -q 'one'; then\n\
               sleep 0.15\n\
               cp '{fix}' '{out1}'\n\
               printf 'AURALUNE_DONE\\tone\\thttps://music.youtube.com/watch?v=one\\t{out1}\\n'\n\
             else\n\
               cp '{fix}' '{out2}'\n\
               printf 'AURALUNE_DONE\\ttwo\\thttps://music.youtube.com/watch?v=two\\t{out2}\\n'\n\
             fi\n\
             echo \"end:$url\" >> '{log}'\n",
            log = log_file.display(),
            fix = fixture_opus().display(),
            out1 = out1.display(),
            out2 = out2.display()
        ),
    );

    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    });

    let job1 = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=one".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();
    let job2 = manager
        .enqueue(YtDlpEnqueueRequest {
            url: "https://music.youtube.com/watch?v=two".to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            ..Default::default()
        })
        .await
        .unwrap();

    let done1 = wait_until_terminal(&manager, &job1.id).await;
    let done2 = wait_until_terminal(&manager, &job2.id).await;
    assert_eq!(done1.state, DownloadJobState::Completed);
    assert_eq!(done2.state, DownloadJobState::Completed);

    let lines: Vec<String> = std::fs::read_to_string(&log_file)
        .unwrap()
        .lines()
        .map(str::to_string)
        .collect();
    assert_eq!(
        lines,
        vec![
            "start:https://music.youtube.com/watch?v=one",
            "end:https://music.youtube.com/watch?v=one",
            "start:https://music.youtube.com/watch?v=two",
            "end:https://music.youtube.com/watch?v=two",
        ]
    );
}

#[tokio::test]
async fn probe_parses_single_and_playlist_json() {
    let sb = TestSandbox::new("probe");

    let single_script = sb.write_script(
        "probe-single.sh",
        "#!/bin/sh\n\
         printf '{\"id\":\"v1\",\"title\":\"Solo Song\",\"uploader\":\"Artist A\",\"duration\":185.5,\"webpage_url\":\"https://music.youtube.com/watch?v=v1\"}'\n",
    );
    let single = probe_url_with_command(
        tokio::process::Command::new(&single_script),
        "https://music.youtube.com/watch?v=v1",
    )
    .await
    .unwrap();
    assert!(!single.is_playlist);
    assert_eq!(single.title, "Solo Song");
    assert_eq!(single.entries.len(), 1);
    assert_eq!(single.entries[0].index, 1);
    assert_eq!(single.entries[0].duration_sec, Some(185.5));

    let playlist_script = sb.write_script(
        "probe-playlist.sh",
        "#!/bin/sh\n\
         printf '{\"title\":\"My Mix\",\"uploader\":\"Curator\",\"entries\":[{\"id\":\"a\",\"title\":\"Track 1\",\"duration\":120},{\"id\":\"b\",\"title\":\"Track 2\",\"duration\":240}]}'\n",
    );
    let playlist = probe_url_with_command(
        tokio::process::Command::new(&playlist_script),
        "https://music.youtube.com/playlist?list=PL1",
    )
    .await
    .unwrap();
    assert!(playlist.is_playlist);
    assert_eq!(playlist.title, "My Mix");
    assert_eq!(playlist.entries.len(), 2);
    assert_eq!(playlist.entries[0].index, 1);
    assert_eq!(playlist.entries[1].index, 2);
    assert_eq!(playlist.entries[1].title, "Track 2");
}
