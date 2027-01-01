//! The download path of an update against a local HTTP server.

use super::*;
use crate::commands::error::ErrorCode;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::sync::Mutex;
use std::sync::atomic::AtomicUsize;

#[cfg(target_os = "windows")]
const KIND: InstallKind = InstallKind::WindowsNsis;
#[cfg(not(target_os = "windows"))]
const KIND: InstallKind = InstallKind::AppImageManaged;

#[cfg(target_os = "windows")]
const NEW_APP: &[u8] = b"MZ new version";
#[cfg(not(target_os = "windows"))]
const NEW_APP: &[u8] = b"\x7fELF new version";

const OLD_APP: &[u8] = b"old version";

/// A folder with the old version in it, removed at the end of the test.
struct AppDir(PathBuf);

impl AppDir {
    fn new(label: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-install-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let app = Self(dir);
        std::fs::write(app.target(), OLD_APP).unwrap();
        app
    }

    fn target(&self) -> PathBuf {
        self.0.join("auralune.AppImage")
    }

    fn installed(&self) -> Vec<u8> {
        std::fs::read(self.target()).unwrap()
    }

    /// Every file in the folder, so a forgotten work file or temp file shows up.
    fn files(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.0)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn assert_only_the_old_app_is_left(&self) {
        assert_eq!(self.installed(), OLD_APP);
        assert_eq!(self.files(), ["auralune.AppImage"]);
    }
}

impl Drop for AppDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// HTTP server that gives every request the same answer and counts the connections.
fn serve(status: &'static str, body: &'static [u8]) -> (String, Arc<AtomicUsize>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/app", listener.local_addr().unwrap());
    let hits = Arc::new(AtomicUsize::new(0));
    let counter = hits.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            counter.fetch_add(1, Ordering::SeqCst);
            let _ = stream.read(&mut [0u8; 4096]);
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(body);
        }
    });
    (url, hits)
}

fn sha256(body: &[u8]) -> String {
    hex::encode(Sha256::digest(body))
}

#[tokio::test]
async fn a_url_outside_github_is_refused_before_anything_is_touched() {
    let app = AppDir::new("address");
    let staging = staging_path(&app.target());
    std::fs::write(&staging, "earlier download").unwrap();
    let (url, hits) = serve("200 OK", NEW_APP);
    let asset = UpdateAsset {
        name: "auralune.AppImage".to_string(),
        url,
        size: NEW_APP.len() as u64,
        sha256: None,
        checksums_url: None,
    };

    let refused = install_asset(KIND, &asset, &sha256(NEW_APP), &app.target(), None)
        .await
        .unwrap_err();

    assert_eq!(refused.code, ErrorCode::Validation);
    assert_eq!(hits.load(Ordering::SeqCst), 0);
    assert_eq!(app.installed(), OLD_APP);
    assert_eq!(std::fs::read(&staging).unwrap(), b"earlier download");
}

#[tokio::test]
async fn a_verified_download_replaces_the_app() {
    let app = AppDir::new("verified");
    let (url, hits) = serve("200 OK", NEW_APP);
    let reports = Arc::new(Mutex::new(Vec::new()));
    let seen = reports.clone();
    let progress: ProgressCallback =
        Box::new(move |downloaded, total| seen.lock().unwrap().push((downloaded, total)));

    fetch_and_replace(KIND, &url, &sha256(NEW_APP), &app.target(), Some(progress))
        .await
        .unwrap();

    assert_eq!(hits.load(Ordering::SeqCst), 1);
    assert_eq!(app.installed(), NEW_APP);
    assert_eq!(app.files(), ["auralune.AppImage"]);
    let size = NEW_APP.len() as u64;
    assert_eq!(reports.lock().unwrap().last(), Some(&(size, Some(size))));
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(app.target()).unwrap().permissions();
        assert_eq!(mode.mode() & 0o777, 0o755);
    }
}

#[tokio::test]
async fn a_wrong_checksum_keeps_the_old_app() {
    let app = AppDir::new("checksum");
    let (url, _) = serve("200 OK", NEW_APP);

    let failed = fetch_and_replace(KIND, &url, &sha256(b"another"), &app.target(), None).await;

    assert!(failed.is_err());
    app.assert_only_the_old_app_is_left();
}

#[tokio::test]
async fn a_download_that_is_not_an_app_keeps_the_old_one_and_removes_the_work_file() {
    let app = AppDir::new("not-an-app");
    let page = b"<html>Sign in to this network</html>";
    let (url, _) = serve("200 OK", page);

    let refused = fetch_and_replace(KIND, &url, &sha256(page), &app.target(), None)
        .await
        .unwrap_err();

    assert_eq!(refused.code, ErrorCode::Validation);
    app.assert_only_the_old_app_is_left();
}

#[tokio::test]
async fn an_http_error_keeps_the_old_app() {
    let app = AppDir::new("http-error");
    let (url, _) = serve("404 Not Found", NEW_APP);

    let failed = fetch_and_replace(KIND, &url, &sha256(NEW_APP), &app.target(), None).await;

    assert!(failed.is_err());
    app.assert_only_the_old_app_is_left();
}

#[tokio::test]
async fn a_stale_work_file_is_replaced() {
    let app = AppDir::new("stale");
    let stale = staging_path(&app.target());
    let sha = sha256(NEW_APP);

    // Also a download that fails leaves nothing of the earlier one behind.
    std::fs::write(&stale, "half of an earlier download").unwrap();
    let (broken, _) = serve("503 Service Unavailable", b"");
    let failed = fetch_and_replace(KIND, &broken, &sha, &app.target(), None).await;
    assert!(failed.is_err());
    app.assert_only_the_old_app_is_left();

    std::fs::write(&stale, "half of an earlier download").unwrap();
    let (url, _) = serve("200 OK", NEW_APP);
    fetch_and_replace(KIND, &url, &sha, &app.target(), None)
        .await
        .unwrap();
    assert_eq!(app.installed(), NEW_APP);
    assert_eq!(app.files(), ["auralune.AppImage"]);
}
