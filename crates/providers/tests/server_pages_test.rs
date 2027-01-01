//! Pages of the self-hosted servers that take several requests, and the covers they send.

mod common;

use common::{MockServer, Recorded, Reply};
use providers::shared::{ProviderHttp, image_mime, share_overview};
use providers::{
    BrowsePage, CatalogItem, CatalogItemKind, JellyfinConfig, JellyfinProvider, MusicProvider,
    NavidromeConfig, NavidromeProvider, ProviderError,
};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const KINDS: [CatalogItemKind; 4] = [
    CatalogItemKind::Track,
    CatalogItemKind::Album,
    CatalogItemKind::Artist,
    CatalogItemKind::Playlist,
];

/// A folder for one browse cache, removed after the test.
struct CacheDir(PathBuf);

impl CacheDir {
    fn new(label: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-pages-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Self(dir)
    }
}

impl Drop for CacheDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn navidrome(server: &MockServer, cache: &CacheDir) -> NavidromeProvider {
    let config = NavidromeConfig {
        server_url: server.url.clone(),
        username: "alice".to_string(),
        password: "secret".to_string(),
    };
    NavidromeProvider::with_browse_cache(config, Some(&cache.0), true)
}

fn jellyfin(server: &MockServer, cache: &CacheDir) -> JellyfinProvider {
    let config = JellyfinConfig {
        server_url: server.url.clone(),
        username: "alice".to_string(),
        user_id: "user-42".to_string(),
        access_token: "jf-token-123".to_string(),
        ..Default::default()
    };
    JellyfinProvider::with_browse_cache(config, Some(&cache.0), true)
}

fn count(items: &[CatalogItem], kind: CatalogItemKind) -> usize {
    items.iter().filter(|item| item.kind == kind).count()
}

fn counts(items: &[CatalogItem]) -> [usize; 4] {
    KINDS.map(|kind| count(items, kind))
}

fn section_ids(page: &BrowsePage) -> Vec<&str> {
    page.sections.iter().map(|s| s.id.as_str()).collect()
}

// --- Search for every kind ---

fn found(amounts: [usize; 4]) -> Vec<CatalogItem> {
    KINDS
        .into_iter()
        .zip(amounts)
        .flat_map(|(kind, amount)| {
            (0..amount).map(move |n| CatalogItem {
                id: format!("{kind:?}{n}"),
                provider_id: "navidrome".to_string(),
                kind,
                title: "Love".to_string(),
                subtitle: None,
                album: None,
                duration_ms: None,
                cover_url: None,
                explicit: false,
                browse_params: None,
            })
        })
        .collect()
}

#[test]
fn every_kind_keeps_places_in_the_overview() {
    let shared = |amounts, limit| counts(&share_overview(found(amounts), limit));
    assert_eq!(shared([50, 50, 50, 50], 30), [13, 8, 5, 4]);
    // Unused places go to the kinds with more.
    assert_eq!(shared([50, 2, 1, 0], 30), [27, 2, 1, 0]);
    assert_eq!(shared([3, 50, 1, 0], 30), [3, 26, 1, 0]);
    assert_eq!(shared([3, 2, 1, 1], 30), [3, 2, 1, 1]);
    assert_eq!(shared([0, 0, 0, 0], 30), [0; 4]);
    for limit in 1..=50 {
        let total: usize = shared([50, 50, 50, 50], limit).iter().sum();
        assert_eq!(total, limit);
    }
}

#[test]
fn the_overview_keeps_the_order_of_the_server_within_a_kind() {
    let shared = share_overview(found([20, 1, 1, 0]), 4);
    let ids: Vec<&str> = shared.iter().map(|item| item.id.as_str()).collect();
    assert_eq!(ids, ["Track0", "Track1", "Track2", "Album0"]);
}

fn subsonic(mut body: Value) -> Reply {
    body["status"] = json!("ok");
    Reply::ok(json!({ "subsonic-response": body }).to_string())
}

fn subsonic_error() -> Reply {
    Reply::ok(
        json!({ "subsonic-response": {
            "status": "failed",
            "error": { "code": 40, "message": "Wrong username or password" }
        } })
        .to_string(),
    )
}

fn subsonic_rows(prefix: &str, amount: usize) -> Vec<Value> {
    (0..amount)
        .map(|n| json!({ "id": format!("{prefix}{n}"), "title": "Love", "name": "Love" }))
        .collect()
}

#[tokio::test]
async fn many_songs_do_not_hide_the_other_kinds_on_navidrome() {
    let server = MockServer::start(|request| {
        if request.target.contains("getPlaylists") {
            return subsonic(json!({ "playlists": { "playlist": subsonic_rows("p", 1) } }));
        }
        subsonic(json!({ "searchResult3": {
            "song": subsonic_rows("s", 30),
            "album": subsonic_rows("al", 2),
            "artist": subsonic_rows("ar", 1),
        } }))
    })
    .await;
    let page = navidrome(&server, &CacheDir::new("nav-overview"))
        .search("love", None, 30, None)
        .await
        .unwrap();
    assert_eq!(counts(&page.items), [26, 2, 1, 1]);
}

#[tokio::test]
async fn a_navidrome_playlist_is_found_without_regard_to_case_in_any_language() {
    let server = MockServer::start(|_| {
        let rows = json!([{ "id": "p1", "name": "ŻÓŁW" }, { "id": "p2", "name": "Jazz" }]);
        subsonic(json!({ "playlists": { "playlist": rows } }))
    })
    .await;
    let page = navidrome(&server, &CacheDir::new("nav-playlist-case"))
        .search("żółw", Some(CatalogItemKind::Playlist), 30, None)
        .await
        .unwrap();
    let ids: Vec<&str> = page.items.iter().map(|item| item.id.as_str()).collect();
    assert_eq!(ids, ["p1"]);
}

/// The item type a Jellyfin request asks for, if it is a single one.
fn asked_type(request: &Recorded) -> Option<&'static str> {
    ["Audio", "MusicAlbum", "MusicArtist", "Playlist"]
        .into_iter()
        .find(|kind| {
            request
                .target
                .split(['?', '&'])
                .any(|pair| pair == format!("IncludeItemTypes={kind}"))
        })
}

fn jellyfin_items(kind: &str, amount: usize) -> Reply {
    let items: Vec<Value> = (0..amount)
        .map(|n| json!({ "Id": format!("{kind}{n}"), "Name": "Love", "Type": kind }))
        .collect();
    Reply::ok(json!({ "Items": items }).to_string())
}

#[tokio::test]
async fn many_songs_do_not_hide_the_other_kinds_on_jellyfin() {
    let server = MockServer::start(|request| match asked_type(request) {
        Some("MusicAlbum") => jellyfin_items("MusicAlbum", 2),
        Some("MusicArtist") => jellyfin_items("MusicArtist", 1),
        // One kind that cannot be read does not hide the others.
        Some("Playlist") => Reply::new(500, "{}"),
        // Asked for everything at once, the songs come first and fill the list.
        _ => jellyfin_items("Audio", 30),
    })
    .await;
    let page = jellyfin(&server, &CacheDir::new("jf-overview"))
        .search("love", None, 30, None)
        .await
        .unwrap();
    assert_eq!(counts(&page.items), [27, 2, 1, 0]);
    assert_eq!(page.next_cursor, None);
}

#[tokio::test]
async fn a_jellyfin_overview_without_any_answer_is_an_error() {
    let server = MockServer::start(|_| Reply::new(401, "{}")).await;
    let result = jellyfin(&server, &CacheDir::new("jf-overview-error"))
        .search("love", None, 30, None)
        .await;
    assert!(matches!(result, Err(ProviderError::Auth(_))), "{result:?}");
}

// --- Pages of two requests ---

/// A server whose requests containing `broken` fail for as long as the switch is on.
async fn half_broken(
    broken: &'static str,
    failure: fn() -> Reply,
    answer: fn(&Recorded) -> Reply,
) -> (MockServer, Arc<AtomicBool>) {
    let is_broken = Arc::new(AtomicBool::new(true));
    let switch = Arc::clone(&is_broken);
    let server = MockServer::start(move |request| {
        if switch.load(Ordering::SeqCst) && request.target.contains(broken) {
            return failure();
        }
        answer(request)
    })
    .await;
    (server, is_broken)
}

fn subsonic_page(request: &Recorded) -> Reply {
    let target = &request.target;
    if target.contains("getSongsByGenre") {
        return subsonic(json!({ "songsByGenre": { "song": subsonic_rows("s", 2) } }));
    }
    if target.contains("getAlbumList2") {
        return subsonic(json!({ "albumList2": { "album": subsonic_rows("al", 2) } }));
    }
    if target.contains("getPlaylists") {
        return subsonic(json!({ "playlists": { "playlist": subsonic_rows("p", 2) } }));
    }
    subsonic(json!({ "starred2": { "song": subsonic_rows("s", 2) } }))
}

fn jellyfin_page(request: &Recorded) -> Reply {
    jellyfin_items(asked_type(request).unwrap_or("Audio"), 2)
}

fn http_error() -> Reply {
    Reply::new(500, "{}")
}

/// Opens a page twice: while half of it fails, and once the server is well again.
async fn half_then_whole(
    provider: &dyn MusicProvider,
    is_broken: &AtomicBool,
    category: Option<&str>,
) -> [BrowsePage; 2] {
    let open = async || match category {
        Some(id) => provider.browse_category_items(id, None).await.unwrap(),
        None => provider.get_user_library().await.unwrap(),
    };
    let half = open().await;
    is_broken.store(false, Ordering::SeqCst);
    let whole = open().await;
    assert!(!half.is_complete && whole.is_complete);
    [half, whole]
}

#[tokio::test]
async fn a_half_navidrome_page_is_shown_but_not_kept() {
    for (failure, label) in [
        (http_error as fn() -> Reply, "nav-half-http"),
        (subsonic_error, "nav-half-200"),
    ] {
        let cache = CacheDir::new(label);
        let (server, is_broken) = half_broken("getSongsByGenre", failure, subsonic_page).await;
        let provider = navidrome(&server, &cache);
        let [half, whole] = half_then_whole(&provider, &is_broken, Some("genre:Rock")).await;
        assert_eq!(section_ids(&half), ["genre-albums"], "{label}");
        assert_eq!(
            section_ids(&whole),
            ["genre-songs", "genre-albums"],
            "{label}"
        );

        // The whole page is kept.
        let asked = server.requests().len();
        let again = provider
            .browse_category_items("genre:Rock", None)
            .await
            .unwrap();
        assert_eq!(again.sections.len(), 2, "{label}");
        assert_eq!(server.requests().len(), asked, "{label}");
    }
}

#[tokio::test]
async fn a_half_navidrome_library_is_shown_but_not_kept() {
    let cache = CacheDir::new("nav-library");
    let (server, is_broken) = half_broken("getPlaylists", subsonic_error, subsonic_page).await;
    let provider = navidrome(&server, &cache);
    let [half, whole] = half_then_whole(&provider, &is_broken, None).await;
    assert_eq!(section_ids(&half), ["starred-songs"]);
    assert_eq!(half.sections[0].title, "Favorite Songs");
    assert_eq!(
        section_ids(&whole),
        ["navidrome-user-playlists", "starred-songs"]
    );
}

#[tokio::test]
async fn a_half_jellyfin_page_is_shown_but_not_kept() {
    for (category, broken, expected_half, expected_whole) in [
        (
            Some("genre:Rock"),
            "IncludeItemTypes=Audio&",
            "genre-albums",
            ["genre-albums", "genre-songs"],
        ),
        (
            Some("__shelf:favorites"),
            "IncludeItemTypes=MusicAlbum&",
            "fav-songs",
            ["fav-songs", "fav-albums"],
        ),
        (
            None,
            "IncludeItemTypes=Playlist&",
            "jellyfin-user-favorites",
            ["jellyfin-user-playlists", "jellyfin-user-favorites"],
        ),
    ] {
        let cache = CacheDir::new(&format!("jf-half-{expected_half}"));
        let (server, is_broken) = half_broken(broken, http_error, jellyfin_page).await;
        let provider = jellyfin(&server, &cache);
        let [half, whole] = half_then_whole(&provider, &is_broken, category).await;
        assert_eq!(section_ids(&half), [expected_half]);
        assert_eq!(section_ids(&whole), expected_whole);
    }
}

#[tokio::test]
async fn a_page_without_any_answer_is_an_error() {
    let cache = CacheDir::new("no-answer");
    let failing = MockServer::start(|_| http_error()).await;
    let refusing = MockServer::start(|_| subsonic_error()).await;
    let jellyfin = jellyfin(&failing, &cache);
    let navidrome = navidrome(&refusing, &cache);
    for category in ["genre:Rock", "__shelf:favorites"] {
        let page = jellyfin.browse_category_items(category, None).await;
        assert!(page.is_err(), "{category}: {page:?}");
    }
    assert!(jellyfin.get_user_library().await.is_err());
    let page = navidrome.browse_category_items("genre:Rock", None).await;
    assert!(page.is_err(), "{page:?}");
    assert!(navidrome.get_user_library().await.is_err());
}

#[tokio::test]
async fn a_genre_without_albums_is_a_whole_page() {
    let cache = CacheDir::new("no-albums");
    let server = MockServer::start(|request| match asked_type(request) {
        Some("MusicAlbum") => jellyfin_items("MusicAlbum", 0),
        _ => jellyfin_items("Audio", 2),
    })
    .await;
    let provider = jellyfin(&server, &cache);
    for _ in 0..2 {
        let page = provider
            .browse_category_items("genre:Rock", None)
            .await
            .unwrap();
        assert_eq!(section_ids(&page), ["genre-songs"]);
    }
    assert_eq!(server.requests().len(), 2);
}

// --- Covers ---

#[test]
fn the_first_bytes_tell_an_image_from_an_error() {
    let images: [(&[u8], &str); 10] = [
        (b"\xFF\xD8\xFF\xE0rest", "image/jpeg"),
        (b"\x89PNG\r\n\x1a\nrest", "image/png"),
        (b"GIF89arest", "image/gif"),
        (b"RIFF\x10\0\0\0WEBPVP8 ", "image/webp"),
        (b"BM\x10\0\0\0\0\0\0\0rest", "image/bmp"),
        (b"\0\0\0\x18ftypavif\0\0\0\0mif1miaf", "image/avif"),
        (b"\0\0\0\x18ftypmif1\0\0\0\0miafavif", "image/avif"),
        (
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            "image/svg+xml",
        ),
        (
            b"\xEF\xBB\xBF<?xml version=\"1.0\"?>\n<!-- art -->\n<!DOCTYPE svg>\n<svg>",
            "image/svg+xml",
        ),
        (b"\n<svg\nwidth=\"1\">", "image/svg+xml"),
    ];
    for (bytes, mime) in images {
        assert_eq!(image_mime(bytes), Some(mime), "{bytes:?}");
    }
    let others: [&[u8]; 10] = [
        b"",
        b"{\"subsonic-response\":{\"status\":\"failed\"}}",
        b"<?xml version=\"1.0\"?><subsonic-response status=\"failed\"/>",
        b"<!doctype html><html><svg></svg></html>",
        b"<svgfoo>",
        b"plain <svg>",
        b"RIFF\x10\0\0\0WAVEfmt ",
        b"\0\0\0\x18ftypM4A \0\0\0\0mp42isom",
        b"BMW is no picture",
        b"\xFF\xD8",
    ];
    for bytes in others {
        assert_eq!(image_mime(bytes), None, "{bytes:?}");
    }
}

#[tokio::test]
async fn an_error_in_place_of_a_cover_is_not_a_cover() {
    let server = MockServer::start(|_| subsonic_error()).await;
    let cover = navidrome(&server, &CacheDir::new("cover-error"))
        .fetch_cover_bytes("al-1")
        .await;
    assert!(cover.is_err(), "{cover:?}");
}

#[tokio::test]
async fn the_bytes_of_a_cover_decide_its_type() {
    // The test server calls every answer JSON.
    let server = MockServer::start(|_| Reply::ok("GIF89a cover")).await;
    let (bytes, mime) = navidrome(&server, &CacheDir::new("cover-type"))
        .fetch_cover_bytes("al-1")
        .await
        .unwrap();
    assert_eq!(bytes, b"GIF89a cover");
    assert_eq!(mime, "image/gif");
}

// --- Downloads of whole files ---

/// Sends twelve bytes, one every 50 ms, then waits for `silence` before the last.
async fn slow_server(silence: Duration) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/song", listener.local_addr().unwrap());
    tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let _ = stream.read(&mut [0; 1024]).await;
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 13\r\n\r\n";
        let _ = stream.write_all(head.as_bytes()).await;
        for _ in 0..12 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let _ = stream.write_all(b"x").await;
        }
        tokio::time::sleep(silence).await;
        let _ = stream.write_all(b"x").await;
    });
    url
}

#[tokio::test]
async fn a_slow_download_goes_on_for_as_long_as_data_arrives() {
    let limit = Duration::from_millis(400);
    let http = ProviderHttp::new_direct_download(limit);
    let download = async |silence| {
        let request = http.client().unwrap().get(slow_server(silence).await);
        http.send_once(request).await.unwrap().bytes().await
    };

    // 600 ms in all, longer than the limit for one piece.
    assert_eq!(download(Duration::ZERO).await.unwrap().len(), 13);
    assert!(download(limit * 5).await.is_err());
}
