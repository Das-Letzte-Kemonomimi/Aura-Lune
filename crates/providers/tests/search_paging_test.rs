//! Further pages of a search under one kind, against a local server. The answers are shaped like the
//! real services': short and empty pages that still point onward, rows that cannot be read, and an
//! error on a later page.

mod common;

use common::{MockServer, Recorded, Reply};
use providers::provider::MusicProvider;
use providers::youtube::innertube::InnerTubeClient;
use providers::youtube::{YouTubeConfig, YouTubeMusicProvider};
use providers::{
    CatalogItemKind, JellyfinConfig, JellyfinProvider, NavidromeConfig, NavidromeProvider,
    ProviderError, SearchPage,
};
use serde_json::{Value, json};
use std::sync::Arc;

fn ids(page: &SearchPage) -> Vec<&str> {
    page.items.iter().map(|item| item.id.as_str()).collect()
}

/// A query parameter of a recorded request.
fn param<'a>(request: &'a Recorded, name: &str) -> Option<&'a str> {
    let (_, query) = request.target.split_once('?')?;
    query
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
}

fn assert_validation(result: Result<SearchPage, ProviderError>, what: &str) {
    assert!(
        matches!(result, Err(ProviderError::Validation(_))),
        "{what}: {result:?}"
    );
}

// --- YouTube Music ---

/// Search tokens carry `%3D` as sent by the service.
const TOKEN: &str = "EpYDEgRsb3ZlGo0DRWdXS0FRSUlBV29LRUFNUUJCQUpFQW9RQlE%3D";
const NEXT_TOKEN: &str = "EpYDEgRsb3ZlGo0DbmV4dC1wYWdl-_.%3D%3D";

fn song_row(video_id: &str) -> Value {
    json!({
        "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": video_id },
            "flexColumns": [{
                "musicResponsiveListItemFlexColumnRenderer": {
                    "text": { "runs": [{ "text": format!("Song {video_id}") }] }
                }
            }]
        }
    })
}

fn shelf(rows: &[&str], token: Option<&str>) -> Value {
    let mut shelf = json!({
        "contents": rows.iter().map(|id| song_row(id)).collect::<Vec<_>>()
    });
    if let Some(token) = token {
        shelf["continuations"] = json!([{ "nextContinuationData": { "continuation": token } }]);
    }
    shelf
}

/// The first page of a filtered search: a "did you mean" row, then the shelf.
fn first_page(rows: &[&str], token: Option<&str>) -> String {
    json!({
        "contents": { "tabbedSearchResultsRenderer": { "tabs": [{ "tabRenderer": { "content": {
            "sectionListRenderer": { "contents": [
                { "itemSectionRenderer": { "contents": [] } },
                { "musicShelfRenderer": shelf(rows, token) }
            ] }
        } } }] } }
    })
    .to_string()
}

/// A further page. The `contents` sibling holds a message in real answers; the row in it here
/// shows that nothing outside the continuation is read.
fn next_page(rows: &[&str], token: Option<&str>) -> String {
    json!({
        "contents": { "messageRenderer": { "extra": [song_row("sibling")] } },
        "continuationContents": { "musicShelfContinuation": shelf(rows, token) }
    })
    .to_string()
}

fn youtube(server: &MockServer) -> YouTubeMusicProvider {
    YouTubeMusicProvider::new(YouTubeConfig {
        shared_innertube: Some(Arc::new(InnerTubeClient::with_base_urls(
            format!("{}/", server.url),
            format!("{}/web", server.url),
        ))),
        ..YouTubeConfig::default()
    })
}

/// Answers each POST with `respond`; the start page is a plain GET.
async fn youtube_server(
    respond: impl Fn(&Recorded) -> Reply + Send + Sync + 'static,
) -> MockServer {
    MockServer::start(move |request| {
        if request.method == "GET" {
            Reply::ok("")
        } else {
            respond(request)
        }
    })
    .await
}

fn posts(server: &MockServer) -> Vec<Recorded> {
    let mut requests = server.requests();
    requests.retain(|r| r.method == "POST");
    requests
}

fn body_of(request: &Recorded) -> Value {
    serde_json::from_str(&request.body).unwrap()
}

#[tokio::test]
async fn a_first_youtube_page_under_a_kind_keeps_every_row_and_gives_a_cursor() {
    let server =
        youtube_server(|_| Reply::ok(first_page(&["a", "b", "c", "d"], Some(TOKEN)))).await;
    let page = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 2, None)
        .await
        .unwrap();
    // Cutting to the limit would lose rows for good: the token starts after the whole page.
    assert_eq!(ids(&page), ["a", "b", "c", "d"]);
    assert_eq!(page.next_cursor.as_deref(), Some(TOKEN));
}

#[tokio::test]
async fn the_youtube_overview_has_no_cursor() {
    let server = youtube_server(|_| Reply::ok(first_page(&["a", "b", "c"], Some(TOKEN)))).await;
    let page = youtube(&server)
        .search("love", None, 2, None)
        .await
        .unwrap();
    assert_eq!(ids(&page), ["a", "b"]);
    assert_eq!(page.next_cursor, None);
}

#[tokio::test]
async fn a_youtube_search_with_one_page_has_no_cursor() {
    let server = youtube_server(|_| Reply::ok(first_page(&["a"], None))).await;
    let page = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 50, None)
        .await
        .unwrap();
    assert_eq!(page.next_cursor, None);
}

#[tokio::test]
async fn the_next_youtube_page_sends_the_token_and_reads_only_the_continuation() {
    let server = youtube_server(|_| Reply::ok(next_page(&["e", "a", "f"], Some(NEXT_TOKEN)))).await;
    let page = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 2, Some(TOKEN))
        .await
        .unwrap();
    // Repeats are the caller's to drop: only it knows what is already listed.
    assert_eq!(ids(&page), ["e", "a", "f"]);
    assert_eq!(page.next_cursor.as_deref(), Some(NEXT_TOKEN));

    let sent = posts(&server);
    assert_eq!(sent.len(), 1);
    assert!(sent[0].target.starts_with("/youtubei/v1/search"));
    let body = body_of(&sent[0]);
    assert_eq!(body["continuation"], TOKEN);
    assert!(body.get("context").is_some());
    assert!(body.get("query").is_none());
    assert!(body.get("params").is_none());
}

#[tokio::test]
async fn the_last_youtube_page_has_no_cursor() {
    let server = youtube_server(|_| Reply::ok(next_page(&["g"], None))).await;
    let page = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 50, Some(TOKEN))
        .await
        .unwrap();
    assert_eq!(ids(&page), ["g"]);
    assert_eq!(page.next_cursor, None);
}

#[tokio::test]
async fn an_empty_youtube_page_keeps_its_cursor_and_asks_nowhere_else() {
    let server = youtube_server(|_| Reply::ok(next_page(&[], Some(NEXT_TOKEN)))).await;
    let page = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 50, Some(TOKEN))
        .await
        .unwrap();
    assert!(page.items.is_empty());
    assert_eq!(page.next_cursor.as_deref(), Some(NEXT_TOKEN));
    // The fallback would add first-page results of another site to the list.
    assert_eq!(posts(&server).len(), 1);
}

#[tokio::test]
async fn a_failed_later_youtube_page_is_an_error_without_a_fallback() {
    // What the service answers to a token it no longer accepts.
    let server = youtube_server(|_| Reply::new(400, r#"{"error":{"code":400}}"#)).await;
    let result = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 50, Some(TOKEN))
        .await;
    assert!(
        matches!(result, Err(ProviderError::Network(_))),
        "{result:?}"
    );
    assert_eq!(posts(&server).len(), 1);
}

#[tokio::test]
async fn an_unusable_youtube_cursor_sends_nothing() {
    let server = youtube_server(|_| Reply::ok(next_page(&["a"], None))).await;
    let provider = youtube(&server);
    let too_long = "a".repeat(8193);
    for cursor in ["", "a b", "a&b=1", "a#b", "a/b", "żółć", too_long.as_str()] {
        let result = provider
            .search("love", Some(CatalogItemKind::Track), 50, Some(cursor))
            .await;
        assert_validation(result, cursor);
    }
    assert_validation(
        provider.search("love", None, 50, Some(TOKEN)).await,
        "no kind",
    );
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn results_of_the_youtube_fallback_have_no_cursor() {
    let server = youtube_server(|request| {
        if request.target.starts_with("/web/") {
            return Reply::ok(
                json!({ "contents": [{ "videoRenderer": {
                    "videoId": "web1",
                    "title": { "runs": [{ "text": "City Blue" }] }
                } }] })
                .to_string(),
            );
        }
        // Nothing readable, but a token: it belongs to the other list.
        Reply::ok(first_page(&[], Some(TOKEN)))
    })
    .await;
    let page = youtube(&server)
        .search("love", Some(CatalogItemKind::Track), 50, None)
        .await
        .unwrap();
    assert_eq!(ids(&page), ["web1"]);
    assert_eq!(page.next_cursor, None);
}

// --- Navidrome ---

fn navidrome(server: &MockServer) -> NavidromeProvider {
    NavidromeProvider::new(NavidromeConfig {
        server_url: server.url.clone(),
        username: "alice".to_string(),
        password: "secret".to_string(),
    })
}

fn subsonic_ok(mut body: Value) -> Reply {
    body["status"] = json!("ok");
    Reply::ok(json!({ "subsonic-response": body }).to_string())
}

fn subsonic_failed() -> Reply {
    Reply::ok(
        json!({ "subsonic-response": {
            "status": "failed",
            "error": { "code": 0, "message": "database is locked" }
        } })
        .to_string(),
    )
}

/// `count` rows of a `search3` answer, numbered from `from`.
fn rows(prefix: &str, from: usize, count: usize) -> Vec<Value> {
    (from..from + count)
        .map(|n| json!({ "id": format!("{prefix}{n}"), "title": "Love", "name": "Love" }))
        .collect()
}

/// A server holding `total` rows of every kind, answering `search3` by count and offset.
async fn navidrome_catalogue(total: usize) -> MockServer {
    MockServer::start(move |request| {
        if request.target.contains("getPlaylists") {
            return subsonic_ok(json!({ "playlists": {} }));
        }
        let number = |name: &str| {
            param(request, name)
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(0)
        };
        let page = |prefix: &str, count: &str, offset: &str| {
            let from = number(offset);
            rows(prefix, from, number(count).min(total.saturating_sub(from)))
        };
        subsonic_ok(json!({ "searchResult3": {
            "song": page("s", "songCount", "songOffset"),
            "album": page("al", "albumCount", "albumOffset"),
            "artist": page("ar", "artistCount", "artistOffset"),
        } }))
    })
    .await
}

#[tokio::test]
async fn navidrome_pages_one_kind_by_its_own_offset() {
    let cases = [
        (CatalogItemKind::Track, "s", "song"),
        (CatalogItemKind::Album, "al", "album"),
        (CatalogItemKind::Artist, "ar", "artist"),
    ];
    for (kind, prefix, name) in cases {
        let server = navidrome_catalogue(5).await;
        let provider = navidrome(&server);
        let mut cursor: Option<String> = None;
        let mut found = Vec::new();
        for _ in 0..3 {
            let page = provider
                .search("love", Some(kind), 2, cursor.as_deref())
                .await
                .unwrap();
            found.extend(page.items.into_iter().map(|item| item.id));
            cursor = page.next_cursor;
        }
        let expected: Vec<String> = (0..5).map(|n| format!("{prefix}{n}")).collect();
        assert_eq!(found, expected, "{name}");
        assert_eq!(cursor, None, "{name}");

        let second = &server.requests()[1];
        assert_eq!(param(second, &format!("{name}Count")), Some("2"));
        assert_eq!(param(second, &format!("{name}Offset")), Some("2"));
        // The other kinds are not asked for.
        for other in ["song", "album", "artist"] {
            if other != name {
                assert_eq!(param(second, &format!("{other}Count")), Some("0"), "{name}");
            }
        }
    }
}

#[tokio::test]
async fn the_navidrome_overview_has_no_cursor() {
    let server = navidrome_catalogue(10).await;
    let page = navidrome(&server)
        .search("love", None, 2, None)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    assert_eq!(page.next_cursor, None);
}

#[tokio::test]
async fn navidrome_counts_the_rows_it_cannot_read() {
    let server = MockServer::start(|_| {
        subsonic_ok(json!({ "searchResult3": { "song": [
            { "title": "No id" },
            { "id": "s1", "title": "Love" }
        ] } }))
    })
    .await;
    let page = navidrome(&server)
        .search("love", Some(CatalogItemKind::Track), 2, None)
        .await
        .unwrap();
    assert_eq!(ids(&page), ["s1"]);
    // Two rows came back, so there may be more.
    assert_eq!(page.next_cursor.as_deref(), Some("2"));
}

#[tokio::test]
async fn a_failed_later_navidrome_page_is_an_error() {
    let server = MockServer::start(|request| match param(request, "songOffset") {
        Some("0") => subsonic_ok(json!({ "searchResult3": { "song": rows("s", 0, 2) } })),
        _ => subsonic_failed(),
    })
    .await;
    let provider = navidrome(&server);
    let kind = Some(CatalogItemKind::Track);
    let first = provider.search("love", kind, 2, None).await.unwrap();
    let second = provider
        .search("love", kind, 2, first.next_cursor.as_deref())
        .await;
    assert!(
        matches!(second, Err(ProviderError::Network(_))),
        "{second:?}"
    );
}

#[tokio::test]
async fn navidrome_playlists_page_the_matches_of_the_whole_list() {
    let server = MockServer::start(|_| {
        let mut lists: Vec<Value> = (0..5)
            .map(|n| json!({ "id": format!("p{n}"), "name": format!("Love {n}") }))
            .collect();
        lists.insert(1, json!({ "id": "other", "name": "Workout" }));
        subsonic_ok(json!({ "playlists": { "playlist": lists } }))
    })
    .await;
    let provider = navidrome(&server);
    let kind = Some(CatalogItemKind::Playlist);
    let first = provider.search("love", kind, 2, None).await.unwrap();
    assert_eq!(ids(&first), ["p0", "p1"]);
    assert_eq!(first.next_cursor.as_deref(), Some("2"));
    let second = provider.search("love", kind, 2, Some("2")).await.unwrap();
    assert_eq!(ids(&second), ["p2", "p3"]);
    let last = provider.search("love", kind, 2, Some("4")).await.unwrap();
    assert_eq!(ids(&last), ["p4"]);
    assert_eq!(last.next_cursor, None);
}

#[tokio::test]
async fn a_failed_playlist_list_is_an_error_under_playlists_only() {
    for failure in [500, 200] {
        let server = MockServer::start(move |request| {
            if !request.target.contains("getPlaylists") {
                return subsonic_ok(json!({ "searchResult3": { "song": rows("s", 0, 1) } }));
            }
            if failure == 200 {
                subsonic_failed()
            } else {
                Reply::new(failure, "{}")
            }
        })
        .await;
        let provider = navidrome(&server);
        // A silently empty page 2 would end the list as if there were nothing more.
        let playlists = provider
            .search("love", Some(CatalogItemKind::Playlist), 2, Some("2"))
            .await;
        assert!(
            matches!(playlists, Err(ProviderError::Network(_))),
            "{failure}: {playlists:?}"
        );
        // The other kinds are still worth showing together.
        let overview = provider.search("love", None, 10, None).await.unwrap();
        assert_eq!(ids(&overview), ["s0"], "{failure}");
    }
}

#[tokio::test]
async fn an_unusable_navidrome_cursor_sends_nothing() {
    let server = navidrome_catalogue(5).await;
    let provider = navidrome(&server);
    for cursor in ["", "x", "-1", "+1", "1.5", "10001", "99999999999999999999"] {
        let result = provider
            .search("love", Some(CatalogItemKind::Track), 2, Some(cursor))
            .await;
        assert_validation(result, cursor);
    }
    assert_validation(provider.search("love", None, 2, Some("2")).await, "no kind");
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn navidrome_stops_at_the_largest_offset() {
    let server = navidrome_catalogue(20_000).await;
    let page = navidrome(&server)
        .search("love", Some(CatalogItemKind::Track), 50, Some("10000"))
        .await
        .unwrap();
    // A cursor past the limit would be refused when it came back.
    assert_eq!(page.items.len(), 50);
    assert_eq!(page.next_cursor, None);
}

// --- Jellyfin ---

fn jellyfin(server: &MockServer) -> JellyfinProvider {
    JellyfinProvider::new(JellyfinConfig {
        server_url: server.url.clone(),
        username: "alice".to_string(),
        user_id: "user-42".to_string(),
        access_token: "jf-token-123".to_string(),
        ..Default::default()
    })
}

fn audio(n: usize) -> Value {
    json!({ "Id": format!("t{n}"), "Name": "Love", "Type": "Audio" })
}

/// A server holding `total` songs that answers like the versions that ignore nothing: everything
/// from `StartIndex`, up to `Limit` rows.
async fn jellyfin_catalogue(total: usize) -> MockServer {
    MockServer::start(move |request| {
        let number = |name: &str| {
            param(request, name)
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(0)
        };
        let from = number("StartIndex");
        let items: Vec<Value> = (from..total).take(number("Limit")).map(audio).collect();
        Reply::ok(json!({ "Items": items }).to_string())
    })
    .await
}

#[tokio::test]
async fn jellyfin_pages_with_a_start_index_and_a_growing_limit() {
    let server = jellyfin_catalogue(5).await;
    let provider = jellyfin(&server);
    let kind = Some(CatalogItemKind::Track);
    let first = provider.search("love", kind, 2, None).await.unwrap();
    assert_eq!(ids(&first), ["t0", "t1"]);
    assert_eq!(first.next_cursor.as_deref(), Some("2"));
    let second = provider.search("love", kind, 2, Some("2")).await.unwrap();
    // More rows than asked for came back; the page is cut, so the next one starts right after.
    assert_eq!(ids(&second), ["t2", "t3"]);
    assert_eq!(second.next_cursor.as_deref(), Some("4"));
    let last = provider.search("love", kind, 2, Some("4")).await.unwrap();
    assert_eq!(ids(&last), ["t4"]);
    assert_eq!(last.next_cursor, None);

    // Jellyfin 12 only looks at `Limit * 3` matches, so a fixed limit would end early.
    let requests = server.requests();
    let asked: Vec<(Option<&str>, Option<&str>)> = requests
        .iter()
        .map(|r| (param(r, "StartIndex"), param(r, "Limit")))
        .collect();
    assert_eq!(
        asked,
        [
            (Some("0"), Some("2")),
            (Some("2"), Some("4")),
            (Some("4"), Some("6"))
        ]
    );
}

#[tokio::test]
async fn the_jellyfin_overview_has_no_cursor() {
    let server = jellyfin_catalogue(10).await;
    let page = jellyfin(&server)
        .search("love", None, 2, None)
        .await
        .unwrap();
    assert_eq!(page.items.len(), 2);
    assert_eq!(page.next_cursor, None);
}

#[tokio::test]
async fn jellyfin_counts_the_rows_it_cannot_read() {
    let server = MockServer::start(|_| {
        Reply::ok(
            json!({ "Items": [
                { "Name": "No id", "Type": "Audio" },
                audio(1),
                audio(2)
            ] })
            .to_string(),
        )
    })
    .await;
    let page = jellyfin(&server)
        .search("love", Some(CatalogItemKind::Track), 2, None)
        .await
        .unwrap();
    // The unreadable row takes its place in the page, so the next page starts at row 2.
    assert_eq!(ids(&page), ["t1"]);
    assert_eq!(page.next_cursor.as_deref(), Some("2"));
}

#[tokio::test]
async fn a_failed_later_jellyfin_page_is_an_error() {
    let server = MockServer::start(|_| Reply::new(500, "{}")).await;
    let result = jellyfin(&server)
        .search("love", Some(CatalogItemKind::Track), 2, Some("2"))
        .await;
    assert!(
        matches!(result, Err(ProviderError::Network(_))),
        "{result:?}"
    );
}

#[tokio::test]
async fn an_unusable_jellyfin_cursor_sends_nothing() {
    let server = jellyfin_catalogue(5).await;
    let provider = jellyfin(&server);
    for cursor in ["", "x", "10001"] {
        let result = provider
            .search("love", Some(CatalogItemKind::Track), 2, Some(cursor))
            .await;
        assert_validation(result, cursor);
    }
    assert_validation(provider.search("love", None, 2, Some("2")).await, "no kind");
    assert!(server.requests().is_empty());
}
