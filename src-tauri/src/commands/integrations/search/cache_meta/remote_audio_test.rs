//! The stream cache follows redirects without giving the server's token to another host, and keeps
//! no song of a server that is no longer connected.

use super::*;
use providers::{JellyfinConfig, JellyfinProvider, ProviderRegistry};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

const TOKEN: &str = "jf-token-123";

/// Answers every request with `reply` and keeps the request heads. Returns the port.
fn serve(reply: impl Fn(&str) -> String + Send + 'static) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let heads = Arc::clone(&seen);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut head = Vec::new();
            let mut byte = [0_u8; 1];
            while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap_or(0) == 1 {
                head.push(byte[0]);
            }
            let head = String::from_utf8_lossy(&head).into_owned();
            let response = reply(&head);
            heads.lock().unwrap().push(head);
            let _ = stream.write_all(response.as_bytes());
        }
    });
    (port, seen)
}

fn audio(_: &str) -> String {
    "HTTP/1.1 200 OK\r\nContent-Type: audio/flac\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfLaC"
        .to_string()
}

fn redirect(to: &str) -> String {
    format!(
        "HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
}

/// The app's providers with only Jellyfin, at `server_url`.
fn jellyfin_at(server_url: &str) -> Arc<ProviderRegistry> {
    let mut registry = ProviderRegistry::new();
    registry.register(Arc::new(JellyfinProvider::new(JellyfinConfig {
        server_url: server_url.to_string(),
        ..Default::default()
    })));
    Arc::new(registry)
}

fn providers_in(test: &str) -> ProviderRuntime {
    let dir = std::env::temp_dir().join(format!("auralune_{test}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let providers = ProviderRuntime::new(&HashMap::new(), dir);
    *providers.registry.write_safe() = jellyfin_at("http://192.0.2.1");
    providers
}

async fn download(test: &str, port: u16) -> Option<Vec<u8>> {
    let providers = providers_in(test);
    let bytes = download_with(&providers, test, port).await;
    let _ = std::fs::remove_dir_all(&providers.data_dir);
    bytes
}

async fn download_with(providers: &ProviderRuntime, test: &str, port: u16) -> Option<Vec<u8>> {
    let server = ServerScope::current(providers, "jellyfin").unwrap();
    let stream = ResolvedStream {
        url: format!("http://127.0.0.1:{port}/music/Audio/tr-1/stream?static=true"),
        headers: vec![("X-Emby-Token".to_string(), TOKEN.to_string())],
        ..Default::default()
    };
    let path =
        download_remote_stream_to_cache(providers, &server, test, &stream, 1024 * 1024).await;
    path.map(|path| std::fs::read(path).unwrap())
}

#[tokio::test]
async fn a_song_on_another_host_is_saved_without_sending_the_token_there() {
    let (other, other_seen) = serve(audio);
    let (server, server_seen) =
        serve(move |_| redirect(&format!("http://localhost:{other}/song.flac")));

    let bytes = download("other_host", server).await;

    assert_eq!(bytes.as_deref(), Some(b"fLaC".as_slice()));
    assert!(server_seen.lock().unwrap()[0].contains(TOKEN));
    let seen = other_seen.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert!(!seen[0].contains(TOKEN), "{seen:?}");
}

#[tokio::test]
async fn a_redirect_on_the_same_host_keeps_the_token() {
    let (server, seen) = serve(|head| {
        if head.starts_with("GET /music/Audio/tr-1/stream") {
            redirect("/music/files/tr-1.flac")
        } else {
            audio(head)
        }
    });

    let bytes = download("same_host", server).await;

    assert_eq!(bytes.as_deref(), Some(b"fLaC".as_slice()));
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 2);
    assert!(seen[1].contains(TOKEN), "{seen:?}");
}

#[tokio::test]
async fn a_song_that_arrives_after_a_change_of_the_server_is_not_kept() {
    let providers = Arc::new(providers_in("moved_on"));
    let switched = Arc::clone(&providers);
    let (server, _) = serve(move |head| {
        *switched.registry.write_safe() = jellyfin_at("http://192.0.2.2");
        audio(head)
    });

    assert_eq!(download_with(&providers, "moved_on", server).await, None);

    let left = std::fs::read_dir(remote_audio_cache_dir(&providers.data_dir)).unwrap();
    assert_eq!(left.count(), 0);
    let _ = std::fs::remove_dir_all(&providers.data_dir);
}
