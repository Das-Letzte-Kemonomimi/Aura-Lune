//! Fake-`yt-dlp` integration tests for `YtDlpDownloadManager` and `probe_url_with_command`.

#![cfg(unix)]

use auralune_desktop::commands::integrations::search::resolution::PlayingUri;
use auralune_desktop::commands::integrations::{
    YOUTUBE_COOKIE_KEY, build_provider_registry, youtube_cookies_file,
};
use auralune_desktop::commands::ytdlp_downloads::probe::probe_url_with_command;
use auralune_desktop::commands::ytdlp_downloads::{
    YtDlpDownloadManager, YtDlpEnqueueRequest, YtDlpJobDto,
};
use downloads::DownloadJobState;
use library::LibraryScanner;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::{ItemKey, ItemValue, TagItem, TagType};
use std::collections::HashMap;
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

pub(crate) struct TestSandbox {
    pub(crate) root: PathBuf,
    pub(crate) dest_dir: PathBuf,
    pub(crate) cache_dir: PathBuf,
}

impl TestSandbox {
    pub(crate) fn new(tag: &str) -> Self {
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

/// Shell the fake yt-dlp scripts start with, so they behave like the real program: it writes into
/// the folder it is started in, in the folders `-o` names, takes the format from
/// `--audio-format`, and prints progress only when `--progress` is passed.
const PRELUDE: &str = r#"#!/bin/sh
all="$*"
out_dir="$PWD"; layout=""; fmt=""; show_progress=0; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) shift
        case "$1" in
          '_/_/_/%(id).80B/%(title)s'*) layout="";;
          '_/_/_/%(id).80B/%(playlist_title'*) layout="Downloads/";;
          '_/_/_/%(id).80B/%(artist'*) layout="Artist/Album/";;
          *) echo "ERROR: unexpected output template $1" >&2; exit 2;;
        esac;;
    --audio-format) shift; fmt="$1";;
    --config-locations) shift; all="$all $(cat "$1")";;
    --progress) show_progress=1;;
    --) shift; url="$1";;
  esac
  shift
done
# progress ID TITLE PERCENT ENTRIES [BYTES]
progress() {
  if [ "$show_progress" = 1 ]; then
    printf 'AURALUNE_PROGRESS\t%s\t"%s"\t%s\t%s\t200\t500.0\t1\t%s\n' "$1" "$2" "$3" "${5:-100}" "$4"
  fi
}
# finish ID NAME EXT [ENTRIES]: writes the file and reports it. A song already on disk gets
# this line and no progress.
finish() {
  dir="_/_/_/$1/$layout"
  mkdir -p "$out_dir/$dir"
  src="$tags/$1.$3"; [ -e "$src" ] || src="$fix"
  cp "$src" "$out_dir/$dir$2.$3"
  printf 'AURALUNE_DONE\t%s\thttps://music.youtube.com/watch?v=%s\t"%s/%s%s.%s"\t{"title": "%s"}\t%s\n' "$1" "$1" "$out_dir" "$dir" "$2" "$3" "$2" "${4:-NA}"
}
wait_for() { while [ ! -e "$1" ]; do sleep 0.02; done; }
"#;

impl TestSandbox {
    pub(crate) fn fake_ytdlp(&self, body: &str) -> PathBuf {
        let tags = self.root.join("tagged");
        std::fs::create_dir_all(&tags).unwrap();
        // Real downloads carry their video's address in their tags.
        for id in body.split("finish ").skip(1) {
            let id = id.split_whitespace().next().unwrap();
            let address = format!("https://music.youtube.com/watch?v={id}");
            write_tagged(&fixture_opus(), &tags.join(format!("{id}.opus")), &address);
            for ext in ["flac", "m4a", "mp3"] {
                let tone = fixture_opus().with_file_name(format!("tagged/tone.{ext}"));
                write_tagged(&tone, &tags.join(format!("{id}.{ext}")), &address);
            }
        }
        self.write_script(
            "fake-yt-dlp.sh",
            &format!(
                "{PRELUDE}fix='{}'\ntags='{}'\n{body}\n",
                fixture_opus().display(),
                tags.display()
            ),
        )
    }
}

/// Copies an audio file and tags it as yt-dlp does: the video's description, and `address` after
/// it in Vorbis comments or in the comment elsewhere.
pub(crate) fn write_tagged(from: &std::path::Path, to: &std::path::Path, address: &str) {
    std::fs::copy(from, to).unwrap();
    let mut file = lofty::read_from_path(to).unwrap();
    let tag = file.primary_tag_mut().expect("the fixtures are tagged");
    tag.remove_key(ItemKey::Comment);
    tag.remove_key(ItemKey::Description);
    let text = |text: &str| ItemValue::Text(text.to_string());
    let video = TagItem::new(ItemKey::Description, text("Provided to YouTube by Label"));
    // ID3 has no such field.
    tag.push(video);
    let key = match tag.tag_type() {
        TagType::VorbisComments => ItemKey::Description,
        _ => ItemKey::Comment,
    };
    assert!(tag.push(TagItem::new(key, text(address))));
    file.save_to_path(to, WriteOptions::default()).unwrap();
}

impl Drop for TestSandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

pub(crate) async fn wait_until_terminal(
    manager: &YtDlpDownloadManager,
    job_id: &str,
) -> YtDlpJobDto {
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

    let out_file = sb.dest_dir.join("Downloads/Test Track.opus");
    let script = sb.fake_ytdlp(
        "progress vid1 'Test Track' ' 50.0%' NA\n\
         finish vid1 'Test Track' opus",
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

    // Somebody else's download in progress, such as a browser's, in the same folder.
    let users_part = sb.dest_dir.join("browser.zip.part");
    std::fs::write(&users_part, "not ours").unwrap();
    let ready_flag = sb.root.join("started");
    let script = sb.fake_ytdlp(&format!(
        "mkdir -p _/_/_/vid2\n\
         touch _/_/_/vid2/in_progress.opus.part\n\
         touch '{}'\n\
         progress vid2 'Long Track' ' 12.0%' NA\n\
         exec sleep 30",
        ready_flag.display()
    ));

    let manager = manager_running(&sb, script).await;

    let job = enqueue(&sb, &manager, "https://music.youtube.com/watch?v=vid2").await;

    wait_for_start(&ready_flag).await;

    manager.cancel(&job.id).unwrap();
    let cancelled = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(cancelled.state, DownloadJobState::Cancelled);
    assert!(users_part.exists(), "a file that is not ours was removed");
    assert_eq!(
        std::fs::read_dir(&sb.dest_dir).unwrap().count(),
        1,
        "nothing of the cancelled download may stay"
    );
}

/// A fake yt-dlp that logs its arguments, one run per line, and downloads `name`. With
/// `fail_first_client` it refuses a run that names the first player client, as YouTube sometimes does.
fn logging_script(
    sb: &TestSandbox,
    log_file: &std::path::Path,
    name: &str,
    fail_first_client: bool,
) -> PathBuf {
    let refusal = if fail_first_client {
        "case \"$all\" in *player_client=visionos*)\n\
           echo 'ERROR: [youtube] vid1: Requested format is not available' >&2\n\
           exit 1;;\n\
         esac\n"
    } else {
        ""
    };
    sb.fake_ytdlp(&format!(
        "echo \"$all\" >> '{log}'\n\
         {refusal}\
         finish vid1 '{name}' opus",
        log = log_file.display(),
    ))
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
    let log_file = sb.root.join("runs.log");
    let script = logging_script(&sb, &log_file, "Retried", true);

    let manager = manager_running(&sb, script).await;
    let job = enqueue(&sb, &manager, TRACK_URL).await;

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
    let log_file = sb.root.join("runs.log");
    let script = sb.write_script(
        "fake-yt-dlp.sh",
        &format!(
            "#!/bin/sh\necho \"$*\" >> '{}'\necho 'ERROR: Unable to download webpage' >&2\nexit 1\n",
            log_file.display()
        ),
    );

    let manager = manager_running(&sb, script).await;
    let job = enqueue(&sb, &manager, "https://soundcloud.com/artist/track").await;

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

/// Loads the providers as signed in and returns the cookie file.
fn sign_in_to_youtube(data_dir: &std::path::Path) -> PathBuf {
    let cookie = (
        YOUTUBE_COOKIE_KEY.to_string(),
        "SAPISID=first; SID=s1".to_string(),
    );
    build_provider_registry(
        &HashMap::from([cookie]),
        data_dir,
        None,
        PlayingUri::default(),
    );
    youtube_cookies_file(data_dir)
}

/// yt-dlp writes its cookies when it ends, here after the sign-out.
#[tokio::test]
async fn a_running_download_cannot_undo_a_sign_out() {
    let sb = TestSandbox::new("sign-out-during-run");
    let cookies = sign_in_to_youtube(&sb.root);
    let (started, signed_out) = (sb.root.join("started"), sb.root.join("signed-out"));
    let script = sb.fake_ytdlp(&format!(
        "jar=$(echo \"$all\" | sed 's/.*--cookies \\([^ ]*\\).*/\\1/')\n\
         echo > '{started}'\n\
         wait_for '{signed_out}'\n\
         finish vid1 Song opus\n\
         printf '.youtube.com\\tTRUE\\t/\\tTRUE\\t2147483647\\tSAPISID\\tsecond\\n' > \"$jar\"",
        started = started.display(),
        signed_out = signed_out.display(),
    ));
    let manager = manager_running(&sb, script)
        .await
        .with_youtube_cookies(cookies.clone());
    let job = enqueue(&sb, &manager, TRACK_URL).await;

    wait_for_start(&started).await;
    build_provider_registry(&HashMap::new(), &sb.root, None, PlayingUri::default());
    std::fs::write(&signed_out, "").unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    assert!(!cookies.exists());
}

#[tokio::test]
async fn signed_in_download_uses_the_youtube_session() {
    let sb = TestSandbox::new("cookies");
    let log_file = sb.root.join("runs.log");
    let cookies = sign_in_to_youtube(&sb.root);
    let script = logging_script(&sb, &log_file, "Signed In", false);

    let manager = manager_running(&sb, script)
        .await
        .with_youtube_cookies(cookies.clone());
    let job = enqueue(&sb, &manager, TRACK_URL).await;

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);

    let runs = logged_runs(&log_file);
    assert_eq!(runs.len(), 1);
    // A copy: yt-dlp writes to the file it is given when it ends.
    assert!(runs[0].contains("--cookies "));
    assert!(!runs[0].contains(&format!("--cookies {}", cookies.display())));
    let copies = cookies.with_file_name("yt-dlp-runs");
    assert_eq!(std::fs::read_dir(copies).unwrap().count(), 0);
    assert!(!runs[0].contains("--extractor-args"));
}

#[tokio::test]
async fn signed_out_download_passes_no_cookie_file() {
    let sb = TestSandbox::new("signed-out");
    let log_file = sb.root.join("runs.log");
    let script = logging_script(&sb, &log_file, "Guest", false);

    // Left behind by an earlier sign-in; nobody is signed in now.
    let cookies = sb.root.join("cookies.txt");
    std::fs::write(&cookies, "# Netscape HTTP Cookie File\n").unwrap();
    let manager = manager_running(&sb, script)
        .await
        .with_youtube_cookies(cookies);
    let job = enqueue(&sb, &manager, TRACK_URL).await;

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);

    let runs = logged_runs(&log_file);
    assert!(!runs[0].contains("--cookies"));
    assert!(runs[0].contains("player_client=visionos"));
}

#[tokio::test]
async fn fifo_queue_respects_concurrency_one() {
    let sb = TestSandbox::new("fifo");

    let log_file = sb.root.join("order.log");
    let script = sb.fake_ytdlp(&format!(
        "echo \"start:$url\" >> '{log}'\n\
         case \"$url\" in\n\
           *one) sleep 0.15; finish one first opus;;\n\
           *) finish two second opus;;\n\
         esac\n\
         echo \"end:$url\" >> '{log}'",
        log = log_file.display(),
    ));

    let manager = manager_running(&sb, script).await;

    let job1 = enqueue(&sb, &manager, "https://music.youtube.com/watch?v=one").await;
    let job2 = enqueue(&sb, &manager, "https://music.youtube.com/watch?v=two").await;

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

const TRACK_URL: &str = "https://music.youtube.com/watch?v=vid1";
const ALBUM_URL: &str = "https://music.youtube.com/playlist?list=OLAK5uy_abc";

/// A manager over a fresh library that runs `script` instead of yt-dlp.
async fn manager_running(sb: &TestSandbox, script: PathBuf) -> YtDlpDownloadManager {
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    })
}

/// Waits for the file with which a fake yt-dlp says that it runs.
async fn wait_for_start(flag: &std::path::Path) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while !flag.exists() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "yt-dlp never started"
        );
        tokio::time::sleep(Duration::from_millis(15)).await;
    }
}

async fn enqueue(sb: &TestSandbox, manager: &YtDlpDownloadManager, url: &str) -> YtDlpJobDto {
    let request = YtDlpEnqueueRequest {
        url: url.to_string(),
        target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
        ..Default::default()
    };
    manager.enqueue(request).await.unwrap()
}

async fn enqueue_as(
    sb: &TestSandbox,
    manager: &YtDlpDownloadManager,
    url: &str,
    format: &str,
) -> YtDlpJobDto {
    manager
        .enqueue(YtDlpEnqueueRequest {
            url: url.to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            format: Some(format.to_string()),
            download_playlist: Some(url == ALBUM_URL),
            ..Default::default()
        })
        .await
        .unwrap()
}

async fn run_to_end(sb: &TestSandbox, url: &str, format: &str, body: &str) -> YtDlpJobDto {
    let manager = manager_running(sb, sb.fake_ytdlp(body)).await;
    let job = enqueue_as(sb, &manager, url, format).await;
    wait_until_terminal(&manager, &job.id).await
}

pub(crate) async fn wait_for_job(
    manager: &YtDlpDownloadManager,
    job_id: &str,
    what: &str,
    ready: impl Fn(&YtDlpJobDto) -> bool,
) -> YtDlpJobDto {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    loop {
        let job = manager.list_jobs().into_iter().find(|j| j.id == job_id);
        if let Some(job) = job.filter(|j| ready(j)) {
            return job;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "timed out waiting for {what}"
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn progress_is_reported_and_never_steps_back() {
    let sb = TestSandbox::new("progress");
    let go = sb.root.join("go");
    // Fragmented audio has only an estimate of its size, so yt-dlp's percentage can fall.
    let script = sb.fake_ytdlp(&format!(
        "progress vid1 'Song' ' 50.0%' NA 100\n\
         progress vid1 'Song' ' 30.0%' NA 120\n\
         wait_for '{}'\n\
         finish vid1 'Song' opus",
        go.display()
    ));
    let manager = manager_running(&sb, script).await;
    let job = enqueue_as(&sb, &manager, TRACK_URL, "original").await;

    let running = wait_for_job(&manager, &job.id, "both progress lines", |j| {
        j.items.iter().any(|i| i.downloaded_bytes == Some(120))
    })
    .await;
    assert_eq!(running.percent, 50.0);
    assert_eq!(running.items[0].percent, 50.0);
    assert_eq!(running.items[0].external_id.as_deref(), Some("vid1"));

    std::fs::write(&go, "").unwrap();
    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!(finished.percent, 100.0);
}

#[tokio::test]
async fn album_songs_keep_their_own_id_and_address() {
    let sb = TestSandbox::new("album-ids");
    let finished = run_to_end(
        &sb,
        ALBUM_URL,
        "original",
        "progress vidA 'First' '100.0%' 2\n\
         finish vidA First opus\n\
         progress vidB 'Second' '100.0%' 2\n\
         finish vidB Second opus",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!(finished.error, None);
    let ids: Vec<_> = finished
        .items
        .iter()
        .map(|i| i.external_id.as_deref())
        .collect();
    assert_eq!(ids, [Some("vidA"), Some("vidB")]);
    let addresses: Vec<_> = finished
        .items
        .iter()
        .map(|i| i.track.as_ref().unwrap().source_url.as_deref())
        .collect();
    assert_eq!(
        addresses,
        [
            Some("https://music.youtube.com/watch?v=vidA"),
            Some("https://music.youtube.com/watch?v=vidB"),
        ]
    );
}

#[tokio::test]
async fn album_percentage_counts_all_its_songs_from_the_start() {
    let sb = TestSandbox::new("album-percent");
    let go = sb.root.join("go");
    let script = sb.fake_ytdlp(&format!(
        "progress vidA First '100.0%' 4\n\
         finish vidA First opus\n\
         wait_for '{go}1'\n\
         progress vidB Second ' 40.0%' 4\n\
         wait_for '{go}2'\n\
         finish vidB Second opus",
        go = go.display()
    ));
    let manager = manager_running(&sb, script).await;
    let job = enqueue_as(&sb, &manager, ALBUM_URL, "original").await;

    let first = wait_for_job(&manager, &job.id, "the first song", |j| {
        j.completed_items == 1
    })
    .await;
    assert_eq!((first.total_items, first.percent), (4, 25.0));

    std::fs::write(sb.root.join("go1"), "").unwrap();
    let second = wait_for_job(&manager, &job.id, "the second song", |j| j.items.len() == 2).await;
    assert_eq!(second.percent, 35.0);
    std::fs::write(sb.root.join("go2"), "").unwrap();
    wait_until_terminal(&manager, &job.id).await;
}

#[tokio::test]
async fn album_percentage_stops_at_the_requested_number_of_songs() {
    let sb = TestSandbox::new("album-max");
    let manager = manager_running(
        &sb,
        sb.fake_ytdlp(
            "progress vidA First '100.0%' 10\n\
             finish vidA First opus\n\
             progress vidB Second '100.0%' 10\n\
             finish vidB Second opus\n\
             exit 101",
        ),
    )
    .await;
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: ALBUM_URL.to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            download_playlist: Some(true),
            max_items: Some(2),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!((finished.completed_items, finished.total_items), (2, 2));
    assert_eq!(finished.error, None);
}

#[tokio::test]
async fn a_line_that_is_not_utf8_does_not_end_the_reading() {
    let sb = TestSandbox::new("encoding");
    let finished = run_to_end(
        &sb,
        ALBUM_URL,
        "original",
        "printf 'AURALUNE_PROGRESS\\tvid0\\t\"caf\\351\"\\t 10.0%%\\t1\\t2\\t3\\t4\\tNA\\n'\n\
         printf 'caf\\351\\n'\n\
         finish vid1 Song opus",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    let song = finished
        .items
        .iter()
        .find(|i| i.external_id.as_deref() == Some("vid1"))
        .expect("the DONE line after the bad one must be read");
    assert_eq!(
        song.track.as_ref().unwrap().source_url.as_deref(),
        Some("https://music.youtube.com/watch?v=vid1")
    );
}

#[tokio::test]
async fn album_with_one_failed_song_completes_and_says_so() {
    let sb = TestSandbox::new("one-failed");
    let finished = run_to_end(
        &sb,
        ALBUM_URL,
        "original",
        "progress vidA First '100.0%' 3\n\
         finish vidA First opus\n\
         printf 'WARNING: caf\\351\\n' >&2\n\
         echo 'ERROR: [youtube] gone: Video unavailable' >&2\n\
         progress vidC Third '100.0%' 3\n\
         finish vidC Third opus\n\
         exit 1",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!((finished.completed_items, finished.total_items), (2, 3));
    assert_eq!(
        finished.error.as_deref(),
        Some("1 of 3 songs could not be downloaded.")
    );
    let failed = finished
        .items
        .iter()
        .find(|i| i.state == DownloadJobState::Failed)
        .expect("the failed song is listed");
    assert_eq!(failed.external_id.as_deref(), Some("gone"));
    assert_eq!(failed.error.as_deref(), Some("Video unavailable"));
}

#[tokio::test]
async fn a_song_that_fails_without_naming_itself_is_still_counted() {
    let sb = TestSandbox::new("unnamed-failure");
    let finished = run_to_end(
        &sb,
        ALBUM_URL,
        "original",
        // The run that YouTube's refusal causes leaves out the first song.
        "case \"$all\" in *\"id!='vidA'\"*) ;; *)\n\
           progress vidA First '100.0%' 2\n\
           finish vidA First opus;;\n\
         esac\n\
         echo 'ERROR: [download] Got error: HTTP Error 403: Forbidden' >&2\n\
         exit 1",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!(
        finished.error.as_deref(),
        Some("1 of 2 songs could not be downloaded.")
    );
}

#[tokio::test]
async fn a_file_that_was_not_converted_is_not_called_finished() {
    let sb = TestSandbox::new("unconverted");
    let finished = run_to_end(
        &sb,
        TRACK_URL,
        "flac",
        "progress vid1 Broken '100.0%' NA\n\
         finish vid1 Broken webm\n\
         echo 'ERROR: WARNING: unable to obtain file audio codec with ffprobe' >&2\n\
         echo 'ERROR: Error opening input files: Invalid data found' >&2\n\
         echo 'ERROR: Supported filetypes for thumbnail embedding are: mp3' >&2\n\
         exit 1",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Failed);
    assert_eq!(finished.completed_items, 0);
    assert_eq!(finished.items[0].state, DownloadJobState::Failed);
    assert_eq!(
        finished.items[0].error.as_deref(),
        Some("Error opening input files: Invalid data found")
    );
    let error = finished.error.unwrap();
    assert!(error.contains("Error opening input files"), "{error}");
    // yt-dlp only mentions ffprobe here; nothing is missing from the computer.
    assert!(!error.contains("ffmpeg is missing"), "{error}");
}

#[tokio::test]
async fn every_target_format_accepts_its_own_files() {
    for format in ["original", "flac", "mp3", "opus", "m4a", "wav", "ogg"] {
        let sb = TestSandbox::new(&format!("format-{format}"));
        let finished = run_to_end(
            &sb,
            TRACK_URL,
            format,
            "case \"$fmt\" in best) ext=opus;; vorbis) ext=ogg;; *) ext=$fmt;; esac\n\
             finish vid1 Song $ext",
        )
        .await;

        assert_eq!(finished.state, DownloadJobState::Completed, "{format}");
        assert_eq!(finished.completed_items, 1, "{format}");
    }
}

#[tokio::test]
async fn a_run_that_downloads_nothing_has_failed_whatever_it_exits_with() {
    for code in [0, 101] {
        let sb = TestSandbox::new(&format!("nothing-{code}"));
        let finished = run_to_end(&sb, ALBUM_URL, "original", &format!("exit {code}")).await;

        assert_eq!(finished.state, DownloadJobState::Failed, "exit {code}");
        assert!(finished.error.is_some(), "exit {code}");
    }
}

#[tokio::test]
async fn original_keeps_a_file_the_library_cannot_import_and_says_so() {
    let sb = TestSandbox::new("mka");
    let finished = run_to_end(&sb, TRACK_URL, "original", "finish vid1 Song mka").await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    assert!(sb.dest_dir.join("Downloads/Song.mka").exists());
    assert!(finished.items[0].track.is_none());
    assert!(finished.error.unwrap().contains(".mka"));
}

#[tokio::test]
async fn youtube_downloads_are_not_told_to_skip_the_conversion_instead_of_ffmpeg() {
    let sb = TestSandbox::new("ffmpeg-advice");
    let finished = run_to_end(
        &sb,
        TRACK_URL,
        "mp3",
        "echo 'ERROR: ffprobe and ffmpeg not found' >&2\nexit 1",
    )
    .await;

    let error = finished.error.unwrap();
    assert!(error.contains("ffmpeg is missing"), "{error}");
    assert!(!error.contains("Original"), "{error}");
}

/// Downloads a list with "max items" set, as the URL form can.
async fn run_limited(sb: &TestSandbox, max_items: u32, body: &str) -> YtDlpJobDto {
    let manager = manager_running(sb, sb.fake_ytdlp(body)).await;
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: ALBUM_URL.to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            download_playlist: Some(true),
            max_items: Some(max_items),
            ..Default::default()
        })
        .await
        .unwrap();
    wait_until_terminal(&manager, &job.id).await
}

#[tokio::test]
async fn a_list_that_holds_a_song_twice_is_complete_once_every_song_arrived() {
    let sb = TestSandbox::new("twice");
    let finished = run_to_end(
        &sb,
        ALBUM_URL,
        "original",
        "progress vidA First '100.0%' 3\n\
         finish vidA First opus 3\n\
         progress vidB Second '100.0%' 3\n\
         finish vidB Second opus 3\n\
         finish vidA First opus 3",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!((finished.completed_items, finished.total_items), (2, 2));
    assert_eq!(finished.error, None);
}

#[tokio::test]
async fn a_song_that_could_not_be_extracted_is_not_missing_once_the_limit_is_reached() {
    let sb = TestSandbox::new("limit-reached");
    let finished = run_limited(
        &sb,
        2,
        "progress vidA First '100.0%' 5\n\
         finish vidA First opus 5\n\
         echo 'ERROR: [youtube] gone: Video unavailable' >&2\n\
         progress vidC Third '100.0%' 5\n\
         finish vidC Third opus 5\n\
         exit 101",
    )
    .await;

    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!((finished.completed_items, finished.total_items), (2, 2));
    assert_eq!(finished.error, None);
    assert!(
        finished.items.iter().any(
            |i| i.external_id.as_deref() == Some("gone") && i.state == DownloadJobState::Failed
        )
    );
}

#[tokio::test]
async fn a_limit_that_was_not_reached_counts_only_what_is_short_of_it() {
    let sb = TestSandbox::new("limit-short");
    let finished = run_limited(
        &sb,
        3,
        "progress vidA First '100.0%' 4\n\
         finish vidA First opus 4\n\
         echo 'ERROR: [youtube] gone: Video unavailable' >&2\n\
         echo 'ERROR: [youtube] lost: Private video' >&2\n\
         progress vidD Fourth '100.0%' 4\n\
         finish vidD Fourth opus 4\n\
         exit 1",
    )
    .await;

    assert_eq!(
        finished.error.as_deref(),
        Some("1 of 3 songs could not be downloaded.")
    );
}

#[tokio::test]
async fn songs_already_on_disk_count_against_the_whole_list() {
    let sb = TestSandbox::new("on-disk");
    let go = sb.root.join("go");
    let script = sb.fake_ytdlp(&format!(
        "finish vidA One opus 4\n\
         finish vidB Two opus 4\n\
         finish vidC Three opus 4\n\
         wait_for '{}'\n\
         exit 1",
        go.display()
    ));
    let manager = manager_running(&sb, script).await;
    let job = enqueue_as(&sb, &manager, ALBUM_URL, "original").await;

    let waiting = wait_for_job(&manager, &job.id, "three songs", |j| j.completed_items == 3).await;
    assert_eq!((waiting.total_items, waiting.percent), (4, 75.0));

    std::fs::write(&go, "").unwrap();
    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(
        finished.error.as_deref(),
        Some("1 of 4 songs could not be downloaded.")
    );
}

#[tokio::test]
async fn the_percentage_does_not_fall_when_a_list_inside_a_list_starts() {
    let sb = TestSandbox::new("nested");
    // yt-dlp counts only the inner list it is in.
    let script = sb.fake_ytdlp(&format!(
        "progress vidA One '100.0%' 2\n\
         finish vidA One opus 2\n\
         progress vidB Two '100.0%' 2\n\
         finish vidB Two opus 2\n\
         wait_for '{go}1'\n\
         progress vidC Three ' 10.0%' 4\n\
         wait_for '{go}2'\n\
         finish vidC Three opus 4",
        go = sb.root.join("go").display()
    ));
    let manager = manager_running(&sb, script).await;
    let job = enqueue_as(&sb, &manager, ALBUM_URL, "original").await;

    let first = wait_for_job(&manager, &job.id, "the first list", |j| {
        j.completed_items == 2
    })
    .await;
    assert_eq!(first.percent, 100.0);

    std::fs::write(sb.root.join("go1"), "").unwrap();
    let second = wait_for_job(&manager, &job.id, "the second list", |j| j.items.len() == 3).await;
    assert_eq!(second.percent, 100.0);
    std::fs::write(sb.root.join("go2"), "").unwrap();
    wait_until_terminal(&manager, &job.id).await;
}

#[tokio::test]
async fn a_list_address_downloaded_with_the_switch_off_is_still_counted_as_a_list() {
    let sb = TestSandbox::new("switch-off");
    let go = sb.root.join("go");
    // `--no-playlist` cannot limit an address that names only a list.
    let script = sb.fake_ytdlp(&format!(
        "progress vidA First '100.0%' 3\n\
         finish vidA First opus 3\n\
         wait_for '{}'\n\
         progress vidB Second '100.0%' 3\n\
         finish vidB Second opus 3\n\
         echo 'ERROR: [youtube] vidC: Private video' >&2\n\
         exit 1",
        go.display()
    ));
    let manager = manager_running(&sb, script).await;
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: ALBUM_URL.to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            download_playlist: Some(false),
            max_items: Some(1),
            ..Default::default()
        })
        .await
        .unwrap();

    let first = wait_for_job(&manager, &job.id, "the first song", |j| {
        j.completed_items == 1
    })
    .await;
    assert!(first.is_playlist);
    assert_eq!(first.total_items, 3);
    assert!(first.percent < 34.0, "{}", first.percent);

    std::fs::write(&go, "").unwrap();
    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.items.len(), 3);
    assert_eq!(
        finished.error.as_deref(),
        Some("1 of 3 songs could not be downloaded.")
    );
    // yt-dlp never got the limit, so a retry must not start applying it.
    assert_eq!(finished.max_items, None);
}

/// The reason given to the unconverted song of a list whose stderr is `errors`.
async fn reason_of_the_broken_song(tag: &str, errors: &[&str]) -> Option<String> {
    let sb = TestSandbox::new(tag);
    let stderr: String = errors
        .iter()
        .map(|line| format!("echo 'ERROR: {line}' >&2\n"))
        .collect();
    let finished = run_to_end(
        &sb,
        ALBUM_URL,
        "original",
        &format!(
            "progress vidA First '100.0%' 2\n\
             finish vidA First opus 2\n\
             progress bad Broken '100.0%' 2\n\
             finish bad Broken webm 2\n\
             {stderr}exit 1"
        ),
    )
    .await;
    finished
        .items
        .into_iter()
        .find(|i| i.external_id.as_deref() == Some("bad"))
        .and_then(|i| i.error)
}

#[tokio::test]
async fn a_failed_song_of_a_list_is_not_given_another_songs_cover_error() {
    let reason = reason_of_the_broken_song(
        "cover-reasons",
        &[
            "Error opening input files: Invalid data found",
            "Unable to embed using ffprobe & ffmpeg; Conversion failed!",
            "Conversion failed!",
        ],
    )
    .await;

    assert_eq!(
        reason.as_deref(),
        Some("Error opening input files: Invalid data found")
    );
}

#[tokio::test]
async fn a_failed_song_of_a_list_gets_no_guessed_reason() {
    let reason = reason_of_the_broken_song(
        "two-reasons",
        &[
            "Error opening input files: Invalid data found",
            "unable to download video data: HTTP Error 403",
        ],
    )
    .await;

    assert_eq!(
        reason.as_deref(),
        Some("yt-dlp could not finish this song.")
    );
}

/// Every `(video id, track)` the library has recorded.
async fn origins(db: &Database) -> Vec<(String, i64)> {
    sqlx::query_as(
        "SELECT external_id, track_id FROM track_origins WHERE provider_id = 'youtube' AND scope = ''
         ORDER BY external_id;",
    )
    .fetch_all(db.pool())
    .await
    .unwrap()
}

/// Downloads `url` with `body` as yt-dlp into the library of `db`.
async fn download_into(sb: &TestSandbox, db: &Arc<Database>, url: &str, body: &str) -> YtDlpJobDto {
    let script = sb.fake_ytdlp(body);
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    let manager = YtDlpDownloadManager::with_command_factory(db.clone(), scanner, move || {
        tokio::process::Command::new(&script)
    });
    let job = enqueue_as(sb, &manager, url, "original").await;
    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    finished
}

#[tokio::test]
async fn a_single_download_is_recorded_under_the_id_asked_for_and_the_id_reported() {
    let sb = TestSandbox::new("origin-single");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let url = "https://music.youtube.com/watch?v=asked";

    let first = download_into(&sb, &db, url, "finish got Song opus").await;
    let track = first.items[0].track.as_ref().unwrap().id;
    let expected = [("asked".to_string(), track), ("got".to_string(), track)];
    assert_eq!(origins(&db).await, expected);

    // A song from before origins were recorded gets them when it is downloaded again, which
    // keeps the file that is there.
    sqlx::query("DELETE FROM track_origins;")
        .execute(db.pool())
        .await
        .unwrap();
    let again = download_into(&sb, &db, url, "finish got Song opus").await;
    assert_eq!(again.items[0].file_path, first.items[0].file_path);
    assert_eq!(origins(&db).await, expected);
}

#[tokio::test]
async fn a_new_file_under_a_deleted_songs_name_keeps_none_of_its_origins() {
    let sb = TestSandbox::new("origin-reused-path");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let first = download_into(
        &sb,
        &db,
        "https://music.youtube.com/watch?v=first",
        "finish first Song opus",
    )
    .await;
    let path = first.items[0].file_path.clone().unwrap();
    let track = first.items[0].track.as_ref().unwrap().id;

    // No scan sees the file go, so its row is there for the next file of this name.
    std::fs::remove_file(&path).unwrap();
    let second = download_into(
        &sb,
        &db,
        "https://music.youtube.com/watch?v=second",
        "finish second Song opus",
    )
    .await;
    assert_eq!(second.items[0].file_path.as_deref(), Some(path.as_str()));
    assert_eq!(second.items[0].track.as_ref().unwrap().id, track);
    assert_eq!(origins(&db).await, [("second".to_string(), track)]);

    // Nor does a file from another site, which records no video of its own.
    std::fs::remove_file(&path).unwrap();
    let elsewhere = download_into(
        &sb,
        &db,
        "https://soundcloud.com/artist/song",
        "mkdir -p \"_/_/_/s1/$layout\" && cp \"$fix\" \"_/_/_/s1/${layout}Song.opus\"\n\
         printf 'AURALUNE_DONE\\ts1\\thttps://soundcloud.com/artist/song\\t\"%s/_/_/_/s1/%sSong.opus\"\\t{\"title\": \"Song\"}\\tNA\\n' \"$out_dir\" \"$layout\"",
    )
    .await;
    assert_eq!(elsewhere.items[0].track.as_ref().unwrap().id, track);
    assert_eq!(origins(&db).await, []);
}

#[tokio::test]
async fn a_song_yt_dlp_did_not_report_is_recorded_too() {
    let sb = TestSandbox::new("origin-unreported");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let finished = download_into(
        &sb,
        &db,
        "https://music.youtube.com/watch?v=asked",
        "mkdir -p _/_/_/got && cp \"$fix\" _/_/_/got/Song.opus",
    )
    .await;

    let track = finished.items[0].track.as_ref().unwrap().id;
    assert_eq!(
        origins(&db).await,
        [("asked".to_string(), track), ("got".to_string(), track)]
    );
}

#[tokio::test]
async fn each_song_of_a_list_is_recorded_under_its_own_id() {
    let sb = TestSandbox::new("origin-list");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let finished = download_into(
        &sb,
        &db,
        ALBUM_URL,
        "finish vidA First opus 2\n\
         finish vidB Second opus 2",
    )
    .await;

    let tracks: Vec<i64> = finished
        .items
        .iter()
        .map(|i| i.track.as_ref().unwrap().id)
        .collect();
    assert_eq!(
        origins(&db).await,
        [
            ("vidA".to_string(), tracks[0]),
            ("vidB".to_string(), tracks[1])
        ]
    );
}

#[tokio::test]
async fn a_download_from_another_site_records_no_video() {
    let sb = TestSandbox::new("origin-elsewhere");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let finished = download_into(
        &sb,
        &db,
        "https://soundcloud.com/artist/song",
        "mkdir -p _/_/_/s1 && cp \"$fix\" _/_/_/s1/Song.opus\n\
         printf 'AURALUNE_DONE\\ts1\\thttps://soundcloud.com/artist/song\\t\"%s/_/_/_/s1/Song.opus\"\\t{\"title\": \"Song\"}\\tNA\\n' \"$out_dir\"",
    )
    .await;

    assert!(finished.items[0].track.is_some());
    assert_eq!(origins(&db).await, []);
}

#[tokio::test]
async fn a_finished_download_replaces_the_stream_that_waits_in_the_queue() {
    let sb = TestSandbox::new("queue-swap");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    let engine = Arc::new(audio_engine::AudioEngine::new().unwrap());
    let stream = |id: &str, video: &str| domain::queue::QueueItem {
        id: id.to_string(),
        track_id: None,
        uri: format!("auralune-provider://youtube/track/{video}"),
        title: "Stream".to_string(),
        artist: "Channel".to_string(),
        album: None,
        duration_ms: 1000,
    };
    engine.restore_queue(vec![stream("a", "playing"), stream("b", "got")], Some(0));
    let saves = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let saved = saves.clone();
    let script = sb.fake_ytdlp("finish got Song opus");
    let scanner = Arc::new(LibraryScanner::new(sb.cache_dir.clone()));
    let manager = YtDlpDownloadManager::with_command_factory(db, scanner, move || {
        tokio::process::Command::new(&script)
    })
    .with_queue(engine.clone(), move || {
        saved.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    });

    let url = "https://music.youtube.com/watch?v=got";
    let job = enqueue_as(&sb, &manager, url, "original").await;
    let finished = wait_until_terminal(&manager, &job.id).await;

    let track = finished.items[0].track.as_ref().unwrap().id;
    let ids: Vec<_> = engine.queue().items.iter().map(|i| i.track_id).collect();
    assert_eq!(ids, [None, Some(track)]);
    assert_eq!(saves.load(std::sync::atomic::Ordering::Relaxed), 1);
}

#[tokio::test]
async fn album_songs_get_their_tags_and_stay_one_album() {
    let sb = TestSandbox::new("album-tags");
    let db = Arc::new(Database::new_in_memory().await.unwrap());
    // As yt-dlp reports them. The numbers in the list are the place on the album.
    let song = |id: &str, index: u32, artists: &str| {
        format!(
            r#"mkdir -p "$out_dir/_/_/_/{id}/Album"
cp "$fix" "$out_dir/_/_/_/{id}/Album/{id}.opus"
printf 'AURALUNE_DONE\t{id}\thttps://www.youtube.com/watch?v={id}\t"%s"\t%s\t3\n' "$out_dir/_/_/_/{id}/Album/{id}.opus" '{{"title":"{id}","track":"Song {id}","artists":[{artists}],"album":"Record","release_date":"20130520","playlist_index":{index},"playlist_count":13,"playlist_id":"OLAK5uy_x"}}'
"#
        )
    };
    let body = [
        song("one", 2, r#""Band""#),
        song("two", 7, r#""Band","Guest""#),
        song("three", 8, r#""Band","Guest","Other""#),
    ]
    .concat();

    let job = download_into(
        &sb,
        &db,
        "https://music.youtube.com/playlist?list=OLAK5uy_x",
        &body,
    )
    .await;

    assert_eq!(job.state, DownloadJobState::Completed);
    let mut songs: Vec<_> = job
        .items
        .iter()
        .map(|item| item.track.as_ref().unwrap())
        .map(|t| (t.title.as_str(), t.artist.as_str(), t.track_no, t.year))
        .collect();
    songs.sort_by_key(|song| song.2);
    assert_eq!(
        songs,
        [
            ("Song one", "Band", Some(2), Some(2013)),
            ("Song two", "Band; Guest", Some(7), Some(2013)),
            ("Song three", "Band; Guest; Other", Some(8), Some(2013)),
        ]
    );
    let albums = db.list_albums().await.unwrap();
    let albums: Vec<_> = albums
        .iter()
        .map(|a| (a.title.as_str(), a.album_artist.as_str()))
        .collect();
    assert_eq!(albums, [("Record", "Band")]);

    // A repeat finds the tagged songs and adds no copies.
    let again = download_into(
        &sb,
        &db,
        "https://music.youtube.com/playlist?list=OLAK5uy_x",
        &body,
    )
    .await;
    assert_eq!(again.completed_items, 3);
    assert_eq!(
        std::fs::read_dir(sb.dest_dir.join("Album"))
            .unwrap()
            .count(),
        3
    );
}

const REFUSAL: &str = "ERROR: unable to download video data: HTTP Error 403: Forbidden";

/// A list of two songs, one finished before YouTube refuses the other to the default clients.
/// The next run gets it. Logs its arguments.
fn refusing_script(sb: &TestSandbox, log_file: &std::path::Path) -> PathBuf {
    sb.fake_ytdlp(&format!(
        "echo \"$all\" >> '{log}'\n\
         if [ $(wc -l < '{log}') -gt 1 ]; then finish vidB Second opus 2; exit 0; fi\n\
         finish vidA First opus 2\n\
         echo '{REFUSAL}' >&2\n\
         exit 1",
        log = log_file.display(),
    ))
}

#[tokio::test]
async fn songs_of_a_list_that_youtube_refuses_get_a_run_with_the_other_client() {
    let sb = TestSandbox::new("refused-list");
    let log_file = sb.root.join("runs.log");
    let manager = manager_running(&sb, refusing_script(&sb, &log_file)).await;
    let job = manager
        .enqueue(YtDlpEnqueueRequest {
            url: ALBUM_URL.to_string(),
            target_dir: Some(sb.dest_dir.to_string_lossy().into_owned()),
            download_playlist: Some(true),
            max_items: Some(5),
            ..Default::default()
        })
        .await
        .unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!((finished.completed_items, finished.total_items), (2, 2));
    assert_eq!(finished.error, None);

    let runs = logged_runs(&log_file);
    assert_eq!(runs.len(), 2);
    assert!(!runs[0].contains("player_client="), "{}", runs[0]);
    assert!(runs[0].contains("--max-downloads 5"), "{}", runs[0]);
    assert!(runs[1].contains("player_client=visionos"), "{}", runs[1]);
    assert!(runs[1].contains("--max-downloads 4"), "{}", runs[1]);
    assert!(
        runs[1].contains("--match-filters \"id!='vidA'\""),
        "{}",
        runs[1]
    );
}

#[tokio::test]
async fn a_signed_in_list_keeps_the_account_when_it_runs_again() {
    let sb = TestSandbox::new("refused-signed-in");
    let log_file = sb.root.join("runs.log");
    let cookies = sign_in_to_youtube(&sb.root);
    let manager = manager_running(&sb, refusing_script(&sb, &log_file))
        .await
        .with_youtube_cookies(cookies);
    let job = enqueue_as(&sb, &manager, ALBUM_URL, "original").await;

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.completed_items, 2);
    let runs = logged_runs(&log_file);
    assert_eq!(runs.len(), 2);
    for run in runs {
        assert!(run.contains("--cookies "), "{run}");
        assert!(!run.contains("player_client="), "{run}");
    }
}

#[tokio::test]
async fn a_list_refused_twice_says_so_once() {
    let sb = TestSandbox::new("refused-twice");
    let log_file = sb.root.join("runs.log");
    let body = format!(
        "echo run >> '{}'\n\
         echo '{REFUSAL}' >&2\n\
         echo '{REFUSAL}' >&2\n\
         exit 1",
        log_file.display(),
    );
    let finished = run_to_end(&sb, ALBUM_URL, "original", &body).await;

    assert_eq!(finished.state, DownloadJobState::Failed);
    let error = finished.error.unwrap();
    assert!(
        error.starts_with("YouTube refused the download (HTTP 403)"),
        "{error}"
    );
    assert_eq!(logged_runs(&log_file).len(), 2);
}

/// A list of two songs. The second is private until `published` exists. Logs its arguments.
fn private_song_script(
    sb: &TestSandbox,
    log_file: &std::path::Path,
    published: &std::path::Path,
) -> PathBuf {
    sb.fake_ytdlp(&format!(
        "echo \"$all\" >> '{log}'\n\
         case \"$all\" in *vidA*) ;; *) finish vidA First opus 2;; esac\n\
         if [ -e '{published}' ]; then finish vidB Second opus 2; exit 0; fi\n\
         echo 'ERROR: [youtube] vidB: Private video' >&2\n\
         exit 1",
        log = log_file.display(),
        published = published.display(),
    ))
}

#[tokio::test]
async fn retry_gets_the_missing_songs_in_the_same_job() {
    let sb = TestSandbox::new("retry-list");
    let (log_file, published) = (sb.root.join("runs.log"), sb.root.join("published"));
    let script = private_song_script(&sb, &log_file, &published);
    let manager = manager_running(&sb, script).await;
    let job = enqueue_as(&sb, &manager, ALBUM_URL, "original").await;

    let first = wait_until_terminal(&manager, &job.id).await;
    assert_eq!((first.completed_items, first.total_items), (1, 2));
    // No other client can open a private video.
    assert_eq!(logged_runs(&log_file).len(), 1);

    std::fs::write(&published, "").unwrap();
    let retried = manager.retry(&job.id).await.unwrap();
    assert_eq!(
        (retried.id.as_str(), retried.error),
        (job.id.as_str(), None)
    );
    assert_eq!(retried.completed_items, 1);
    // The second click of a double click.
    manager.retry(&job.id).await.unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!((finished.completed_items, finished.total_items), (2, 2));
    assert_eq!(finished.error, None);
    assert_ne!(finished.items[0].id, finished.items[1].id);
    assert_eq!(manager.list_jobs().len(), 1);
    let runs = logged_runs(&log_file);
    assert_eq!(runs.len(), 2);
    assert!(runs[1].contains("id!='vidA'"), "{}", runs[1]);
}

#[tokio::test]
async fn retry_gets_a_song_again_whose_file_was_deleted() {
    let sb = TestSandbox::new("retry-deleted");
    let (log_file, published) = (sb.root.join("runs.log"), sb.root.join("published"));
    let script = private_song_script(&sb, &log_file, &published);
    let manager = manager_running(&sb, script).await;
    let job = enqueue_as(&sb, &manager, ALBUM_URL, "original").await;
    let first = wait_until_terminal(&manager, &job.id).await;
    let song = first.items[0].file_path.as_ref().unwrap();

    std::fs::remove_file(song).unwrap();
    std::fs::write(&published, "").unwrap();
    manager.retry(&job.id).await.unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!((finished.completed_items, finished.total_items), (2, 2));
    assert!(std::path::Path::new(song).exists());
}

#[tokio::test]
async fn retry_runs_a_failed_song_again() {
    let sb = TestSandbox::new("retry-song");
    let ready = sb.root.join("ready");
    let script = sb.fake_ytdlp(&format!(
        "if [ ! -e '{}' ]; then echo 'ERROR: [youtube] vid1: Private video' >&2; exit 1; fi\n\
         finish vid1 Song opus",
        ready.display(),
    ));
    let manager = manager_running(&sb, script).await;
    let job = enqueue(&sb, &manager, TRACK_URL).await;
    let failed = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(failed.state, DownloadJobState::Failed);

    std::fs::write(&ready, "").unwrap();
    manager.retry(&job.id).await.unwrap();

    let finished = wait_until_terminal(&manager, &job.id).await;
    assert_eq!(finished.state, DownloadJobState::Completed);
    assert_eq!((finished.completed_items, finished.items.len()), (1, 1));
    assert!(manager.retry("no-such-job").await.is_err());
}
