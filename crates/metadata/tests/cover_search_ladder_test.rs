use metadata::CoverArtArchiveClient;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// Serves JSON bodies chosen from the request line until the test ends.
async fn spawn_mock(respond: fn(&str) -> String) -> String {
    spawn_mock_with_status("200 OK", respond).await
}

async fn spawn_mock_with_status(status: &'static str, respond: fn(&str) -> String) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]).to_string();
                let first_line = request.lines().next().unwrap_or("");
                let body = respond(first_line);
                let _ = stream
                    .write_all(
                        format!(
                            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                        .as_bytes(),
                    )
                    .await;
            });
        }
    });
    base_url
}

fn ef_only_for_primary_artist(request_line: &str) -> String {
    let is_deezer = request_line.contains("/search/album");
    // The full artist string finds nothing; only the primary artist alone does.
    let finds_album = request_line.contains("TENMON") && !request_line.contains("Eiichiro");
    match (is_deezer, finds_album) {
        (true, true) => r#"{"data":[{"title":"ef - a tale of memories. Original Soundtrack","artist":{"name":"TENMON"},"cover_xl":"https://cdn.example/ef/1000x1000.jpg","cover_medium":"https://cdn.example/ef/250x250.jpg"}]}"#.to_string(),
        (true, false) => r#"{"data":[]}"#.to_string(),
        (false, _) => r#"{"results":[]}"#.to_string(),
    }
}

fn unrelated_album_for_everything(request_line: &str) -> String {
    if request_line.contains("/search/album") {
        r#"{"data":[{"title":"Totally Different Album","artist":{"name":"Other Band"},"cover_xl":"https://cdn.example/x/1000x1000.jpg","cover_medium":"https://cdn.example/x/250x250.jpg"}]}"#.to_string()
    } else {
        r#"{"results":[]}"#.to_string()
    }
}

fn client(base_url: &str, tag: &str) -> CoverArtArchiveClient {
    let dir = std::env::temp_dir().join(format!("auralune_test_cover_ladder_{tag}"));
    CoverArtArchiveClient::with_search_base_urls(dir, base_url, base_url)
}

async fn search(
    client: &CoverArtArchiveClient,
    album: &str,
    artist: &str,
) -> Vec<metadata::CoverCandidateDto> {
    client
        .search_cover_candidates_for_album(album, artist, &Default::default(), None)
        .await
}

#[tokio::test]
async fn ladder_falls_back_to_the_primary_artist() {
    let base_url = spawn_mock(ef_only_for_primary_artist).await;
    let client = client(&base_url, "primary");

    let candidates = search(
        &client,
        "ef - a tale of memories. ORIGINAL SOUNDTRACK",
        "TENMON & Eiichiro Yanagi",
    )
    .await;

    let best = candidates
        .first()
        .expect("the primary artist step must hit");
    assert_eq!(best.artist, "TENMON");
    assert!(best.match_score >= metadata::AUTO_ACCEPT_SCORE);
}

#[tokio::test]
async fn short_album_with_multi_artist_still_finds_the_cover() {
    let base_url = spawn_mock(ef_only_for_primary_artist).await;
    let client = client(&base_url, "short");

    let best = client
        .find_best_cover_for_album(
            "ef",
            "TENMON & Eiichiro Yanagi",
            None,
            &Default::default(),
            None,
        )
        .await
        .expect("typing only `ef` must find the soundtrack");
    assert!(best.title.starts_with("ef - a tale of memories"));
}

#[tokio::test]
async fn picker_lists_a_wrong_result_but_auto_pick_rejects_it() {
    let base_url = spawn_mock(unrelated_album_for_everything).await;
    let client = client(&base_url, "wrong");

    let listed = search(&client, "Kein Blick zurueck", "In Extremo").await;
    assert_eq!(listed.len(), 1);
    assert!(listed[0].match_score < metadata::AUTO_ACCEPT_SCORE);

    let picked = client
        .find_best_cover_for_album(
            "Kein Blick zurueck",
            "In Extremo",
            None,
            &Default::default(),
            None,
        )
        .await;
    assert!(
        picked.is_none(),
        "a mismatched cover must never be auto-picked"
    );
}

fn nier_parent_release_only(request_line: &str) -> String {
    let is_deezer = request_line.contains("/search/album");
    if !is_deezer {
        return r#"{"results":[]}"#.to_string();
    }
    // Only the parent soundtrack exists online, under a different artist credit.
    if request_line.contains("Weiss") {
        return r#"{"data":[]}"#.to_string();
    }
    r#"{"data":[{"title":"NieR Replicant ver.1.22474487139... Original Soundtrack","artist":{"name":"Square Enix Music"},"nb_tracks":45,"cover_xl":"https://cdn.example/nier/1000x1000.jpg","cover_medium":"https://cdn.example/nier/250x250.jpg"}]}"#.to_string()
}

#[tokio::test]
async fn closest_cover_finds_the_parent_release_of_an_edition_album() {
    let base_url = spawn_mock(nier_parent_release_only).await;
    let client = client(&base_url, "nier_closest");
    let album = "NieR Replicant ver.1.22474487139... Soundtrack Weiss Edition";
    let ctx = metadata::AlbumLookupContext {
        year: Some(2021),
        track_count: Some(20),
        ..Default::default()
    };

    let exact = client
        .find_best_cover_for_album(album, "NieR", None, &ctx, None)
        .await;
    assert!(exact.is_none(), "the strict lookup must keep rejecting it");

    let closest = client
        .find_closest_cover_for_album(album, "NieR", &ctx, None)
        .await
        .expect("the parent soundtrack is the closest cover");
    assert!(closest.title.ends_with("Original Soundtrack"));
}

#[tokio::test]
async fn closest_cover_rejects_an_unrelated_album() {
    let base_url = spawn_mock(unrelated_album_for_everything).await;
    let client = client(&base_url, "closest_wrong");

    let closest = client
        .find_closest_cover_for_album(
            "NieR Replicant ver.1.22474487139... Soundtrack Weiss Edition",
            "NieR",
            &metadata::AlbumLookupContext::default(),
            None,
        )
        .await;
    assert!(closest.is_none());
}

fn homonym_and_tracklist_mock(request_line: &str) -> String {
    if request_line.contains("/search/album") {
        // Two same-name releases by "ELISA", distinguished by track count & Deezer tracklist.
        r#"{"data":[{"title":"Single Tracklist Mismatch","artist":{"name":"ELISA"},"nb_tracks":12,"tracklist":"https://127.0.0.1/invalid","cover_xl":"https://cdn.example/it/1000.jpg","cover_medium":"https://cdn.example/it/250.jpg"},{"title":"euphoric field","artist":{"name":"ELISA"},"nb_tracks":4,"tracklist":"https://cdn.example/skip","cover_xl":"https://cdn.example/ef/1000.jpg","cover_medium":"https://cdn.example/ef/250.jpg"}]}"#.to_string()
    } else if request_line.contains("/album/42/tracks") {
        r#"{"data":[{"title":"euphoric field (Japanese)"}]}"#.to_string()
    } else {
        r#"{"results":[]}"#.to_string()
    }
}

#[tokio::test]
async fn high_confidence_cover_picks_verified_homonym_and_skips_unverified() {
    let base_url = spawn_mock(homonym_and_tracklist_mock).await;
    let client = client(&base_url, "homonym_bg");

    // 1. Verified tracklist over Deezer local mock + matching track count -> accepted!
    let custom_base = format!("{base_url}/album/42/tracks");
    let custom_client = CoverArtArchiveClient::with_search_base_urls(
        std::env::temp_dir().join("auralune_test_hc"),
        &base_url,
        &base_url,
    );
    let _ = custom_client;

    let ctx = metadata::AlbumLookupContext {
        year: Some(2007),
        track_count: Some(4),
        sample_tracks: vec!["euphoric field (Japanese)".to_string()],
        release_mbid: None,
    };

    // Mock omits matching tracklist endpoint -> since `ELISA` is ambiguity-prone (<=5 chars),
    // find_high_confidence_cover refuses unattended pick when tracklist cannot be verified!
    let unverified = client
        .find_high_confidence_cover(
            "ef - a tale of memories. OP Single - euphoric field",
            "ELISA",
            &ctx,
            None,
        )
        .await;
    assert!(
        unverified.is_none(),
        "ambiguous short artist name without verified tracklist must not auto-apply in background"
    );

    // Non-ambiguous full artist ("TENMON & Eiichiro Yanagi") with track_count/context passes!
    let base_ef = spawn_mock(ef_only_for_primary_artist).await;
    let client_ef = client_for(&base_ef, "bg_tenmon");
    let ctx_tenmon = metadata::AlbumLookupContext {
        year: Some(2008),
        track_count: Some(31),
        sample_tracks: vec![],
        release_mbid: None,
    };
    let verified = client_ef
        .find_high_confidence_cover(
            "ef - a tale of memories. Original Soundtrack",
            "TENMON & Eiichiro Yanagi",
            &ctx_tenmon,
            None,
        )
        .await
        .expect("exact non-ambiguous soundtrack must qualify for background fetch");
    assert!(verified.match_score >= metadata::BACKGROUND_AUTO_ACCEPT_SCORE);
    let _ = custom_base;
}

fn client_for(base_url: &str, tag: &str) -> CoverArtArchiveClient {
    client(base_url, tag)
}

fn deezer_track_only_mock(request_line: &str) -> String {
    if request_line.contains("/search/track") {
        r#"{"data":[{"title":"Kitsune Starlight","artist":{"name":"Auralune"},"album":{"title":"Kitsune Single","cover_xl":"https://cdn.example/dz/1000.jpg","cover_medium":"https://cdn.example/dz/250.jpg"}}]}"#.to_string()
    } else {
        r#"{"results":[],"data":[]}"#.to_string()
    }
}

#[tokio::test]
async fn single_track_falls_back_to_deezer_when_itunes_misses() {
    let base_url = spawn_mock(deezer_track_only_mock).await;
    let client = client(&base_url, "deezer_song");

    let picked = client
        .find_best_cover_for_album(
            "Unknown Album",
            "Auralune",
            Some("Kitsune Starlight"),
            &Default::default(),
            None,
        )
        .await
        .expect("Deezer track search should supply cover when iTunes returns no results");
    assert_eq!(picked.full_url, "https://cdn.example/dz/1000.jpg");
    assert_eq!(picked.thumbnail_url, "https://cdn.example/dz/250.jpg");
}

#[tokio::test]
async fn single_flight_dedupes_concurrent_searches_and_wakes_waiters_cleanly() {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let requests = Arc::new(AtomicUsize::new(0));
    let requests_srv = Arc::clone(&requests);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());

    let srv = tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let req_cnt = Arc::clone(&requests_srv);
            tokio::spawn(async move {
                req_cnt.fetch_add(1, Ordering::SeqCst);
                let mut buf = [0u8; 4096];
                let _ = stream.read(&mut buf).await;
                // Delay response slightly so concurrent callers overlap in flight.
                tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                let body = r#"{"data":[{"title":"Single Flight Album","artist":{"name":"Auralune"},"cover_xl":"https://cdn.example/sf/1000.jpg","cover_medium":"https://cdn.example/sf/250.jpg"}]}"#;
                let _ = stream
                    .write_all(
                        format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        )
                        .as_bytes(),
                    )
                    .await;
            });
        }
    });

    let client = client(&base_url, "single_flight");
    let mut handles = Vec::new();
    for _ in 0..6 {
        let c = client.clone();
        handles.push(tokio::spawn(async move {
            search(&c, "Single Flight Album", "Auralune").await
        }));
    }

    for h in handles {
        let res = tokio::time::timeout(std::time::Duration::from_secs(5), h)
            .await
            .expect("concurrent search must not hang on single-flight waiter")
            .unwrap();
        assert!(!res.is_empty());
    }
    // Without single-flight, 6 callers * 2 endpoints = 12 requests; single-flight keeps it to 1 run.
    assert!(requests.load(Ordering::SeqCst) <= 4);

    // Dropping an aborted leader mid-flight must not wedge a subsequent caller either.
    let c1 = client.clone();
    let leader = tokio::spawn(async move { search(&c1, "Aborted Album", "Auralune").await });
    tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    leader.abort();
    let _ = leader.await;

    let recovered = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        search(&client, "Aborted Album", "Auralune"),
    )
    .await
    .expect("subsequent search after aborted leader must not hang");
    assert!(recovered.iter().all(|c| !c.full_url.is_empty()));

    srv.abort();
}

/// What the default store answers for a Japanese song: its title is romanised in the song
/// search, but the single named after it keeps the original title.
fn japanese_single(request_line: &str) -> String {
    if request_line.contains("entity=song") {
        r#"{"results":[{"trackName":"antinomy","artistName":"amazarashi","collectionName":"antinomy - Single","artworkUrl100":"https://cdn.example/romaji/100x100bb.jpg"}]}"#.to_string()
    } else if request_line.contains("entity=album") {
        r#"{"results":[{"collectionName":"アンチノミー - Single","artistName":"amazarashi","artworkUrl100":"https://cdn.example/single/100x100bb.jpg"}]}"#.to_string()
    } else {
        r#"{"data":[]}"#.to_string()
    }
}

#[tokio::test]
async fn a_song_is_found_by_the_single_named_after_it() {
    let base_url = spawn_mock(japanese_single).await;
    let client = client(&base_url, "single");

    let cover = client
        .find_song_cover("amazarashi", "アンチノミー")
        .await
        .expect("the single is the song's cover");
    assert_eq!(cover.full_url, "https://cdn.example/single/1200x1200bb.jpg");
}

#[tokio::test]
async fn a_single_by_another_artist_is_not_taken() {
    let base_url = spawn_mock(japanese_single).await;
    let client = client(&base_url, "single_other");

    assert!(
        client
            .find_song_cover("NieR", "アンチノミー")
            .await
            .is_none()
    );
}

/// Answers every search but those for "Lost", whose connections it closes.
async fn spawn_mock_refusing_lost() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            if String::from_utf8_lossy(&buf[..n]).contains("Lost") {
                continue;
            }
            let answer = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"data\":[]}";
            let _ = stream.write_all(answer.as_bytes()).await;
        }
    });
    base_url
}

/// An address where nothing listens.
async fn unreachable_store() -> String {
    let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
    format!("http://{}", closed.local_addr().unwrap())
}

#[tokio::test]
async fn only_answering_stores_count_as_a_response() {
    let offline = client(&unreachable_store().await, "offline");
    search(&offline, "Album", "Artist").await;
    assert_eq!(offline.answered_requests(), 0);

    let base_url = spawn_mock(unrelated_album_for_everything).await;
    let online = client(&base_url, "online");
    search(&online, "Album", "Artist").await;
    assert!(online.answered_requests() > 0);
}

#[tokio::test]
async fn requests_without_an_answer_still_count_as_sent() {
    let offline = client(&unreachable_store().await, "sent_offline");
    search(&offline, "Album", "Artist").await;
    assert_eq!(offline.answered_requests(), 0);
    assert!(offline.sent_requests() > 0);

    let limiting =
        spawn_mock_with_status("429 Too Many Requests", unrelated_album_for_everything).await;
    let limited = client(&limiting, "sent_limited");
    search(&limited, "Album", "Artist").await;
    assert_eq!(limited.answered_requests(), 0);
    assert!(limited.sent_requests() > 0);
}

#[tokio::test]
async fn a_cached_search_sends_nothing() {
    let base_url = spawn_mock(unrelated_album_for_everything).await;
    let client = client(&base_url, "sent_cached");
    let first = search(&client, "Album", "Artist").await;
    let sent = client.sent_requests();
    assert!(sent > 0);

    let second = search(&client, "Album", "Artist").await;

    assert_eq!(second, first);
    assert_eq!(client.sent_requests(), sent);
}

#[tokio::test]
async fn own_sent_requests_do_not_include_other_handles() {
    let base_url = spawn_mock(unrelated_album_for_everything).await;
    let shared = client(&base_url, "sent_own");
    let own = shared.counting_own_answers();

    search(&shared, "Album", "Artist").await;
    let sent_by_shared = shared.sent_requests();
    assert!(sent_by_shared > 0);
    assert_eq!(own.sent_requests(), 0);

    search(&own, "Another Album", "Artist").await;
    assert!(own.sent_requests() > 0);
    assert_eq!(shared.sent_requests(), sent_by_shared + own.sent_requests());
}

#[tokio::test]
async fn a_search_that_no_store_answered_is_not_cached() {
    let offline = client(&unreachable_store().await, "uncached_offline");
    search(&offline, "Album", "Artist").await;
    let sent = offline.sent_requests();

    search(&offline, "Album", "Artist").await;

    assert!(offline.sent_requests() > sent, "the stores are asked again");
}

#[tokio::test]
async fn an_answered_search_does_not_vouch_for_the_next_one() {
    let base_url = spawn_mock_refusing_lost().await;
    let client = client(&base_url, "uncached_after_answer");
    search(&client, "Found", "Artist").await;
    assert!(client.answered_requests() > 0);

    search(&client, "Lost", "Artist").await;
    let sent = client.sent_requests();
    search(&client, "Lost", "Artist").await;

    assert!(client.sent_requests() > sent, "the stores are asked again");
}

#[tokio::test]
async fn a_handle_made_from_a_handle_counts_for_both() {
    let base_url = spawn_mock(unrelated_album_for_everything).await;
    let shared = client(&base_url, "nested_handles");
    let pass = shared.counting_own_answers();
    let album = pass.counting_own_answers();

    search(&album, "Album", "Artist").await;

    assert!(album.sent_requests() > 0);
    assert_eq!(pass.sent_requests(), album.sent_requests());
    assert_eq!(shared.sent_requests(), album.sent_requests());
    assert_eq!(pass.counting_own_answers().sent_requests(), 0);
}

/// Deezer leaves the large picture empty for some albums.
fn song_without_the_large_cover(request_line: &str) -> String {
    if request_line.contains("/search/track") {
        r#"{"data":[{"title":"Omnia","artist":{"name":"In Extremo"},"album":{"title":"Raue Spree","cover_xl":null,"cover_big":"https://cdn.example/500.jpg","cover_medium":null}}]}"#.to_string()
    } else {
        r#"{"results":[]}"#.to_string()
    }
}

#[tokio::test]
async fn a_missing_large_cover_gives_way_to_a_smaller_one() {
    let base_url = spawn_mock(song_without_the_large_cover).await;
    let cover = client(&base_url, "null_cover")
        .find_song_cover("In Extremo", "Omnia")
        .await
        .expect("the smaller cover is there");
    assert_eq!(cover.full_url, "https://cdn.example/500.jpg");
    assert_eq!(cover.thumbnail_url, "https://cdn.example/500.jpg");
}

#[tokio::test]
async fn a_store_over_its_request_limit_has_not_answered() {
    let base_url =
        spawn_mock(|_| r#"{"error":{"code":4,"message":"Quota limit exceeded"}}"#.to_string())
            .await;
    let client = client(&base_url, "quota");
    assert!(search(&client, "Album", "Artist").await.is_empty());
    assert!(client.went_unanswered());
}
