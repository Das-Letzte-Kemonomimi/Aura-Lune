//! The requests sent to YouTube Music, against a local server.

mod common;

use common::{MockServer, Recorded, Reply};
use providers::ProviderError;
use providers::provider::MusicProvider;
use providers::youtube::innertube::InnerTubeClient;
use providers::youtube::{YouTubeConfig, YouTubeMusicProvider};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use std::sync::Arc;

const COOKIE: &str = "SAPISID=abc123; SID=s1";
const START_PAGE: &str = r#"<script>ytcfg.set({"VISITOR_DATA":"visitor-1","INNERTUBE_API_KEY":"key-1","INNERTUBE_CLIENT_VERSION":"1.99"});</script>"#;

/// YouTube Music at the server root and `www.youtube.com` under `/web`.
fn client(server: &MockServer) -> InnerTubeClient {
    InnerTubeClient::with_base_urls(format!("{}/", server.url), format!("{}/web", server.url))
}

fn provider(server: &MockServer, cookie: Option<&str>) -> YouTubeMusicProvider {
    YouTubeMusicProvider::new(YouTubeConfig {
        session_cookie: cookie.map(str::to_string),
        shared_innertube: Some(Arc::new(client(server))),
        ..YouTubeConfig::default()
    })
}

async fn server(respond: impl Fn(&Recorded) -> Reply + Send + Sync + 'static) -> MockServer {
    MockServer::start(move |request| {
        if request.method == "GET" {
            Reply::ok(START_PAGE)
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

fn web_searches(server: &MockServer) -> usize {
    posts(server)
        .iter()
        .filter(|r| r.target.starts_with("/web/"))
        .count()
}

fn account_reply() -> String {
    json!({
        "header": {
            "activeAccountHeaderRenderer": {
                "accountName": { "simpleText": "Kitsune" },
                "channelHandle": { "simpleText": "@kitsune" }
            }
        }
    })
    .to_string()
}

fn results(video_id: &str) -> String {
    json!({
        "contents": [{
            "videoRenderer": {
                "videoId": video_id,
                "title": { "runs": [{ "text": "City Blue" }] }
            }
        }]
    })
    .to_string()
}

/// A server answering the YouTube Music search with `music` and the fallback with `web`.
async fn search_server(music: (u16, String), web: (u16, String)) -> MockServer {
    server(move |request| {
        let (status, body) = if request.target.starts_with("/web/") {
            &web
        } else {
            &music
        };
        Reply::new(*status, body.clone())
    })
    .await
}

async fn found_ids(provider: &YouTubeMusicProvider) -> Vec<String> {
    let items = provider.search("city", None, 10, None).await.unwrap().items;
    items.into_iter().map(|item| item.id).collect()
}

#[tokio::test]
async fn a_cookie_without_sapisid_sends_nothing() {
    let server = server(|_| Reply::ok(account_reply())).await;
    let err = provider(&server, None)
        .verify_cookie("SID=s1")
        .await
        .unwrap_err();
    assert!(matches!(err, ProviderError::Validation(_)), "{err:?}");
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn a_good_cookie_returns_the_account_and_signs_the_request() {
    let server = server(|_| Reply::ok(account_reply())).await;
    let label = provider(&server, None).verify_cookie(COOKIE).await.unwrap();
    assert_eq!(label, "Kitsune (@kitsune)");

    let requests = posts(&server);
    assert_eq!(requests.len(), 1);
    let request = &requests[0];
    assert!(
        request
            .target
            .starts_with("/youtubei/v1/account/account_menu?")
    );
    assert_eq!(request.header("Cookie"), Some(COOKIE));
    assert_eq!(request.header("Origin"), Some("https://music.youtube.com"));
    assert_eq!(
        request.header("Referer"),
        Some("https://music.youtube.com/")
    );
    assert_eq!(
        request.header("X-Origin"),
        Some("https://music.youtube.com")
    );
    assert_eq!(request.header("X-YouTube-Client-Name"), Some("67"));

    let auth = request.header("Authorization").unwrap();
    let (timestamp, digest) = auth
        .strip_prefix("SAPISIDHASH ")
        .and_then(|rest| rest.split_once('_'))
        .unwrap();
    let signed = format!("{timestamp} abc123 https://music.youtube.com");
    assert_eq!(digest, hex::encode(Sha1::digest(signed.as_bytes())));
}

#[tokio::test]
async fn a_rejected_cookie_is_an_auth_error() {
    for status in [401, 403] {
        let server = server(move |_| Reply::new(status, "{}")).await;
        let err = provider(&server, None)
            .verify_cookie(COOKIE)
            .await
            .unwrap_err();
        assert!(matches!(err, ProviderError::Auth(_)), "{status}: {err:?}");
    }
}

#[tokio::test]
async fn a_failing_or_garbled_account_reply_is_a_network_error() {
    for (status, body) in [(500, "{}"), (200, "<html></html>")] {
        let server = server(move |_| Reply::new(status, body)).await;
        let err = provider(&server, None)
            .verify_cookie(COOKIE)
            .await
            .unwrap_err();
        assert!(
            matches!(err, ProviderError::Network(_)),
            "{status}: {err:?}"
        );
    }
}

#[tokio::test]
async fn the_start_page_keys_are_used() {
    let server = server(|_| Reply::ok("{}")).await;
    client(&server)
        .post_ytm("browse", json!({}), None)
        .await
        .unwrap();

    let request = posts(&server).remove(0);
    assert_eq!(
        request.target,
        "/youtubei/v1/browse?key=key-1&prettyPrint=false"
    );
    assert_eq!(request.header("X-Goog-Visitor-Id"), Some("visitor-1"));
    assert_eq!(request.header("X-YouTube-Client-Version"), Some("1.99"));
    let body: Value = serde_json::from_str(&request.body).unwrap();
    assert_eq!(body["context"]["client"]["visitorData"], "visitor-1");
    assert_eq!(body["context"]["client"]["clientVersion"], "1.99");
}

#[tokio::test]
async fn requests_work_without_the_start_page_keys() {
    for (status, page) in [(200, "<html></html>"), (500, "")] {
        let server = MockServer::start(move |request| {
            if request.method == "GET" {
                Reply::new(status, page)
            } else {
                Reply::ok("{}")
            }
        })
        .await;
        let client = client(&server);
        for _ in 0..2 {
            client.post_ytm("browse", json!({}), None).await.unwrap();
        }

        let requests = server.requests();
        // The failed start page is not fetched again straight away.
        assert_eq!(requests.iter().filter(|r| r.method == "GET").count(), 1);
        let request = &posts(&server)[0];
        assert_eq!(request.target, "/youtubei/v1/browse?prettyPrint=false");
        assert_eq!(request.header("X-Goog-Visitor-Id"), None);
        let body: Value = serde_json::from_str(&request.body).unwrap();
        let version = body["context"]["client"]["clientVersion"].as_str();
        assert!(version.is_some_and(|v| !v.is_empty()));
        assert_eq!(request.header("X-YouTube-Client-Version"), version);
    }
}

#[tokio::test]
async fn two_callers_fetch_the_start_page_once() {
    let server = server(|_| Reply::ok("{}")).await;
    let client = client(&server);
    let (first, second) = tokio::join!(
        client.post_ytm("browse", json!({}), None),
        client.post_ytm("browse", json!({}), None)
    );
    first.unwrap();
    second.unwrap();

    let requests = server.requests();
    assert_eq!(requests.iter().filter(|r| r.method == "GET").count(), 1);
    assert_eq!(posts(&server).len(), 2);
}

#[tokio::test]
async fn search_falls_back_when_youtube_music_fails() {
    let server = search_server((500, "{}".into()), (200, results("web1"))).await;
    assert_eq!(found_ids(&provider(&server, None)).await, ["web1"]);

    let fallback = posts(&server).pop().unwrap();
    assert_eq!(fallback.target, "/web/youtubei/v1/search?prettyPrint=false");
    assert_eq!(fallback.header("Origin"), Some("https://www.youtube.com"));
}

#[tokio::test]
async fn search_falls_back_when_youtube_music_finds_nothing() {
    let server = search_server((200, "{}".into()), (200, results("web1"))).await;
    assert_eq!(found_ids(&provider(&server, None)).await, ["web1"]);
}

#[tokio::test]
async fn search_results_from_youtube_music_need_no_fallback() {
    let server = search_server((200, results("music1")), (200, results("web1"))).await;
    assert_eq!(found_ids(&provider(&server, None)).await, ["music1"]);
    assert_eq!(web_searches(&server), 0);
}

#[tokio::test]
async fn the_first_search_error_is_reported_when_both_fail() {
    let server = search_server((500, "{}".into()), (400, "{}".into())).await;
    let err = provider(&server, None)
        .search("city", None, 10, None)
        .await
        .unwrap_err();
    assert!(
        matches!(&err, ProviderError::Network(m) if m.contains("YouTube Music returned HTTP 500")),
        "{err:?}"
    );
    assert_eq!(web_searches(&server), 1);
}

#[tokio::test]
async fn a_signed_in_search_with_an_expired_session_is_an_auth_error() {
    let server = search_server((401, "{}".into()), (200, results("web1"))).await;
    let err = provider(&server, Some(COOKIE))
        .search("city", None, 10, None)
        .await
        .unwrap_err();
    assert!(matches!(err, ProviderError::Auth(_)), "{err:?}");
}
