use providers::jellyfin::{JellyfinConfig, JellyfinProvider};
use providers::model::{CatalogItemKind, ProviderAuthStatus};
use providers::provider::MusicProvider;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

async fn spawn_mock_jellyfin_server() -> (String, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut buf = [0_u8; 4096];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let first_line = req.lines().next().unwrap_or("");
                let target = first_line.split_whitespace().nth(1).unwrap_or("/");

                let body = if target.starts_with("/Users/AuthenticateByName") {
                    json!({
                        "AccessToken": "jf-token-123",
                        "User": { "Id": "user-42", "Name": "alice" }
                    })
                    .to_string()
                } else if target.starts_with("/MusicGenres") {
                    json!({
                        "Items": [
                            { "Id": "g-rock", "Name": "Rock" }
                        ]
                    })
                    .to_string()
                } else if target.starts_with("/Users/user-42/Items/al-1") {
                    json!({
                        "Id": "al-1",
                        "Type": "MusicAlbum",
                        "Name": "Blue Album",
                        "AlbumArtist": "Band",
                        "ImageTags": { "Primary": "tag1" }
                    })
                    .to_string()
                } else if target.starts_with("/Users/user-42/Items") {
                    json!({
                        "Items": [
                            {
                                "Id": "tr-1",
                                "Type": "Audio",
                                "Name": "Opening",
                                "Artists": ["Band"],
                                "Album": "Blue Album",
                                "AlbumId": "al-1",
                                "AlbumPrimaryImageTag": "tag1",
                                "RunTimeTicks": 1_800_000_000_u64
                            }
                        ]
                    })
                    .to_string()
                } else {
                    "{}".to_string()
                };

                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes()).await;
            });
        }
    });
    (format!("http://{addr}"), handle)
}

#[tokio::test]
async fn jellyfin_provider_authenticates_searches_browses_and_resolves_stream() {
    let (base_url, handle) = spawn_mock_jellyfin_server().await;
    let (user_id, token) = JellyfinProvider::authenticate(&base_url, "alice", "secret")
        .await
        .unwrap();
    assert_eq!(user_id, "user-42");
    assert_eq!(token, "jf-token-123");

    let provider = JellyfinProvider::new(JellyfinConfig {
        server_url: base_url.clone(),
        username: "alice".to_string(),
        user_id,
        access_token: token,
    });
    assert!(matches!(
        provider.auth_status(),
        ProviderAuthStatus::SignedIn { .. }
    ));

    let results = provider.search("Opening", None, 10).await.unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].provider_id, "jellyfin");
    assert_eq!(results[0].duration_ms, Some(180_000));
    let expected = format!("{}/jellyfin/al-1", providers::PROVIDER_COVER_URL_PREFIX);
    assert_eq!(results[0].cover_url.as_deref(), Some(expected.as_str()));

    let cats = provider.browse_categories().await.unwrap();
    assert!(
        cats.iter()
            .any(|c| c.section.as_deref() == Some("Discover"))
    );
    assert!(
        cats.iter()
            .any(|c| c.title == "Rock" && c.section.as_deref() == Some("Genres"))
    );

    let stream = provider
        .resolve_stream(CatalogItemKind::Track, "tr-1")
        .await
        .unwrap();
    assert_eq!(
        stream.url,
        format!("{base_url}/Audio/tr-1/stream?static=true")
    );
    assert_eq!(
        stream.headers,
        vec![("X-Emby-Token".to_string(), "jf-token-123".to_string())]
    );

    let detail = provider
        .get_collection_tracks(CatalogItemKind::Album, "al-1", None)
        .await
        .unwrap();
    assert_eq!(detail.title, "Blue Album");
    assert_eq!(detail.tracks.len(), 1);

    handle.abort();
}
