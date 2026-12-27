//! Release covers of songs from YouTube, against a local stand-in for the stores.

use metadata::{CoverArtArchiveClient, ReleaseCover};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const NOTHING: &str = r#"{"results":[],"data":[]}"#;
const DEEZER_LIMIT: &str =
    r#"{"error":{"type":"Exception","message":"Quota limit exceeded","code":4}}"#;
const ITUNES_HIT: &str = r#"{"results":[{"trackName":"ドゥーマー","artistName":"東京真中","collectionName":"ドゥーマー - Single","trackTimeMillis":157000,"artworkUrl100":"https://cdn.example/a/100x100bb.jpg"}]}"#;
const DEEZER_HIT: &str = r#"{"data":[{"title":"ドゥーマー","duration":157,"artist":{"name":"東京真中"},"album":{"title":"ドゥーマー","cover_xl":"http://cdn.example/d/1000.jpg","cover_medium":"http://cdn.example/d/250.jpg"}}]}"#;

/// Answers each request with the body `respond` picks from it. None closes the connection.
async fn client(tag: &str, respond: fn(&str) -> Option<&'static str>) -> CoverArtArchiveClient {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let read = stream.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..read]).to_string();
                let Some(body) = respond(&request) else {
                    return;
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all((head + body).as_bytes()).await;
            });
        }
    });
    let dir = std::env::temp_dir().join(format!("auralune_test_release_cover_{tag}"));
    CoverArtArchiveClient::with_search_base_urls(dir, &base, &base)
}

async fn look_up(client: &CoverArtArchiveClient) -> ReleaseCover {
    client
        .find_release_cover("ドゥーマー feat. 重音テト", "東京真中", 157_394)
        .await
}

#[tokio::test]
async fn a_japanese_song_is_asked_for_in_the_japanese_store() {
    let client = client("japan", |request| {
        let japanese = request.contains("country=JP") && request.contains("accept-language: ja");
        Some(if japanese { ITUNES_HIT } else { NOTHING })
    })
    .await;

    let expected = ReleaseCover::Found {
        full_url: "https://cdn.example/a/1200x1200bb.jpg".to_string(),
        thumbnail_url: "https://cdn.example/a/300x300bb.jpg".to_string(),
    };
    assert_eq!(look_up(&client).await, expected);
}

#[tokio::test]
async fn one_store_is_enough_when_the_other_is_silent() {
    let client = client("deezer", |request| {
        request.contains("/search/track").then_some(DEEZER_HIT)
    })
    .await;

    let expected = ReleaseCover::Found {
        full_url: "https://cdn.example/d/1000.jpg".to_string(),
        thumbnail_url: "https://cdn.example/d/250.jpg".to_string(),
    };
    assert_eq!(look_up(&client).await, expected);
}

#[tokio::test]
async fn only_two_answers_say_that_there_is_no_cover() {
    let empty = client("empty", |_| Some(NOTHING)).await;
    assert_eq!(look_up(&empty).await, ReleaseCover::NotFound);

    let one_silent = client("silent", |request| {
        request.contains("/search/track").then_some(NOTHING)
    })
    .await;
    assert_eq!(look_up(&one_silent).await, ReleaseCover::Unanswered);

    let over_limit = client("limit", |request| {
        let deezer = request.contains("/search/track");
        Some(if deezer { DEEZER_LIMIT } else { NOTHING })
    })
    .await;
    assert_eq!(look_up(&over_limit).await, ReleaseCover::Unanswered);
}
