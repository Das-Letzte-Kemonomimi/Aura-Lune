//! Song credits from MusicBrainz relationships, against a local server.
//! The JSON mirrors the shapes of the real `ws/2` responses.

use domain::credits::{ConnectionKind, SongRole};
use metadata::MusicBrainzClient;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Requests = Arc<Mutex<Vec<(String, Instant)>>>;

/// Answers each request with the next response, and records the request paths.
fn serve(responses: Vec<(u16, Value)>) -> (String, Requests) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let requests: Requests = Arc::default();
    let log = requests.clone();
    std::thread::spawn(move || {
        for (status, body) in responses {
            let Ok((mut stream, _)) = listener.accept() else {
                return;
            };
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let request = String::from_utf8_lossy(&buf[..n]);
            let path = request.split_whitespace().nth(1).unwrap_or_default();
            log.lock().unwrap().push((path.to_string(), Instant::now()));
            let body = body.to_string();
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    (base, requests)
}

fn credit(name: &str) -> Value {
    json!([{ "name": name, "joinphrase": "" }])
}

fn search_results() -> Value {
    json!({ "recordings": [
        { "id": "wrong-artist", "score": 100, "title": "Stronger", "length": 312_000,
          "artist-credit": credit("Britney Spears"), "releases": [{}, {}, {}] },
        { "id": "bootleg", "score": 100, "title": "Stronger", "length": 190_000,
          "artist-credit": credit("Kanye West"), "releases": [{}, {}, {}, {}] },
        { "id": "album-cut", "score": 90, "title": "Stronger", "length": 312_500,
          "artist-credit": credit("Kanye West"), "releases": [{}, {}] },
    ]})
}

fn artist_rel(kind: &str, name: &str, attributes: &[&str]) -> Value {
    json!({ "type": kind, "target-type": "artist", "direction": "backward",
            "attributes": attributes, "artist": { "name": name } })
}

fn recording_rel(kind: &str, direction: &str, title: &str, artist: &str) -> Value {
    json!({ "type": kind, "target-type": "recording", "direction": direction, "attributes": [],
            "recording": { "title": title, "artist-credit": credit(artist) } })
}

fn recording_lookup() -> Value {
    json!({
        "id": "album-cut",
        "title": "Stronger",
        "artist-credit": credit("Kanye West"),
        "relations": [
            artist_rel("mix", "Manny Marroquin", &[]),
            artist_rel("producer", "Ye", &[]),
            artist_rel("producer", "Mike Dean", &["co"]),
            artist_rel("producer", "Mike Dean", &["additional"]),
            artist_rel("instrument", "Mike Dean", &["guitar", "keyboard"]),
            artist_rel("instrument", "Mike Dean", &["keyboard"]),
            artist_rel("photography", "Somebody", &[]),
            recording_rel("samples material", "forward", "Harder, Better, Faster, Stronger", "Daft Punk"),
            recording_rel("samples material", "backward", "Stronger Squared", "Unkle Adams"),
            recording_rel("remix", "backward", "Stronger (club mix)", "DJ Somebody"),
            recording_rel("music video", "forward", "Stronger", "Kanye West"),
            { "type": "performance", "target-type": "work", "direction": "forward",
              "attributes": ["cover"],
              "work": { "id": "work-1", "title": "Stronger", "relations": [
                  artist_rel("writer", "Edwin Birdsong", &[]),
                  artist_rel("composer", "Thomas Bangalter", &[]),
                  { "type": "based on", "target-type": "work", "direction": "backward" },
              ]}},
        ]
    })
}

fn work_recordings() -> Value {
    json!({ "recording-count": 4, "recordings": [
        { "title": "Stronger", "artist-credit": credit("Kanye West") },
        { "title": "Stronger", "artist-credit": credit("The Covering Band") },
        { "title": "Stronger (live)", "artist-credit": credit("The Covering Band") },
        { "title": "Stronger", "artist-credit": credit("Second Singer") },
    ]})
}

#[tokio::test]
async fn reads_people_connections_and_other_versions() {
    let (base, requests) = serve(vec![
        (200, search_results()),
        (200, recording_lookup()),
        (200, work_recordings()),
    ]);
    let credits = MusicBrainzClient::with_base_url(base)
        .song_credits("Stronger (Remastered)", "Kanye West", Some(312_000))
        .await
        .unwrap();

    assert_eq!(credits.recording_id.as_deref(), Some("album-cut"));
    assert!(credits.is_cover);

    let people: Vec<(SongRole, &str)> = credits
        .people
        .iter()
        .map(|p| (p.role, p.name.as_str()))
        .collect();
    assert_eq!(
        people,
        vec![
            (SongRole::Writer, "Edwin Birdsong"),
            (SongRole::Composer, "Thomas Bangalter"),
            (SongRole::Producer, "Ye"),
            (SongRole::Producer, "Mike Dean"),
            (SongRole::Performer, "Mike Dean"),
            (SongRole::Mixer, "Manny Marroquin"),
        ]
    );
    assert_eq!(credits.people[4].details, vec!["guitar", "keyboard"]);

    let connections: Vec<(ConnectionKind, &str)> = credits
        .connections
        .iter()
        .map(|c| (c.kind, c.artist.as_str()))
        .collect();
    assert_eq!(
        connections,
        vec![
            (ConnectionKind::Samples, "Daft Punk"),
            (ConnectionKind::SampledBy, "Unkle Adams"),
            (ConnectionKind::RemixedBy, "DJ Somebody"),
            (ConnectionKind::OtherVersion, "The Covering Band"),
            (ConnectionKind::OtherVersion, "Second Singer"),
        ]
    );

    let requests = requests.lock().unwrap();
    assert!(requests[0].0.starts_with("/recording/?query="));
    assert!(requests[1].0.starts_with("/recording/album-cut?inc="));
    assert!(requests[2].0.starts_with("/recording?work=work-1&"));
    // MusicBrainz allows one request per second.
    for pair in requests.windows(2) {
        assert!(pair[1].1.duration_since(pair[0].1) >= Duration::from_millis(1000));
    }
}

#[tokio::test]
async fn a_song_nobody_added_gives_empty_credits() {
    let (base, requests) = serve(vec![(200, json!({ "recordings": [] }))]);
    let credits = MusicBrainzClient::with_base_url(base)
        .song_credits("Home Demo", "My Band", None)
        .await
        .unwrap();
    assert_eq!(credits.recording_id, None);
    assert!(credits.people.is_empty() && credits.connections.is_empty());
    assert_eq!(requests.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn untagged_songs_are_not_sent_anywhere() {
    let (base, requests) = serve(vec![]);
    let client = MusicBrainzClient::with_base_url(base);
    for (title, artist) in [("", "Somebody"), ("Track 01", "Unknown Artist")] {
        let credits = client.song_credits(title, artist, None).await.unwrap();
        assert_eq!(credits.recording_id, None);
    }
    assert!(requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_server_error_is_an_error_not_a_missing_song() {
    let (base, _) = serve(vec![(400, json!({ "error": "bad query" }))]);
    let result = MusicBrainzClient::with_base_url(base)
        .song_credits("Stronger", "Kanye West", None)
        .await;
    assert!(result.is_err());
}

#[tokio::test]
async fn a_retry_waits_for_its_turn_too() {
    let (base, requests) = serve(vec![(503, json!({})), (200, json!({}))]);

    MusicBrainzClient::with_base_url(base)
        .release_matches_sample_tracks("some-release", &["Song".to_string()])
        .await;

    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests[1].1.duration_since(requests[0].1) >= Duration::from_millis(1000));
}
