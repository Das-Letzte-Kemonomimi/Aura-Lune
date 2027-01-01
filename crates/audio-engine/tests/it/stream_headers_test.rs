//! Extra headers of a stream carry the token of a music server. They go to the address the host
//! resolved and to no other.

use crate::common::capturing_engine;
use audio_engine::{PlayerEvent, ResolvedSourceUri, write_wav_file};
use domain::queue::QueueItem;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const TOKEN: &str = "jf-token-123";

type Heads = Arc<Mutex<Vec<String>>>;

/// Answers every request with `response` and keeps the request heads. Returns the port.
fn serve(response: Vec<u8>) -> (u16, Heads) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("listener");
    let port = listener.local_addr().expect("address").port();
    let heads = Heads::default();
    let seen = Arc::clone(&heads);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (response, seen) = (response.clone(), Arc::clone(&seen));
            std::thread::spawn(move || answer(stream, &response, &seen));
        }
    });
    (port, heads)
}

fn answer(mut stream: TcpStream, response: &[u8], seen: &Heads) {
    let mut head = Vec::new();
    let mut byte = [0_u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        if stream.read(&mut byte).unwrap_or(0) == 0 {
            return;
        }
        head.push(byte[0]);
    }
    seen.lock()
        .unwrap()
        .push(String::from_utf8_lossy(&head).into_owned());
    let _ = stream.write_all(response);
}

fn wav_response(test: &str) -> Vec<u8> {
    let path = std::env::temp_dir().join(format!(
        "auralune-stream-headers-{test}-{}.wav",
        std::process::id()
    ));
    let samples: Vec<f32> = (0..88_200).map(|i| (i as f32 * 0.03).sin() * 0.3).collect();
    write_wav_file(&path, &samples, 44_100, 2).expect("write tone");
    let wav = std::fs::read(&path).expect("read tone");
    let _ = std::fs::remove_file(&path);
    let mut response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        wav.len()
    )
    .into_bytes();
    response.extend(wav);
    response
}

fn redirect_response(port: u16) -> Vec<u8> {
    format!(
        "HTTP/1.1 302 Found\r\nLocation: http://localhost:{port}/song.wav\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
    .into_bytes()
}

/// Plays the stream on `port` until it is heard or fails; returns the error, if any.
fn play(port: u16, headers: Vec<(String, String)>) -> Option<String> {
    let (engine, _capture) = capturing_engine(0);
    engine.set_stream_uri_resolver(Box::new(move |_| {
        Ok(ResolvedSourceUri {
            headers: headers.clone(),
            ..ResolvedSourceUri::from_uri(format!("http://127.0.0.1:{port}/Audio/tr-1/stream"))
        })
    }));
    engine.restore_queue(
        vec![QueueItem {
            id: "remote".to_string(),
            track_id: None,
            uri: "auralune-provider://jellyfin/track/tr-1".to_string(),
            title: "Remote".to_string(),
            artist: "Test".to_string(),
            album: None,
            duration_ms: 1000,
        }],
        Some(0),
    );
    if let Err(error) = engine.play_index_at(0, None) {
        return Some(error.to_string());
    }
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        for event in engine.poll_events() {
            if let PlayerEvent::Error(message) = event {
                return Some(message);
            }
        }
        if engine
            .position()
            .is_some_and(|at| at >= Duration::from_millis(200))
        {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    panic!("the stream neither played nor failed in time");
}

fn token_header() -> Vec<(String, String)> {
    vec![("X-Emby-Token".to_string(), TOKEN.to_string())]
}

#[test]
fn a_redirect_does_not_take_the_token_to_another_host() {
    let (other, other_heads) = serve(wav_response("redirected"));
    let (server, server_heads) = serve(redirect_response(other));

    let error = play(server, token_header()).unwrap_or_default();

    assert!(server_heads.lock().unwrap()[0].contains(TOKEN));
    let heads = other_heads.lock().unwrap();
    assert!(!heads.iter().any(|head| head.contains(TOKEN)), "{heads:?}");
    assert!(!error.contains(TOKEN), "{error}");
}

#[test]
fn a_stream_that_needs_the_token_plays() {
    let (server, heads) = serve(wav_response("direct"));

    assert_eq!(play(server, token_header()), None);
    assert!(heads.lock().unwrap()[0].contains(TOKEN));
}

#[test]
fn a_stream_without_extra_headers_still_follows_redirects() {
    let (other, other_heads) = serve(wav_response("plain"));
    let (server, _) = serve(redirect_response(other));

    assert_eq!(play(server, Vec::new()), None);
    assert!(!other_heads.lock().unwrap().is_empty());
}
