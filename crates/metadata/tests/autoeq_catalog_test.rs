//! `AutoEqCatalogClient` against a local server: download, validation, size caps, caching, offline.

use domain::autoeq::{AutoEqForm, AutoEqQuery};
use metadata::autoeq::{
    AUTOEQ_HOST, AutoEqCatalogClient, MAX_INDEX_BYTES, MAX_PROFILE_BYTES, is_allowed_url,
};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const HD600_PATH: &str =
    "/oratory1990/over-ear/Sennheiser%20HD%20600/Sennheiser%20HD%20600%20FixedBandEQ.txt";
const HD600_FILE: &str = "Preamp: -7.5 dB
Filter 1: ON PK Fc 31 Hz Gain 6.9 dB Q 1.41
Filter 2: ON PK Fc 62 Hz Gain 3.3 dB Q 1.41
Filter 3: ON PK Fc 125 Hz Gain -1.1 dB Q 1.41
Filter 4: ON PK Fc 250 Hz Gain -1.6 dB Q 1.41
Filter 5: ON PK Fc 500 Hz Gain 0.6 dB Q 1.41
Filter 6: ON PK Fc 1000 Hz Gain -0.8 dB Q 1.41
Filter 7: ON PK Fc 2000 Hz Gain 0.1 dB Q 1.41
Filter 8: ON PK Fc 4000 Hz Gain -1.0 dB Q 1.41
Filter 9: ON PK Fc 8000 Hz Gain 3.9 dB Q 1.41
Filter 10: ON PK Fc 16000 Hz Gain -6.5 dB Q 1.41
";
const INDEX: &str = "# Index

- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990
- [Sennheiser HD 600](./crinacle/GRAS%2043AG-7%20over-ear/Sennheiser%20HD%20600) by crinacle on GRAS 43AG-7
- [Moondrop Aria](./crinacle/711%20in-ear/Moondrop%20Aria) by crinacle on 711
- [Dots](./oratory1990/over-ear/..) by hacker
- [Too deep](./a/b/c/d) by nobody
";

/// `path -> (status, body)`, shared with the server threads.
type Routes = Arc<Mutex<HashMap<String, (u16, Vec<u8>)>>>;

/// A local HTTP server: `path -> (status, body)`, with a hit counter per path.
struct TestServer {
    base_url: String,
    hits: Arc<Mutex<HashMap<String, usize>>>,
    routes: Routes,
}

impl TestServer {
    fn start(routes: Vec<(&str, u16, Vec<u8>)>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}/results", listener.local_addr().unwrap());
        let routes: HashMap<String, (u16, Vec<u8>)> = routes
            .into_iter()
            .map(|(path, status, body)| (format!("/results{path}"), (status, body)))
            .collect();
        let routes = Arc::new(Mutex::new(routes));
        let hits = Arc::new(Mutex::new(HashMap::new()));
        let (routes_t, hits_t) = (routes.clone(), hits.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let (routes, hits) = (routes_t.clone(), hits_t.clone());
                std::thread::spawn(move || {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let request = String::from_utf8_lossy(&buf[..n]).to_string();
                    let path = request
                        .lines()
                        .next()
                        .and_then(|l| l.split_whitespace().nth(1))
                        .unwrap_or("")
                        .to_string();
                    *hits.lock().unwrap().entry(path.clone()).or_insert(0) += 1;
                    let (status, body) = routes
                        .lock()
                        .unwrap()
                        .get(&path)
                        .cloned()
                        .unwrap_or((404, b"not found".to_vec()));
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(&body);
                });
            }
        });
        Self {
            base_url,
            hits,
            routes,
        }
    }

    fn hits(&self, path: &str) -> usize {
        *self
            .hits
            .lock()
            .unwrap()
            .get(&format!("/results{path}"))
            .unwrap_or(&0)
    }

    fn total_hits(&self) -> usize {
        self.hits.lock().unwrap().values().sum()
    }

    fn set(&self, path: &str, status: u16, body: Vec<u8>) {
        self.routes
            .lock()
            .unwrap()
            .insert(format!("/results{path}"), (status, body));
    }
}

fn standard_server() -> TestServer {
    TestServer::start(vec![
        ("/INDEX.md", 200, INDEX.as_bytes().to_vec()),
        (HD600_PATH, 200, HD600_FILE.as_bytes().to_vec()),
    ])
}

fn client(dir: &std::path::Path, server: &TestServer, ttl: Duration) -> AutoEqCatalogClient {
    AutoEqCatalogClient::with_base_url(dir, &server.base_url, ttl)
}

const DAY: Duration = Duration::from_secs(24 * 60 * 60);

#[tokio::test]
async fn refresh_downloads_validates_and_caches_the_index() {
    let dir = tempfile_dir("refresh");
    let server = standard_server();
    let client = client(&dir, &server, 7 * DAY);

    assert!(!client.status().await.cached);
    let index = client.refresh().await.unwrap();
    // The two hostile lines are dropped.
    assert_eq!(index.entries.len(), 3);
    assert_eq!(index.sources, ["crinacle", "oratory1990"]);

    let status = client.status().await;
    assert!(status.cached);
    assert!(!status.stale);
    assert_eq!(status.entry_count, 3);
    assert_eq!(server.hits("/INDEX.md"), 1);

    // A new client with the same cache directory reads the index from disk, offline.
    let second = client_for_dead_server(&dir);
    assert_eq!(second.status().await.entry_count, 3);
    assert_eq!(server.total_hits(), 1);
}

#[tokio::test]
async fn search_uses_the_cached_index_and_needs_a_download_first() {
    let dir = tempfile_dir("search");
    let server = standard_server();
    let client = client(&dir, &server, 7 * DAY);

    let query = AutoEqQuery {
        text: "hd 600".into(),
        ..AutoEqQuery::default()
    };
    assert!(client.search(&query, 0, 10).await.is_err());

    client.refresh().await.unwrap();
    let page = client.search(&query, 0, 10).await.unwrap();
    assert_eq!(page.total, 2);
    let filtered = AutoEqQuery {
        source: Some("crinacle".into()),
        form: Some(AutoEqForm::InEar),
        ..AutoEqQuery::default()
    };
    assert_eq!(
        client.search(&filtered, 0, 10).await.unwrap().items[0].name,
        "Moondrop Aria"
    );
}

#[tokio::test]
async fn fetch_profile_downloads_parses_and_then_serves_from_cache() {
    let dir = tempfile_dir("profile");
    let server = standard_server();
    let client = client(&dir, &server, 7 * DAY);
    client.refresh().await.unwrap();

    let profile = client
        .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
        .await
        .unwrap();
    assert_eq!(profile.preamp_db, -7.5);
    assert_eq!(profile.bands[0], 6.9);
    assert_eq!(profile.bands[9], -6.5);
    assert_eq!(server.hits(HD600_PATH), 1, "the path is percent-encoded");

    let again = client
        .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
        .await
        .unwrap();
    assert_eq!(again, profile);
    assert_eq!(
        server.hits(HD600_PATH),
        1,
        "the second read comes from the cache"
    );
}

#[tokio::test]
async fn an_expired_profile_is_downloaded_again() {
    let dir = tempfile_dir("expired");
    let server = standard_server();
    let client = client(&dir, &server, Duration::ZERO);
    client.refresh().await.unwrap();
    assert!(client.status().await.stale);

    for _ in 0..2 {
        client
            .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
            .await
            .unwrap();
    }
    assert_eq!(server.hits(HD600_PATH), 2);
}

#[tokio::test]
async fn a_stale_profile_is_served_when_the_network_is_down() {
    let dir = tempfile_dir("offline");
    let server = standard_server();
    let online = client(&dir, &server, Duration::ZERO);
    online.refresh().await.unwrap();
    let expected = online
        .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
        .await
        .unwrap();

    let offline = client_for_dead_server(&dir);
    let served = offline
        .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
        .await
        .unwrap();
    assert_eq!(served, expected);
}

#[tokio::test]
async fn only_entries_of_the_index_are_ever_requested() {
    let dir = tempfile_dir("unknown");
    let server = standard_server();
    let client = client(&dir, &server, 7 * DAY);

    // No index yet.
    assert!(
        client
            .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
            .await
            .is_err()
    );

    client.refresh().await.unwrap();
    let before = server.total_hits();
    for (source, rig, form, name) in [
        ("oratory1990", "", AutoEqForm::OverEar, "Not A Headphone"),
        ("evil", "", AutoEqForm::OverEar, "Sennheiser HD 600"),
        ("oratory1990", "", AutoEqForm::OverEar, "../../etc/passwd"),
        ("oratory1990", "", AutoEqForm::InEar, "Sennheiser HD 600"),
    ] {
        assert!(
            client.fetch_profile(source, rig, form, name).await.is_err(),
            "{source} {name} should be refused"
        );
    }
    assert_eq!(
        server.total_hits(),
        before,
        "nothing outside the index is requested"
    );
}

#[tokio::test]
async fn oversize_downloads_are_refused() {
    let dir = tempfile_dir("oversize");
    let big_index = vec![b'x'; MAX_INDEX_BYTES as usize + 1];
    let server = TestServer::start(vec![("/INDEX.md", 200, big_index)]);
    let client = client(&dir, &server, 7 * DAY);
    assert!(client.refresh().await.is_err());
    assert!(
        !client.status().await.cached,
        "nothing is cached from a refused download"
    );

    let dir = tempfile_dir("oversize-profile");
    let server = standard_server();
    server.set(HD600_PATH, 200, vec![b'x'; MAX_PROFILE_BYTES as usize + 1]);
    let client = self::client(&dir, &server, 7 * DAY);
    client.refresh().await.unwrap();
    assert!(
        client
            .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_bad_answer_never_replaces_a_good_cache() {
    let dir = tempfile_dir("bad-answer");
    let server = standard_server();
    let client = client(&dir, &server, 7 * DAY);
    client.refresh().await.unwrap();

    for (status, body) in [(200, b"nothing useful".to_vec()), (500, b"oops".to_vec())] {
        server.set("/INDEX.md", status, body);
        assert!(client.refresh().await.is_err());
        assert_eq!(client.status().await.entry_count, 3);
    }
}

#[tokio::test]
async fn a_profile_with_the_wrong_filters_is_rejected_and_not_cached() {
    let dir = tempfile_dir("bad-profile");
    let server = standard_server();
    server.set(
        HD600_PATH,
        200,
        HD600_FILE.replace("Fc 62 Hz", "Fc 63 Hz").into_bytes(),
    );
    let client = client(&dir, &server, 7 * DAY);
    client.refresh().await.unwrap();

    for _ in 0..2 {
        assert!(
            client
                .fetch_profile("oratory1990", "", AutoEqForm::OverEar, "Sennheiser HD 600")
                .await
                .is_err()
        );
    }
    assert_eq!(server.hits(HD600_PATH), 2, "a rejected file is not cached");
}

#[test]
fn production_addresses_are_pinned_to_the_github_raw_host() {
    assert!(is_allowed_url(&format!(
        "https://{AUTOEQ_HOST}/jaakkopasanen/AutoEq/master/results/INDEX.md"
    )));
    for url in [
        "http://raw.githubusercontent.com/x",
        "https://github.com/jaakkopasanen/AutoEq",
        "https://raw.githubusercontent.com.evil.example/x",
        "https://127.0.0.1/x",
        "not a url",
    ] {
        assert!(!is_allowed_url(url), "{url} must not be allowed");
    }
}

#[tokio::test]
async fn the_production_client_starts_empty_and_refuses_profiles_before_a_download() {
    // `new` is pinned to the real host, and nothing in this test touches the network.
    let dir = tempfile_dir("pinned");
    let client = AutoEqCatalogClient::new(&dir);
    assert!(!client.status().await.cached);
    assert!(
        client
            .fetch_profile("a", "", AutoEqForm::OverEar, "b")
            .await
            .is_err()
    );
}

/// A client whose server is gone (connection refused), sharing the cache directory.
fn client_for_dead_server(dir: &std::path::Path) -> AutoEqCatalogClient {
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.local_addr().unwrap().port()
    };
    AutoEqCatalogClient::with_base_url(
        dir,
        format!("http://127.0.0.1:{port}/results"),
        Duration::ZERO,
    )
}

/// A cache directory that is removed when the test ends.
struct TempDir(std::path::PathBuf);

impl std::ops::Deref for TempDir {
    type Target = std::path::Path;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl AsRef<std::path::Path> for TempDir {
    fn as_ref(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn tempfile_dir(name: &str) -> TempDir {
    let dir = std::env::temp_dir().join(format!(
        "auralune-autoeq-test-{}-{name}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    TempDir(dir)
}
