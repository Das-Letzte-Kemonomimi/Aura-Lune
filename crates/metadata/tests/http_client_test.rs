//! Building clients: a failure is an error, and the redirect guard works on real requests.

use metadata::http::{LazyClient, redirect_policy};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

/// Answers every request with a redirect to another path of the same local server, and counts them.
fn serve_redirects() -> (SocketAddr, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&hits);
    std::thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            counter.fetch_add(1, Ordering::SeqCst);
            let _ = stream.read(&mut [0u8; 4096]);
            let _ = write!(
                stream,
                "HTTP/1.1 302 Found\r\nLocation: http://{addr}/private\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
        }
    });
    (addr, hits)
}

#[tokio::test]
async fn a_public_host_cannot_send_the_request_to_a_local_address() {
    let (addr, hits) = serve_redirects();
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(redirect_policy())
        .resolve("music.example", addr)
        .build()
        .unwrap();
    let error = client
        .get(format!("http://music.example:{}/cover", addr.port()))
        .send()
        .await
        .unwrap_err();
    assert!(error.is_redirect(), "{error:?}");
    assert_eq!(
        hits.load(Ordering::SeqCst),
        1,
        "the local address was requested"
    );
}

static TLS_WORKS: AtomicBool = AtomicBool::new(false);

fn build_flaky(timeout: Duration) -> Result<reqwest::Client, reqwest::Error> {
    // A line break is not allowed in a header, so the build fails like it does without TLS.
    let agent = if TLS_WORKS.load(Ordering::SeqCst) {
        "ok"
    } else {
        "bad\nagent"
    };
    reqwest::Client::builder()
        .user_agent(agent)
        .timeout(timeout)
        .build()
}

#[test]
fn a_client_that_cannot_be_built_is_an_error_until_it_can() {
    let lazy = LazyClient::with_builder(build_flaky, Duration::from_secs(1));
    assert!(lazy.client().unwrap_err().is_builder());
    TLS_WORKS.store(true, Ordering::SeqCst);
    assert!(lazy.client().is_ok());
}
