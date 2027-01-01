use super::*;

#[test]
fn progress_is_paced() {
    let mut pace = ProgressPace::default();
    let start = Instant::now();
    let just_before = PROGRESS_INTERVAL - Duration::from_millis(1);

    assert!(pace.is_due(start), "the first event is always sent");
    assert!(!pace.is_due(start));
    assert!(!pace.is_due(start + just_before));
    assert!(pace.is_due(start + PROGRESS_INTERVAL));
    // Counted from the last event that was sent, not from the ones held back.
    assert!(!pace.is_due(start + PROGRESS_INTERVAL + just_before));
    assert!(pace.is_due(start + PROGRESS_INTERVAL * 2));
}

/// A client whose searches go to `base_url`, and never to a real store.
fn stores_at(base_url: &str) -> CoverArtArchiveClient {
    let dir = std::env::temp_dir().join("auralune_test_background_covers");
    CoverArtArchiveClient::with_search_base_urls(dir, base_url, base_url)
}

async fn unreachable_stores() -> CoverArtArchiveClient {
    let closed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    stores_at(&format!("http://{}", closed.local_addr().unwrap()))
}

/// Stores that answer every search with "nothing found".
async fn search(client: &CoverArtArchiveClient, album: &str, artist: &str) {
    client
        .search_cover_candidates_for_album(album, artist, &Default::default(), None)
        .await;
}

async fn empty_stores() -> CoverArtArchiveClient {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let _ = stream.read(&mut [0u8; 4096]).await;
            let answer = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"data\":[]}";
            let _ = stream.write_all(answer.as_bytes()).await;
        }
    });
    stores_at(&base_url)
}

#[tokio::test]
async fn an_album_no_store_answered_about_is_an_error() {
    let offline = unreachable_stores().await;
    search(&offline, "Album", "Artist").await;
    assert_eq!(miss_status(&offline, "Some Long Album", "Artist"), "error");
    assert_eq!(miss_status(&offline, "Album", "Artist"), "error");

    let online = empty_stores().await;
    search(&online, "Album", "Artist").await;
    assert_ne!(miss_status(&online, "Some Long Album", "Artist"), "error");
}

#[tokio::test]
async fn an_album_that_needed_no_request_is_not_an_error() {
    let stores = unreachable_stores().await;
    assert_ne!(miss_status(&stores, "Some Long Album", "Artist"), "error");
}

#[tokio::test]
async fn a_pass_ends_after_three_unanswered_albums_in_a_row() {
    let idle = unreachable_stores().await;
    let offline = idle.counting_own_answers();
    search(&offline, "Album", "Artist").await;
    let online = empty_stores().await;
    search(&online, "Album", "Artist").await;
    let nothing_sent = offline.counting_own_answers();

    let mut albums = UnansweredAlbums::default();
    assert!(!albums.note(&offline));
    assert!(!albums.note(&offline));
    assert!(!albums.note(&online), "an answer starts the count again");
    assert!(!albums.note(&offline));
    assert!(!albums.note(&offline));
    assert!(!albums.note(&nothing_sent), "says nothing either way");
    assert!(albums.note(&offline));
}
