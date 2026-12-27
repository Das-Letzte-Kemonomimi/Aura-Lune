//! Redirects of a self-hosted server: credentials stay with the host they belong to.

mod common;

use common::{MockServer, Recorded, Reply};
use providers::jellyfin::{JellyfinClient, JellyfinConfig};
use providers::redirects::{is_same_host, settle_stream_redirects};
use providers::{ProviderError, ProviderHttp, ResolvedStream};
use reqwest::Method;
use serde_json::json;
use std::time::Duration;

const TOKEN: &str = "jf-token-123";

fn config(server_url: &str) -> JellyfinConfig {
    JellyfinConfig {
        server_url: server_url.to_string(),
        username: "alice".to_string(),
        user_id: "user-42".to_string(),
        access_token: TOKEN.to_string(),
        ..Default::default()
    }
}

/// Answers every request with the same path on `base`.
async fn redirecting_to(status: u16, base: String) -> MockServer {
    MockServer::start(move |request| Reply::redirect(status, format!("{base}{}", request.target)))
        .await
}

fn assert_one_request_without(requests: &[Recorded], secret: &str) {
    assert_eq!(requests.len(), 1, "{requests:?}");
    assert!(!requests[0].contains(secret), "{requests:?}");
}

#[tokio::test]
async fn a_redirect_to_another_host_does_not_carry_the_token() {
    let other = MockServer::start(|_| Reply::ok(r#"{"Items":[]}"#)).await;
    let server = redirecting_to(302, other.url_on_other_host()).await;

    let body = JellyfinClient::new()
        .get_json(&config(&server.url), "MusicGenres", &[])
        .await
        .unwrap();

    assert_eq!(body, json!({ "Items": [] }));
    assert_eq!(server.requests()[0].header("X-Emby-Token"), Some(TOKEN));
    assert_one_request_without(&other.requests(), TOKEN);
}

#[tokio::test]
async fn a_cover_on_another_host_is_fetched_without_the_token() {
    let other = MockServer::start(|_| Reply::ok("GIF89a image")).await;
    let server = redirecting_to(307, other.url_on_other_host()).await;

    let (bytes, _) = JellyfinClient::new()
        .get_bytes(&config(&server.url), "Items/al-1/Images/Primary", &[])
        .await
        .unwrap();

    assert_eq!(bytes, b"GIF89a image");
    assert_one_request_without(&other.requests(), TOKEN);
}

/// The other host picks the address, so the token must not be added again on the way back.
#[tokio::test]
async fn the_token_stays_out_when_another_host_redirects_back() {
    let server_url = std::sync::Arc::new(std::sync::OnceLock::<String>::new());
    let back = std::sync::Arc::clone(&server_url);
    let other = MockServer::start(move |_| {
        Reply::redirect(302, format!("{}/picked-by-other", back.get().unwrap()))
    })
    .await;
    let away = other.url_on_other_host();
    let server = MockServer::start(move |request| {
        if request.target == "/picked-by-other" {
            return Reply::ok("{}");
        }
        Reply::redirect(302, format!("{away}/away"))
    })
    .await;
    server_url.set(server.url.clone()).unwrap();

    JellyfinClient::new()
        .get_json(&config(&server.url), "MusicGenres", &[])
        .await
        .unwrap();

    let last = server.requests().pop().unwrap();
    assert_eq!(last.target, "/picked-by-other");
    assert!(!last.contains(TOKEN), "{last:?}");
}

#[tokio::test]
async fn a_redirect_on_the_same_host_keeps_the_token_under_a_sub_path() {
    let server = MockServer::start(|request| {
        if request.target.starts_with("/old/jellyfin/MusicGenres") {
            Reply::redirect(301, "/jellyfin/MusicGenres")
        } else {
            Reply::ok(r#"{"Items":[]}"#)
        }
    })
    .await;

    JellyfinClient::new()
        .get_json(
            &config(&format!("{}/old/jellyfin", server.url)),
            "MusicGenres",
            &[],
        )
        .await
        .unwrap();

    let requests = server.requests();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[1].target, "/jellyfin/MusicGenres");
    assert_eq!(requests[1].header("X-Emby-Token"), Some(TOKEN));
}

/// The step from http to https on one host always changes the port as well.
#[tokio::test]
async fn a_redirect_to_another_port_of_the_same_host_keeps_the_token() {
    let secure = MockServer::start(|_| Reply::ok("{}")).await;
    let server = redirecting_to(308, secure.url.clone()).await;

    JellyfinClient::new()
        .get_json(&config(&server.url), "MusicGenres", &[])
        .await
        .unwrap();

    assert_eq!(secure.requests()[0].header("X-Emby-Token"), Some(TOKEN));
}

#[tokio::test]
async fn a_change_is_not_sent_on_to_another_host() {
    let other = MockServer::start(|_| Reply::new(204, "")).await;
    let server = redirecting_to(307, other.url_on_other_host()).await;

    let error = JellyfinClient::new()
        .send_write(
            &config(&server.url),
            Method::POST,
            "Playlists",
            &[],
            Some(&json!({ "Name": "Mix" })),
        )
        .await
        .unwrap_err();

    assert!(matches!(error, ProviderError::Network(_)), "{error:?}");
    assert!(error.to_string().contains("localhost"), "{error}");
    assert!(!error.to_string().contains(TOKEN), "{error}");
    assert!(other.requests().is_empty(), "{:?}", other.requests());
}

#[tokio::test]
async fn the_password_is_not_sent_on_to_another_host() {
    let other = MockServer::start(|_| Reply::ok("{}")).await;
    let server = redirecting_to(308, other.url_on_other_host()).await;

    let error = JellyfinClient::new()
        .authenticate_by_name(&server.url, "alice", "pass-456", "device-1")
        .await
        .unwrap_err();

    assert!(!error.to_string().contains("pass-456"), "{error}");
    assert!(other.requests().is_empty(), "{:?}", other.requests());
}

/// Navidrome signs its addresses, and a `Referer` would quote the whole address.
#[tokio::test]
async fn a_signed_address_is_not_quoted_to_another_host() {
    let other = MockServer::start(|_| Reply::ok("{}")).await;
    let to = format!("{}/cover.jpg", other.url_on_other_host());
    let server = MockServer::start(move |_| Reply::redirect(302, to.clone())).await;
    let http = ProviderHttp::new_direct(Duration::from_secs(5));

    let request = http
        .client()
        .unwrap()
        .get(format!("{}/rest/getCoverArt?u=alice&t=signed", server.url));
    let response = http.send(request).await.unwrap();

    assert!(response.status().is_success());
    assert_one_request_without(&other.requests(), "signed");
}

#[tokio::test]
async fn endless_redirects_between_two_hosts_stop() {
    let first_url = std::sync::Arc::new(std::sync::OnceLock::<String>::new());
    let back = std::sync::Arc::clone(&first_url);
    let other = MockServer::start(move |_| Reply::redirect(302, back.get().unwrap().clone())).await;
    let server = redirecting_to(302, other.url_on_other_host()).await;
    first_url.set(server.url.clone()).unwrap();

    let error = JellyfinClient::new()
        .get_json(&config(&server.url), "MusicGenres", &[])
        .await
        .unwrap_err();

    assert!(matches!(error, ProviderError::Network(_)), "{error:?}");
    assert!(server.requests().len() <= 12);
}

fn stream(url: String) -> ResolvedStream {
    ResolvedStream {
        url,
        headers: vec![("X-Emby-Token".to_string(), TOKEN.to_string())],
        ..Default::default()
    }
}

#[tokio::test]
async fn a_stream_that_moved_to_another_host_loses_the_token() {
    let other = MockServer::start(|_| Reply::ok("audio")).await;
    let server = redirecting_to(302, other.url_on_other_host()).await;

    let settled = settle_stream_redirects(stream(format!("{}/song.flac", server.url))).await;

    assert_eq!(
        settled.url,
        format!("{}/song.flac", other.url_on_other_host())
    );
    assert!(settled.headers.is_empty(), "{:?}", settled.headers);
    assert_one_request_without(&other.requests(), TOKEN);
}

#[tokio::test]
async fn a_stream_that_moved_on_the_same_host_keeps_the_token() {
    let secure = MockServer::start(|_| Reply::ok("audio")).await;
    let server = redirecting_to(301, secure.url.clone()).await;
    let original = stream(format!("{}/music/song.flac", server.url));

    let settled = settle_stream_redirects(original.clone()).await;

    assert_eq!(settled.url, format!("{}/music/song.flac", secure.url));
    assert_eq!(settled.headers, original.headers);
}

/// The player then reports the failure itself, as it does for any other stream.
#[tokio::test]
async fn a_stream_of_an_unreachable_server_stays_as_it_was() {
    let original = stream("http://127.0.0.1:9/song.flac".to_string());

    assert_eq!(settle_stream_redirects(original.clone()).await, original);
}

#[tokio::test]
async fn a_stream_without_extra_headers_is_not_requested_twice() {
    let server = MockServer::start(|_| Reply::ok("audio")).await;
    let plain = ResolvedStream {
        url: format!("{}/song.flac", server.url),
        ..Default::default()
    };

    assert_eq!(settle_stream_redirects(plain.clone()).await, plain);
    assert!(server.requests().is_empty());
}

#[test]
fn a_host_is_the_same_on_http_and_https_and_on_any_port() {
    let same = |a: &str, b: &str| {
        is_same_host(
            &reqwest::Url::parse(a).unwrap(),
            &reqwest::Url::parse(b).unwrap(),
        )
    };

    assert!(same("http://music.example/a", "https://music.example/b"));
    assert!(same(
        "http://192.168.1.5:8096/",
        "https://192.168.1.5:8920/"
    ));
    assert!(same("http://Music.example/", "https://music.EXAMPLE./"));
    assert!(same("http://[fd00::5]:8096/", "https://[fd00::5]/"));
    assert!(!same("http://music.example/", "http://cdn.music.example/"));
    assert!(!same("http://music.example/", "http://music.example.org/"));
    assert!(!same("http://192.168.1.5/", "http://192.168.1.6/"));
}
