//! Saving covers into the cache: the names and addresses come from the UI, so each of them is
//! checked before a file is written or a request is sent.

use metadata::{CoverArtArchiveClient, MetadataError};
use std::path::{Path, PathBuf};

/// A cache folder of this test alone, removed when the test ends.
struct Cache {
    dir: PathBuf,
}

impl Cache {
    fn new(test: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune_cover_io_{test}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self { dir }
    }

    fn client(&self) -> CoverArtArchiveClient {
        CoverArtArchiveClient::new(self.dir.join("cache"))
    }

    fn covers(&self) -> PathBuf {
        self.dir.join("cache").join("covers")
    }

    /// The names in the covers folder, sorted. Empty while the folder does not exist.
    fn cover_names(&self) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(self.covers()) else {
            return Vec::new();
        };
        let mut names: Vec<String> = entries
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn source(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let path = self.dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }
}

impl Drop for Cache {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn query_message(result: Result<PathBuf, MetadataError>) -> String {
    match result {
        Err(MetadataError::Query(message)) => message,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn read(path: &Path) -> Vec<u8> {
    std::fs::read(path).unwrap()
}

#[tokio::test]
async fn cover_bytes_are_stored_under_the_album_with_a_lowercase_extension() {
    let cache = Cache::new("bytes_stored");

    let path = cache
        .client()
        .save_custom_cover_bytes(42, b"PNG-BYTES", "PNG")
        .await
        .unwrap();

    assert_eq!(path, cache.covers().join("custom_album_42.png"));
    assert_eq!(read(&path), b"PNG-BYTES");
    // Nothing else is left behind: no half-written file beside the cover.
    assert_eq!(cache.cover_names(), ["custom_album_42.png"]);
}

#[tokio::test]
async fn cover_bytes_without_an_extension_are_stored_as_jpg() {
    let cache = Cache::new("bytes_no_ext");

    let path = cache
        .client()
        .save_custom_cover_bytes(7, b"JPEG", "")
        .await
        .unwrap();

    assert_eq!(path, cache.covers().join("custom_album_7.jpg"));
}

#[tokio::test]
async fn a_second_cover_replaces_the_first_of_the_same_album_only() {
    let cache = Cache::new("bytes_replace");
    let client = cache.client();
    client
        .save_custom_cover_bytes(1, b"old", "webp")
        .await
        .unwrap();
    client
        .save_custom_cover_bytes(2, b"other album", "webp")
        .await
        .unwrap();

    let path = client
        .save_custom_cover_bytes(1, b"new", "webp")
        .await
        .unwrap();

    assert_eq!(read(&path), b"new");
    assert_eq!(
        read(&cache.covers().join("custom_album_2.webp")),
        b"other album"
    );
    assert_eq!(
        cache.cover_names(),
        ["custom_album_1.webp", "custom_album_2.webp"]
    );
}

#[tokio::test]
async fn cover_bytes_with_an_extension_that_is_not_a_picture_write_nothing() {
    let cache = Cache::new("bytes_bad_ext");
    let client = cache.client();

    // The last three would leave the covers folder if they reached the file name.
    for ext in ["exe", "svg", "html", "png/../../evil", "../png", "jpg\0"] {
        let message = query_message(client.save_custom_cover_bytes(3, b"data", ext).await);
        assert!(
            message.contains("Unsupported cover format"),
            "{ext:?}: {message}"
        );
    }

    assert!(cache.cover_names().is_empty());
    assert!(!cache.dir.join("evil").exists());
}

#[tokio::test]
async fn a_picked_cover_file_is_copied_and_the_original_stays() {
    let cache = Cache::new("file_copied");
    let source = cache.source("Front Cover.JPEG", b"picked picture");

    let path = cache
        .client()
        .save_custom_cover_file(9, &source)
        .await
        .unwrap();

    assert_eq!(path, cache.covers().join("custom_album_9.jpeg"));
    assert_eq!(read(&path), b"picked picture");
    assert_eq!(read(&source), b"picked picture");
    assert_eq!(cache.cover_names(), ["custom_album_9.jpeg"]);
}

#[tokio::test]
async fn a_picked_cover_replaces_the_one_stored_before() {
    let cache = Cache::new("file_replace");
    let client = cache.client();
    let first = cache.source("first.png", b"first");
    let second = cache.source("second.png", b"second, and longer");
    client.save_custom_cover_file(5, &first).await.unwrap();

    let path = client.save_custom_cover_file(5, &second).await.unwrap();

    assert_eq!(read(&path), b"second, and longer");
    assert_eq!(cache.cover_names(), ["custom_album_5.png"]);
}

#[tokio::test]
async fn a_picked_file_that_is_not_a_picture_is_refused_before_anything_is_written() {
    let cache = Cache::new("file_bad_ext");
    let client = cache.client();

    for name in ["notes.txt", "cover.svg", "song.flac", "cover.png.exe"] {
        let source = cache.source(name, b"not a cover");
        let message = query_message(client.save_custom_cover_file(1, &source).await);
        assert!(
            message.contains("Unsupported cover format"),
            "{name}: {message}"
        );
    }

    assert!(cache.cover_names().is_empty());
}

#[tokio::test]
async fn a_missing_picked_file_is_reported_as_not_found() {
    let cache = Cache::new("file_missing");

    let result = cache
        .client()
        .save_custom_cover_file(1, cache.dir.join("gone.png"))
        .await;

    match result {
        Err(MetadataError::Io(err)) => assert_eq!(err.kind(), std::io::ErrorKind::NotFound),
        other => panic!("expected a missing file, got {other:?}"),
    }
    assert!(cache.cover_names().is_empty());
}

#[tokio::test]
async fn a_release_id_that_is_a_path_is_refused_without_a_request() {
    let cache = Cache::new("mbid_path");
    let client = cache.client();
    // A file that the id would reach if it were joined to the covers folder as it is.
    std::fs::create_dir_all(cache.covers()).unwrap();
    cache.source("outside.jpg", b"not a cached cover");

    for mbid in [
        "../../outside",
        "..",
        "a/b",
        "a\\b",
        "",
        "id with space",
        "id.jpg",
    ] {
        let message = query_message(client.fetch_and_cache_cover(mbid).await);
        assert!(
            message.contains("Invalid cover identifier"),
            "{mbid:?}: {message}"
        );
    }

    assert_eq!(client.sent_requests(), 0);
}

#[tokio::test]
async fn a_download_is_refused_for_a_file_name_that_is_a_path() {
    let cache = Cache::new("download_stem");
    let client = cache.client();

    for stem in ["../album_1", "album/1", "", "album_1.png", &"a".repeat(129)] {
        let message = query_message(
            client
                .download_cover_from_url("https://coverartarchive.org/x.jpg", stem)
                .await,
        );
        assert!(
            message.contains("Invalid cover identifier"),
            "{stem:?}: {message}"
        );
    }

    assert_eq!(client.sent_requests(), 0);
    assert!(cache.cover_names().is_empty());
}

#[tokio::test]
async fn a_download_is_refused_for_an_address_that_is_not_public_https() {
    let cache = Cache::new("download_url");
    let client = cache.client();

    // Each of these resolves without a network.
    for (url, reason) in [
        ("http://coverartarchive.org/x.jpg", "Only https"),
        ("file:///etc/passwd", "Only https"),
        ("https://127.0.0.1/x.jpg", "local network"),
        (
            "https://localhost:8096/Items/1/Images/Primary",
            "local network",
        ),
        ("https://192.168.1.10/cover.png", "local network"),
        ("https://[::1]/cover.png", "local network"),
        ("https://169.254.169.254/latest/meta-data", "local network"),
        ("not an address", "Invalid URL"),
    ] {
        let message = query_message(client.download_cover_from_url(url, "album_1").await);
        assert!(message.contains(reason), "{url}: {message}");
    }

    assert_eq!(client.sent_requests(), 0);
    assert!(cache.cover_names().is_empty());
}
