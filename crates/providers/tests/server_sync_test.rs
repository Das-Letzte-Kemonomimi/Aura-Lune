//! Write-back to Navidrome and Jellyfin, checked against a local mock server that records
//! every request. No real server is ever contacted.

use providers::jellyfin::{JellyfinConfig, JellyfinProvider};
use providers::model::CatalogItemKind;
use providers::provider::MusicProvider;
use providers::subsonic::{NavidromeConfig, NavidromeProvider};
use providers::{ProviderError, ServerPlaylist};
use serde_json::json;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Debug, Clone)]
struct Request {
    method: String,
    target: String,
    body: String,
}

type Log = Arc<Mutex<Vec<Request>>>;

/// A reply that makes the mock answer `503 Service Unavailable`.
const BUSY: &str = "busy";

/// Serves `reply(method, target)` as JSON; an empty reply becomes `204 No Content`.
async fn mock_server(reply: fn(&str, &str) -> String) -> (String, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let log: Log = Arc::default();
    let seen = Arc::clone(&log);
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let mut data = Vec::new();
                let mut chunk = [0_u8; 4096];
                let (head, mut body) = loop {
                    let n = stream.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    data.extend_from_slice(&chunk[..n]);
                    if let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&data[..at]).into_owned();
                        break (head, data[at + 4..].to_vec());
                    }
                };
                let length = head
                    .lines()
                    .filter_map(|l| l.split_once(':'))
                    .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
                    .and_then(|(_, value)| value.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                while body.len() < length {
                    let n = stream.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    body.extend_from_slice(&chunk[..n]);
                }
                let mut parts = head.split_whitespace();
                let method = parts.next().unwrap_or("").to_string();
                let target = parts.next().unwrap_or("/").to_string();
                let json = reply(&method, &target);
                seen.lock().unwrap().push(Request {
                    method,
                    target,
                    body: String::from_utf8_lossy(&body).into_owned(),
                });
                let response = if json == BUSY {
                    "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                } else if json.is_empty() {
                    "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".to_string()
                } else {
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json}",
                        json.len()
                    )
                };
                let _ = stream.write_all(response.as_bytes()).await;
            });
        }
    });
    (base, log)
}

/// The requests sent so far, with the per-request Subsonic sign-in parameters left out.
fn sent(log: &Log) -> Vec<String> {
    let requests = std::mem::take(&mut *log.lock().unwrap());
    requests
        .into_iter()
        .map(|r| {
            let (path, query) = r.target.split_once('?').unwrap_or((&r.target, ""));
            let query: Vec<&str> = query
                .split('&')
                .filter(|p| {
                    !["u=", "t=", "s=", "v=", "c=", "f="]
                        .iter()
                        .any(|auth| p.starts_with(auth))
                        && !p.is_empty()
                })
                .collect();
            let mut line = format!("{} {path}", r.method);
            if !query.is_empty() {
                line = format!("{line}?{}", query.join("&"));
            }
            if !r.body.is_empty() {
                line = format!("{line} {}", r.body);
            }
            line
        })
        .collect()
}

fn subsonic_reply(_method: &str, target: &str) -> String {
    if target.contains("id=busy") {
        return BUSY.to_string();
    }
    let body = if target.starts_with("/rest/getSong.view") {
        json!({ "song": { "id": "s-1", "starred": "2026-01-01T00:00:00Z", "userRating": 4 } })
    } else if target.starts_with("/rest/getPlaylists.view") {
        json!({ "playlists": { "playlist": [
            { "id": "p-1", "name": "Mine", "owner": "Alice", "songCount": 2 },
            { "id": "p-2", "name": "Someone else's", "owner": "bob" },
            { "id": "p-3", "name": "Smart", "owner": "alice", "readonly": true }
        ] } })
    } else if target.starts_with("/rest/getPlaylist.view") {
        json!({ "playlist": { "id": "p-1", "entry": [ { "id": "s-1" }, { "id": "s-2" } ] } })
    } else if target.contains("id=forbidden") {
        return json!({ "subsonic-response": {
            "status": "failed",
            "error": { "code": 50, "message": "User is not authorized" }
        } })
        .to_string();
    } else {
        json!({})
    };
    let mut response = body;
    response["status"] = json!("ok");
    json!({ "subsonic-response": response }).to_string()
}

async fn navidrome() -> (NavidromeProvider, Log) {
    let (base, log) = mock_server(subsonic_reply).await;
    let provider = NavidromeProvider::new(NavidromeConfig {
        server_url: base,
        username: "alice".to_string(),
        password: "secret".to_string(),
    });
    (provider, log)
}

fn ids(values: &[&str]) -> Vec<String> {
    values.iter().map(ToString::to_string).collect()
}

#[tokio::test]
async fn navidrome_sends_plays_favorites_and_ratings() {
    let (provider, log) = navidrome().await;
    let sync = provider.server_sync().expect("Navidrome can sync");

    sync.report_play("s-1", 1_700_000_000).await.unwrap();
    sync.set_favorite("s-1", true).await.unwrap();
    sync.set_favorite("s-1", false).await.unwrap();
    sync.set_rating("s-1", 9).await.unwrap();
    assert_eq!(
        sent(&log),
        [
            "GET /rest/scrobble.view?id=s-1&time=1700000000000&submission=true",
            "GET /rest/star.view?id=s-1",
            "GET /rest/unstar.view?id=s-1",
            "GET /rest/setRating.view?id=s-1&rating=5",
        ]
    );

    let state = sync.track_state("s-1").await.unwrap();
    assert!(state.favorite);
    assert_eq!(state.rating, Some(4));
}

#[tokio::test]
async fn navidrome_edits_playlists() {
    let (provider, log) = navidrome().await;
    let sync = provider.server_sync().unwrap();

    // Only playlists this user may change are offered.
    assert_eq!(
        sync.playlists().await.unwrap(),
        [ServerPlaylist {
            id: "p-1".to_string(),
            name: "Mine".to_string(),
            track_count: 2,
        }]
    );
    sent(&log);

    sync.create_playlist(" New ", &ids(&["s-1", "s-2"]))
        .await
        .unwrap();
    sync.add_to_playlist("p-1", &ids(&["s-3"])).await.unwrap();
    sync.rename_playlist("p-1", "Renamed").await.unwrap();
    sync.remove_from_playlist("p-1", 1, "s-2").await.unwrap();
    sync.delete_playlist("p-1").await.unwrap();
    assert_eq!(
        sent(&log),
        [
            "GET /rest/createPlaylist.view?name=New&songId=s-1&songId=s-2",
            "GET /rest/updatePlaylist.view?playlistId=p-1&songIdToAdd=s-3",
            "GET /rest/updatePlaylist.view?playlistId=p-1&name=Renamed",
            "GET /rest/getPlaylist.view?id=p-1",
            "GET /rest/updatePlaylist.view?playlistId=p-1&songIndexToRemove=1",
            "GET /rest/deletePlaylist.view?id=p-1",
        ]
    );
}

#[tokio::test]
async fn navidrome_refuses_stale_removals_and_reports_server_errors() {
    let (provider, log) = navidrome().await;
    let sync = provider.server_sync().unwrap();

    let stale = sync.remove_from_playlist("p-1", 0, "s-2").await;
    assert!(matches!(stale, Err(ProviderError::Validation(_))));
    assert_eq!(sent(&log), ["GET /rest/getPlaylist.view?id=p-1"]);

    // Subsonic reports failures as HTTP 200.
    let refused = sync.delete_playlist("forbidden").await.unwrap_err();
    assert!(refused.to_string().contains("not authorized"), "{refused}");
}

fn jellyfin_reply(method: &str, target: &str) -> String {
    if target.contains("/busy?") {
        return BUSY.to_string();
    }
    if method == "GET" && target.starts_with("/Playlists/pl-1/Items") {
        // A playlist may hold things the app does not list, such as a music video.
        return json!({ "Items": [
            { "Id": "mv-1", "Type": "MusicVideo", "Name": "Clip", "PlaylistItemId": "entry-0" },
            { "Id": "tr-1", "Type": "Audio", "Name": "One", "PlaylistItemId": "entry-1" },
            { "Id": "tr-1", "Type": "Audio", "Name": "One", "PlaylistItemId": "entry-2" }
        ] })
        .to_string();
    }
    if method == "GET" && target.starts_with("/Users/user-42/Items/pl-1") {
        return json!({ "Id": "pl-1", "Type": "Playlist", "Name": "Mix" }).to_string();
    }
    if method == "GET" && target.starts_with("/Users/user-42/Items/tr-1") {
        return json!({ "Id": "tr-1", "Type": "Audio", "UserData": { "IsFavorite": true } })
            .to_string();
    }
    if method == "GET" && target.starts_with("/Users/user-42/Items?") {
        return json!({ "Items": [ { "Id": "pl-1", "Name": "Mix", "ChildCount": 2 } ] })
            .to_string();
    }
    String::new()
}

async fn jellyfin() -> (JellyfinProvider, Log) {
    let (base, log) = mock_server(jellyfin_reply).await;
    let provider = JellyfinProvider::new(JellyfinConfig {
        server_url: base,
        username: "alice".to_string(),
        user_id: "user-42".to_string(),
        access_token: "token".to_string(),
        ..Default::default()
    });
    (provider, log)
}

#[tokio::test]
async fn jellyfin_sends_plays_and_favorites() {
    let (provider, log) = jellyfin().await;
    let sync = provider.server_sync().expect("Jellyfin can sync");

    sync.report_play("tr-1", 1_700_000_000).await.unwrap();
    sync.set_favorite("tr-1", true).await.unwrap();
    sync.set_favorite("tr-1", false).await.unwrap();
    assert_eq!(
        sent(&log),
        [
            "POST /UserPlayedItems/tr-1?userId=user-42",
            "POST /UserFavoriteItems/tr-1?userId=user-42",
            "DELETE /UserFavoriteItems/tr-1?userId=user-42",
        ]
    );

    let state = sync.track_state("tr-1").await.unwrap();
    assert!(state.favorite);
    assert_eq!(state.rating, None, "Jellyfin has no star ratings");
    assert!(matches!(
        sync.set_rating("tr-1", 3).await,
        Err(ProviderError::Unsupported(_))
    ));
}

#[tokio::test]
async fn jellyfin_edits_playlists() {
    let (provider, log) = jellyfin().await;
    let sync = provider.server_sync().unwrap();

    assert_eq!(sync.playlists().await.unwrap()[0].track_count, 2);
    sent(&log);

    sync.create_playlist("New", &ids(&["tr-1"])).await.unwrap();
    sync.add_to_playlist("pl-1", &ids(&["tr-2", "tr-3"]))
        .await
        .unwrap();
    sync.rename_playlist("pl-1", "Renamed").await.unwrap();
    let requests = sent(&log);
    assert!(
        requests[0].starts_with("POST /Playlists {"),
        "{}",
        requests[0]
    );
    assert!(requests[0].contains(r#""Name":"New""#));
    assert!(requests[0].contains(r#""Ids":["tr-1"]"#));
    assert_eq!(
        requests[1],
        "POST /Playlists/pl-1/Items?ids=tr-2%2Ctr-3&userId=user-42"
    );
    assert_eq!(requests[2], r#"POST /Playlists/pl-1 {"Name":"Renamed"}"#);

    // The second copy of the same track is removed by its own entry ID.
    sync.remove_from_playlist("pl-1", 1, "tr-1").await.unwrap();
    assert_eq!(
        sent(&log),
        [
            "GET /Playlists/pl-1/Items?userId=user-42",
            "DELETE /Playlists/pl-1/Items?entryIds=entry-2",
        ]
    );

    sync.delete_playlist("pl-1").await.unwrap();
    assert_eq!(
        sent(&log),
        ["GET /Users/user-42/Items/pl-1", "DELETE /Items/pl-1"]
    );
}

#[tokio::test]
async fn jellyfin_never_deletes_an_item_that_is_not_a_playlist() {
    let (provider, log) = jellyfin().await;
    let sync = provider.server_sync().unwrap();

    let refused = sync.delete_playlist("tr-1").await;
    assert!(matches!(refused, Err(ProviderError::Validation(_))));
    assert_eq!(sent(&log), ["GET /Users/user-42/Items/tr-1"]);
}

#[tokio::test]
async fn jellyfin_opens_a_playlist_in_playlist_order() {
    let (provider, log) = jellyfin().await;

    let detail = provider
        .get_collection_tracks(CatalogItemKind::Playlist, "pl-1", None)
        .await
        .unwrap();

    // Removal works by position, so the page must list entries as the playlist orders them.
    assert_eq!(detail.tracks.len(), 2);
    assert!(
        sent(&log)
            .iter()
            .any(|r| r == "GET /Playlists/pl-1/Items?userId=user-42")
    );
}

/// A change that may already have happened must not be repeated behind the user's back.
#[tokio::test]
async fn changes_are_sent_exactly_once() {
    let (provider, log) = navidrome().await;
    let failed = provider
        .server_sync()
        .unwrap()
        .set_favorite("busy", true)
        .await;
    assert!(matches!(failed, Err(ProviderError::Network(_))));
    assert_eq!(sent(&log).len(), 1);

    let (provider, log) = jellyfin().await;
    let failed = provider
        .server_sync()
        .unwrap()
        .set_favorite("busy", true)
        .await;
    assert!(matches!(failed, Err(ProviderError::Network(_))));
    assert_eq!(sent(&log).len(), 1);
}

/// Playing a track changes no page the app keeps, so opening the library again asks for nothing.
#[tokio::test]
async fn jellyfin_forgets_the_library_after_favorites_but_not_after_plays() {
    let (base, log) = mock_server(jellyfin_reply).await;
    let config = JellyfinConfig {
        server_url: base,
        username: "alice".to_string(),
        user_id: "user-42".to_string(),
        access_token: "token".to_string(),
        ..Default::default()
    };
    let provider = JellyfinProvider::with_browse_cache(config, None, true);
    let sync = provider.server_sync().unwrap();
    provider.get_user_library().await.unwrap();
    assert!(!sent(&log).is_empty());

    sync.report_play("tr-1", 1_700_000_000).await.unwrap();
    provider.get_user_library().await.unwrap();
    assert_eq!(sent(&log), ["POST /UserPlayedItems/tr-1?userId=user-42"]);

    sync.set_favorite("tr-1", true).await.unwrap();
    provider.get_user_library().await.unwrap();
    assert!(sent(&log).len() > 1);
}
