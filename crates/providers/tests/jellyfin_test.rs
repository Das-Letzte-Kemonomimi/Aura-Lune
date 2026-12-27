mod common;

use common::{MockServer, Reply};
use providers::ProviderError;
use providers::jellyfin::{JellyfinClient, JellyfinConfig, JellyfinProvider};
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
    let (user_id, token) = JellyfinProvider::authenticate(&base_url, "alice", "secret", "device-1")
        .await
        .unwrap();
    assert_eq!(user_id, "user-42");
    assert_eq!(token, "jf-token-123");

    let provider = JellyfinProvider::new(JellyfinConfig {
        server_url: base_url.clone(),
        username: "alice".to_string(),
        user_id,
        access_token: token,
        device_id: "device-1".to_string(),
    });
    assert!(matches!(
        provider.auth_status(),
        ProviderAuthStatus::SignedIn { .. }
    ));

    let results = provider
        .search("Opening", None, 10, None)
        .await
        .unwrap()
        .items;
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

async fn server_replying(status: u16, body: &'static str) -> MockServer {
    MockServer::start(move |_| Reply::new(status, body)).await
}

async fn sign_in(server_url: &str) -> Result<(String, String), ProviderError> {
    JellyfinProvider::authenticate(server_url, "alice", "secret", "device-1").await
}

fn signed_in(server_url: &str) -> JellyfinConfig {
    JellyfinConfig {
        server_url: server_url.to_string(),
        username: "alice".to_string(),
        user_id: "user-42".to_string(),
        access_token: "jf-token-123".to_string(),
        device_id: String::new(),
    }
}

#[tokio::test]
async fn sign_in_refuses_empty_credentials_without_a_request() {
    let server = server_replying(200, "{}").await;
    for (user, password) in [("", "secret"), ("   ", "secret"), ("alice", "")] {
        let err = JellyfinProvider::authenticate(&server.url, user, password, "device-1")
            .await
            .unwrap_err();
        assert!(matches!(err, ProviderError::Validation(_)), "{err:?}");
    }
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn sign_in_refuses_an_invalid_address() {
    for address in ["", "not a url", "ftp://nas", "http://user:pass@host"] {
        let err = sign_in(address).await.unwrap_err();
        assert!(
            matches!(err, ProviderError::Validation(_)),
            "{address}: {err:?}"
        );
    }
}

#[tokio::test]
async fn rejected_credentials_are_an_auth_error() {
    for status in [401, 403] {
        let server = server_replying(status, "{}").await;
        let err = sign_in(&server.url).await.unwrap_err();
        assert!(matches!(err, ProviderError::Auth(_)), "{status}: {err:?}");
    }
}

#[tokio::test]
async fn a_failing_server_is_a_network_error() {
    let server = server_replying(500, "{}").await;
    let err = sign_in(&server.url).await.unwrap_err();
    assert!(matches!(err, ProviderError::Network(_)), "{err:?}");
}

#[tokio::test]
async fn a_reply_that_is_not_json_is_a_network_error() {
    let server = server_replying(200, "<html>a proxy login page</html>").await;
    let err = sign_in(&server.url).await.unwrap_err();
    assert!(matches!(err, ProviderError::Network(_)), "{err:?}");
}

#[tokio::test]
async fn a_sign_in_reply_without_token_or_user_is_an_auth_error() {
    for body in [
        r#"{"User":{"Id":"user-42"}}"#,
        r#"{"AccessToken":" ","User":{"Id":"user-42"}}"#,
        r#"{"AccessToken":"jf-token-123"}"#,
        r#"{"AccessToken":"jf-token-123","User":{"Id":""}}"#,
    ] {
        let server = server_replying(200, body).await;
        let err = sign_in(&server.url).await.unwrap_err();
        assert!(matches!(err, ProviderError::Auth(_)), "{body}: {err:?}");
    }
}

#[tokio::test]
async fn an_expired_session_asks_to_sign_in_again() {
    let client = JellyfinClient::new();
    for status in [401, 403] {
        let server = server_replying(status, "{}").await;
        let config = signed_in(&server.url);
        let read = client.get_json(&config, "Items", &[]).await.unwrap_err();
        let write = client
            .send_write(&config, reqwest::Method::POST, "Playlists", &[], None)
            .await
            .unwrap_err();
        for err in [read, write] {
            assert!(
                matches!(&err, ProviderError::Auth(m) if m.contains("Sign in again")),
                "{status}: {err:?}"
            );
        }
    }
}

#[tokio::test]
async fn a_stored_server_url_is_checked_before_the_token_is_sent() {
    let server = server_replying(200, "{}").await;
    let with_password = server.url.replace("http://", "http://user:pass@");
    let client = JellyfinClient::new();
    for address in ["ftp://nas", with_password.as_str()] {
        let err = client
            .get_json(&signed_in(address), "Items", &[])
            .await
            .unwrap_err();
        assert!(
            matches!(err, ProviderError::Validation(_)),
            "{address}: {err:?}"
        );
    }
    assert!(server.requests().is_empty());

    // A signed-out user still hears that nothing is set up, not that the address is wrong.
    let err = client
        .require_configured(&JellyfinConfig::default())
        .unwrap_err();
    assert!(
        matches!(&err, ProviderError::Auth(m) if m.contains("not configured")),
        "{err:?}"
    );
}

#[test]
fn lan_http_servers_keep_working() {
    let client = JellyfinClient::new();
    for (address, expected) in [
        (
            "http://192.168.1.50:8096/",
            "http://192.168.1.50:8096/Items/x?static=true",
        ),
        (
            "http://localhost:8096",
            "http://localhost:8096/Items/x?static=true",
        ),
        (
            "https://host/jellyfin/",
            "https://host/jellyfin/Items/x?static=true",
        ),
    ] {
        let url = client
            .build_url(&signed_in(address), "Items/x", &[("static", "true")])
            .unwrap();
        assert_eq!(url, expected);
    }
}

#[tokio::test]
async fn a_token_keeps_the_device_id_it_was_made_with() {
    let server = server_replying(200, "{}").await;
    let client = JellyfinClient::new();
    let older = signed_in(&server.url);
    let newer = JellyfinConfig {
        device_id: "auralune-1234".to_string(),
        ..older.clone()
    };
    for config in [older, newer] {
        client.get_json(&config, "Items", &[]).await.unwrap();
    }
    let requests = server.requests();
    for (request, id) in requests.iter().zip(["auralune-desktop", "auralune-1234"]) {
        let sent = request.header("authorization").unwrap();
        assert!(sent.contains(&format!(r#"DeviceId="{id}""#)), "{sent}");
    }
}
