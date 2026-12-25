use downloads::{
    DownloadJob, DownloadJobState, DownloadManager, DownloadProvider, HttpDownloadProvider,
    validate_safe_destination_path,
};
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

#[test]
fn test_path_traversal_detection() {
    #[cfg(windows)]
    let (unsafe_path, system_path, safe_path) = (
        Path::new(r"C:\Users\mimi\Music\..\..\Windows\System32\evil.flac"),
        Path::new(r"C:\Windows\System32\music.flac"),
        Path::new(r"C:\Users\mimi\Music\Downloads\anime_track.flac"),
    );
    #[cfg(not(windows))]
    let (unsafe_path, system_path, safe_path) = (
        Path::new("/home/mimi/Music/../../etc/passwd"),
        Path::new("/etc/auralune/music.flac"),
        Path::new("/home/mimi/Music/Downloads/anime_track.flac"),
    );
    assert!(validate_safe_destination_path(unsafe_path).is_err());
    assert!(validate_safe_destination_path(system_path).is_err());
    assert!(validate_safe_destination_path(safe_path).is_ok());
}

/// Minimal HTTP server on 127.0.0.1 that answers with one fixed response.
fn serve_once(status: &'static str, body: &'static [u8]) -> String {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 2048];
            let _ = stream.read(&mut buf);
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body);
        }
    });
    format!("http://{addr}/model.bin")
}

fn temp_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune_dl_{}_{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// Temp files `.auralune_tmp_*` left in the directory.
fn leftovers(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with(".auralune_tmp_"))
        .collect()
}

const BODY: &[u8] = b"auralune model bytes";
// sha256("auralune model bytes")
fn body_sha() -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(BODY))
}

#[tokio::test]
async fn test_download_with_matching_checksum_is_saved_atomically() {
    let dir = temp_dir("ok");
    let dest = dir.join("model.bin");
    let url = serve_once("200 OK", BODY);
    let res = HttpDownloadProvider::new()
        .download(
            &url,
            &dest,
            Some(&body_sha()),
            Arc::new(AtomicBool::new(false)),
            None,
        )
        .await;
    assert_eq!(res.unwrap().sha256, body_sha());
    assert_eq!(fs::read(&dest).unwrap(), BODY);
    assert!(leftovers(&dir).is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn test_checksum_mismatch_removes_temp_file_and_keeps_no_destination() {
    let dir = temp_dir("sha");
    let dest = dir.join("model.bin");
    let url = serve_once("200 OK", BODY);
    let res = HttpDownloadProvider::new()
        .download(
            &url,
            &dest,
            Some(&"0".repeat(64)),
            Arc::new(AtomicBool::new(false)),
            None,
        )
        .await;
    assert!(
        matches!(res, Err(downloads::DownloadError::ChecksumMismatch { .. })),
        "{res:?}"
    );
    assert!(!dest.exists());
    assert!(leftovers(&dir).is_empty(), "the temp file must be removed");
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn test_http_error_and_cancellation_leave_no_files() {
    let dir = temp_dir("err");
    let dest = dir.join("model.bin");

    let url = serve_once("404 Not Found", b"missing");
    let res = HttpDownloadProvider::new()
        .download(&url, &dest, None, Arc::new(AtomicBool::new(false)), None)
        .await;
    assert!(res.is_err());

    let url = serve_once("200 OK", BODY);
    let res = HttpDownloadProvider::new()
        .download(&url, &dest, None, Arc::new(AtomicBool::new(true)), None)
        .await;
    assert!(
        matches!(res, Err(downloads::DownloadError::Cancelled)),
        "{res:?}"
    );

    assert!(!dest.exists());
    assert!(leftovers(&dir).is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn test_destination_policy_rejects_hidden_home_entries() {
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home = std::path::PathBuf::from(home);
        assert!(validate_safe_destination_path(&home.join(".bashrc")).is_err());
        assert!(validate_safe_destination_path(&home.join(".ssh").join("id_rsa")).is_err());
        #[cfg(windows)]
        assert!(
            validate_safe_destination_path(&home.join("AppData").join("Roaming").join("x.txt"))
                .is_err()
        );
        #[cfg(not(windows))]
        assert!(
            validate_safe_destination_path(
                &home.join(".config").join("autostart").join("x.desktop")
            )
            .is_err()
        );
        assert!(validate_safe_destination_path(&home.join("Music").join("x.flac")).is_ok());
    }
}

#[cfg(not(windows))]
#[test]
fn test_destination_policy_allows_ai_model_dirs_under_xdg_data() {
    // Regression: AI models go to `~/.local/share/auralune/models`, which used to be
    // rejected as a "hidden directory" in $HOME.
    if let Some(home) = std::env::var_os("HOME") {
        let home = std::path::PathBuf::from(home);
        if std::env::var_os("XDG_DATA_HOME").is_none() {
            assert!(
                validate_safe_destination_path(
                    &home.join(".local/share/auralune/models/htdemucs_v4.onnx")
                )
                .is_ok()
            );
        }
        // The updater saves the AppImage into the `install.sh` install directory.
        assert!(
            validate_safe_destination_path(
                &home.join(".local/share/auralune/auralune.AppImage.update")
            )
            .is_ok()
        );
        if std::env::var_os("XDG_CACHE_HOME").is_none() {
            assert!(
                validate_safe_destination_path(&home.join(".cache/auralune/stems/x.wav")).is_ok()
            );
        }
        assert!(
            validate_safe_destination_path(&home.join(".local/share/applications/x.desktop"))
                .is_err()
        );
    }
}

#[tokio::test]
async fn progress_reports_are_spaced_out_and_end_with_the_full_size() {
    use std::io::{Read, Write};
    const CHUNKS: u64 = 60;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/model.bin", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0u8; 2048]);
        let head = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n",
            CHUNKS * 100
        );
        stream.write_all(head.as_bytes()).unwrap();
        for _ in 0..CHUNKS {
            stream.write_all(&[7; 100]).unwrap();
            stream.flush().unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    });

    let dir = temp_dir("progress");
    let reports = Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = reports.clone();
    let started = std::time::Instant::now();
    HttpDownloadProvider::new()
        .download(
            &url,
            &dir.join("model.bin"),
            None,
            Arc::new(AtomicBool::new(false)),
            Some(Box::new(move |done, _| seen.lock().unwrap().push(done))),
        )
        .await
        .unwrap();

    let reports = reports.lock().unwrap();
    assert_eq!(reports.last(), Some(&(CHUNKS * 100)));
    // The first, one for every 100 ms, and the last.
    let most = started.elapsed().as_millis() as usize / 100 + 2;
    assert!(
        reports.len() <= most,
        "{} reports, not {most}",
        reports.len()
    );
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn finished_jobs_are_listed_in_order_up_to_a_limit() {
    let manager = DownloadManager::new();
    let mut ids = Vec::new();
    // Refused before any request is made, so the jobs end at once.
    for _ in 0..230 {
        let job = manager.add_download_job(
            "http://127.0.0.1:9/x".to_string(),
            "relative/../x".to_string(),
            None,
        );
        ids.push(job.await.unwrap());
    }
    for _ in 0..200 {
        let jobs = manager.list_jobs();
        if jobs.iter().all(|j| j.state == DownloadJobState::Failed) {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    let listed: Vec<String> = manager.list_jobs().into_iter().map(|j| j.id).collect();
    assert_eq!(listed.len(), 200);
    let kept: Vec<String> = ids.into_iter().filter(|id| listed.contains(id)).collect();
    assert_eq!(listed, kept);
}

#[tokio::test]
async fn a_failed_job_does_not_keep_the_secrets_of_its_url() {
    let dir = temp_dir("redacted_error");
    let manager = DownloadManager::new();
    // Nothing listens on the discard port, so the request fails with an error that quotes the URL.
    let id = manager
        .add_download_job(
            "http://127.0.0.1:9/x?api_key=hunter2".to_string(),
            dir.join("x.bin").to_string_lossy().into_owned(),
            None,
        )
        .await
        .unwrap();
    let mut error = None;
    for _ in 0..200 {
        let job = manager
            .list_jobs()
            .into_iter()
            .find(|j| j.id == id)
            .unwrap();
        if job.state == DownloadJobState::Failed {
            error = job.error;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    let error = error.expect("the job fails");
    assert!(!error.contains("hunter2"), "{error}");
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn the_download_hub_refuses_a_name_that_resolves_locally() {
    // A proxy on this computer may be named `localhost`, which allows the name.
    let proxy_is_local = [
        "HTTP_PROXY",
        "http_proxy",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
    ]
    .iter()
    .filter_map(|v| metadata::net_guard::proxy_host(&std::env::var(v).ok()?))
    .any(|host| host == "localhost");
    if proxy_is_local {
        return;
    }
    let dir = temp_dir("local_name");
    let dest = dir.join("x.bin");
    let manager = DownloadManager::new();
    let url = serve_once("200 OK", BODY).replace("127.0.0.1", "localhost");
    let id = add_job(&manager, &url, &dest, None).await;
    let job = wait_for_end(&manager, &id).await;
    assert_eq!(job.state, DownloadJobState::Failed);
    assert!(!dest.exists());
    let _ = fs::remove_dir_all(dir);
}

async fn add_job(
    manager: &DownloadManager,
    url: &str,
    dest: &Path,
    expected_sha256: Option<String>,
) -> String {
    manager
        .add_download_job(
            url.to_string(),
            dest.to_string_lossy().into_owned(),
            expected_sha256,
        )
        .await
        .unwrap()
}

async fn wait_for_end(manager: &DownloadManager, id: &str) -> DownloadJob {
    wait_for_job(manager, id, |j| {
        !matches!(
            j.state,
            DownloadJobState::Pending | DownloadJobState::Downloading
        )
    })
    .await
}

/// The job as soon as `ready` accepts it.
async fn wait_for_job(
    manager: &DownloadManager,
    id: &str,
    ready: impl Fn(&DownloadJob) -> bool,
) -> DownloadJob {
    let started = std::time::Instant::now();
    loop {
        let jobs = manager.list_jobs();
        let job = jobs.into_iter().find(|j| j.id == id).unwrap();
        if ready(&job) {
            return job;
        }
        assert!(started.elapsed().as_secs() < 10, "{job:?}");
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
}

#[cfg(unix)]
#[test]
fn a_folder_link_into_a_system_directory_is_refused() {
    let dir = temp_dir("system_link");
    std::os::unix::fs::symlink("/etc", dir.join("link")).unwrap();
    for target in ["link/x.flac", "link/new/x.flac"] {
        let checked = validate_safe_destination_path(&dir.join(target));
        assert!(checked.is_err(), "{checked:?}");
    }
    let _ = fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_as_the_target_file_is_replaced_not_followed() {
    let dir = temp_dir("file_link");
    let other = dir.join("other.bin");
    fs::write(&other, b"untouched").unwrap();
    let dest = dir.join("model.bin");
    std::os::unix::fs::symlink(&other, &dest).unwrap();
    download_to(&dest).await;
    assert_eq!(fs::read(&other).unwrap(), b"untouched");
    let _ = fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[tokio::test]
async fn a_dangling_link_as_the_target_file_can_be_replaced() {
    let dir = temp_dir("dangling_link");
    let missing = dir.join("missing.bin");
    let dest = dir.join("model.bin");
    std::os::unix::fs::symlink(&missing, &dest).unwrap();
    download_to(&dest).await;
    assert!(!missing.exists());
    let _ = fs::remove_dir_all(dir);
}

/// Downloads [`BODY`] and checks that `dest` is now a file with it, not a link.
#[cfg(unix)]
async fn download_to(dest: &Path) {
    HttpDownloadProvider::new()
        .download(
            &serve_once("200 OK", BODY),
            dest,
            None,
            Arc::new(AtomicBool::new(false)),
            None,
        )
        .await
        .unwrap();
    assert!(fs::symlink_metadata(dest).unwrap().is_file());
    assert_eq!(fs::read(dest).unwrap(), BODY);
}

/// Announces [`BODY`], sends its first half, and the rest once the sender says so. Dropping the
/// sender closes the connection.
fn serve_first_half() -> (String, std::sync::mpsc::Sender<()>) {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/model.bin", listener.local_addr().unwrap());
    let (finish, finished) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0u8; 2048]);
        let (first, rest) = BODY.split_at(BODY.len() / 2);
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", BODY.len());
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.write_all(first);
        if finished.recv().is_ok() {
            let _ = stream.write_all(rest);
        }
    });
    (url, finish)
}

#[tokio::test]
async fn a_finished_download_is_listed_as_completed() {
    let dir = temp_dir("completed");
    let dest = dir.join("model.bin");
    let manager = DownloadManager::new();
    let url = serve_once("200 OK", BODY);
    let id = add_job(&manager, &url, &dest, Some(body_sha())).await;
    let job = wait_for_end(&manager, &id).await;
    assert_eq!(job.state, DownloadJobState::Completed, "{job:?}");
    assert_eq!(job.actual_sha256, Some(body_sha()));
    assert_eq!(job.downloaded_bytes, BODY.len() as u64);
    assert_eq!(job.total_bytes, Some(BODY.len() as u64));
    assert!(job.completed_at.is_some());
    assert_eq!(job.error, None);
    assert_eq!(fs::read(&dest).unwrap(), BODY);
    assert!(!manager.cancel_download(&id), "it has already ended");
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn cancelling_a_running_download_ends_it_and_leaves_no_files() {
    let dir = temp_dir("cancel_running");
    let dest = dir.join("model.bin");
    let manager = DownloadManager::new();
    let (url, _finish) = serve_first_half();
    let id = add_job(&manager, &url, &dest, None).await;
    wait_for_job(&manager, &id, |j| j.downloaded_bytes > 0).await;
    assert!(manager.cancel_download(&id));
    let job = wait_for_end(&manager, &id).await;
    assert_eq!(job.state, DownloadJobState::Cancelled);
    assert_eq!((job.error, job.completed_at), (None, None));
    assert!(!dest.exists());
    assert!(leftovers(&dir).is_empty());
    assert!(!manager.cancel_download(&id));
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn a_download_can_be_cancelled_before_the_server_answers() {
    let dir = temp_dir("cancel_silent");
    let dest = dir.join("model.bin");
    // Connections are accepted by the system, and nobody ever answers them.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/model.bin", listener.local_addr().unwrap());
    let manager = DownloadManager::new();
    let id = add_job(&manager, &url, &dest, None).await;
    let waiting = tokio::task::spawn_blocking(move || listener.accept().unwrap());
    let _connection = waiting.await.unwrap();
    assert!(manager.cancel_download(&id));
    let job = wait_for_end(&manager, &id).await;
    assert_eq!(job.state, DownloadJobState::Cancelled);
    assert!(!dest.exists());
    assert!(leftovers(&dir).is_empty());
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn cancelling_an_unknown_job_does_nothing() {
    let dir = temp_dir("cancel_unknown");
    let manager = DownloadManager::new();
    let (url, _finish) = serve_first_half();
    let id = add_job(&manager, &url, &dir.join("model.bin"), None).await;
    wait_for_job(&manager, &id, |j| j.downloaded_bytes > 0).await;
    assert!(!manager.cancel_download("dl_unknown"));
    let jobs = manager.list_jobs();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].state, DownloadJobState::Downloading);
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn a_wrong_checksum_is_listed_as_failed() {
    let dir = temp_dir("sha_job");
    let dest = dir.join("model.bin");
    let manager = DownloadManager::new();
    let url = serve_once("200 OK", BODY);
    let id = add_job(&manager, &url, &dest, Some("0".repeat(64))).await;
    let job = wait_for_end(&manager, &id).await;
    assert_eq!(job.state, DownloadJobState::Failed);
    assert!(job.error.unwrap().contains("checksum"));
    assert_eq!(job.completed_at, None);
    assert!(!dest.exists());
    let _ = fs::remove_dir_all(dir);
}

#[tokio::test]
async fn cancelling_one_download_leaves_the_others_running() {
    let dir = temp_dir("cancel_one");
    let manager = DownloadManager::new();
    let (url, _finish) = serve_first_half();
    let cancelled = add_job(&manager, &url, &dir.join("a.bin"), None).await;
    let (url, finish) = serve_first_half();
    let kept = add_job(&manager, &url, &dir.join("b.bin"), None).await;
    for id in [&cancelled, &kept] {
        wait_for_job(&manager, id, |j| j.downloaded_bytes > 0).await;
    }
    assert!(manager.cancel_download(&cancelled));
    let job = wait_for_end(&manager, &cancelled).await;
    assert_eq!(job.state, DownloadJobState::Cancelled);

    finish.send(()).unwrap();
    let job = wait_for_end(&manager, &kept).await;
    assert_eq!(job.state, DownloadJobState::Completed, "{job:?}");
    assert_eq!(fs::read(dir.join("b.bin")).unwrap(), BODY);
    let _ = fs::remove_dir_all(dir);
}
