use providers::model::{CatalogItemKind, ProviderAuthStatus};
use providers::provider::MusicProvider;
use providers::subsonic::client::compute_auth_token;
use providers::subsonic::parser::{
    parse_collection, parse_genres_to_categories, parse_search3, subsonic_response,
};
use providers::{NavidromeConfig, NavidromeProvider, ProviderError};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[test]
fn subsonic_md5_token_matches_spec_vector() {
    // md5("sesamec1f2g3")
    let token = compute_auth_token("sesame", "c1f2g3");
    assert_eq!(token, "594ac2bb151cc183d2cacabcb2fbab7f");
}

#[test]
fn subsonic_error_codes_map_to_auth_and_not_found() {
    let auth_err = json!({
        "subsonic-response": {
            "status": "failed",
            "error": { "code": 40, "message": "Wrong username or password." }
        }
    });
    assert!(matches!(
        subsonic_response(auth_err),
        Err(ProviderError::Auth(_))
    ));

    let missing_err = json!({
        "subsonic-response": {
            "status": "failed",
            "error": { "code": 70, "message": "The requested data was not found." }
        }
    });
    assert!(matches!(
        subsonic_response(missing_err),
        Err(ProviderError::NotFound(_))
    ));
}

#[test]
fn parses_search3_genres_and_album_detail() {
    let search_json = json!({
        "subsonic-response": {
            "status": "ok",
            "searchResult3": {
                "song": [{
                    "id": "tr-1",
                    "title": "Snowfall",
                    "artist": "Hoshimachi",
                    "album": "Winter EP",
                    "duration": 215,
                    "coverArt": "al-1"
                }],
                "album": [{
                    "id": "al-1",
                    "name": "Winter EP",
                    "artist": "Hoshimachi",
                    "coverArt": "al-1"
                }]
            }
        }
    });

    let mut tracks_only = parse_search3(&subsonic_response(search_json).unwrap());
    tracks_only.retain(|item| item.kind == CatalogItemKind::Track);
    assert_eq!(tracks_only.len(), 1);
    assert_eq!(tracks_only[0].duration_ms, Some(215_000));
    let expected = format!("{}/navidrome/al-1", providers::PROVIDER_COVER_URL_PREFIX);
    assert_eq!(tracks_only[0].cover_url.as_deref(), Some(expected.as_str()));

    let genres_json = json!({
        "subsonic-response": {
            "status": "ok",
            "genres": {
                "genre": [
                    { "value": "J-Pop", "songCount": 24 },
                    { "value": "Ambient", "songCount": 12 }
                ]
            }
        }
    });
    let cats = parse_genres_to_categories(&subsonic_response(genres_json).unwrap());
    assert!(cats.iter().any(|c| c.id == "__shelf:newest"));
    assert!(cats.iter().any(|c| c.title == "J-Pop"));

    let album_json = json!({
        "subsonic-response": {
            "status": "ok",
            "album": {
                "id": "al-1",
                "name": "Winter EP",
                "artist": "Hoshimachi",
                "coverArt": "al-1",
                "song": [{ "id": "tr-1", "title": "Snowfall", "artist": "Hoshimachi", "duration": 215 }]
            }
        }
    });
    let root = subsonic_response(album_json).unwrap();
    let album = &root["album"];
    let detail = parse_collection(CatalogItemKind::Album, album, &album["song"]).unwrap();
    assert_eq!(detail.tracks.len(), 1);
    assert_eq!(detail.tracks[0].id, "tr-1");
}

#[tokio::test]
async fn navidrome_provider_pings_and_searches_local_mock_server() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();

    let server = tokio::spawn(async move {
        for _ in 0..2 {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let n = socket.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let body = if req.contains("ping.view") {
                r#"{"subsonic-response":{"status":"ok","version":"1.16.1"}}"#
            } else {
                r#"{"subsonic-response":{"status":"ok","searchResult3":{"song":[{"id":"s1","title":"Mock Song","artist":"Mock Artist","duration":180}]}}}"#
            };
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = socket.write_all(resp.as_bytes()).await;
        }
    });

    let provider = NavidromeProvider::new(NavidromeConfig {
        server_url: format!("http://{addr}"),
        username: "alice".to_string(),
        password: "secret".to_string(),
    });
    assert!(matches!(
        provider.auth_status(),
        ProviderAuthStatus::SignedIn { .. }
    ));
    provider.verify_connection().await.unwrap();
    let items = provider
        .search("mock", Some(CatalogItemKind::Track), 10, None)
        .await
        .unwrap()
        .items;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].title, "Mock Song");
    let stream = provider
        .resolve_stream(CatalogItemKind::Track, "s1")
        .await
        .unwrap();
    assert!(stream.url.contains("/rest/stream.view"));
    assert!(stream.url.contains("id=s1"));
    server.abort();
}
