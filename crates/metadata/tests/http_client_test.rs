//! Building clients: a failure is an error, and the redirect guard works on real requests.

use metadata::http::{LazyClient, redirect_policy, send_with_retry};
use metadata::net_guard::PublicOnlyResolver;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

/// Answers every request with a redirect to another path of the same local server, and counts them.
fn serve_redirects() -> (SocketAddr, Arc<AtomicUsize>) {
    serve(|addr| redirect_to(&format!("http://{addr}/private")))
}

fn redirect_to(url: &str) -> String {
    format!(
        "HTTP/1.1 302 Found\r\nLocation: {url}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
}

fn serve_ok() -> (SocketAddr, Arc<AtomicUsize>) {
    serve(|_| "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string())
}

/// Gives every request the same answer, and counts them.
fn serve(answer: impl FnOnce(SocketAddr) -> String) -> (SocketAddr, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&hits);
    let answer = answer(addr);
    std::thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            counter.fetch_add(1, Ordering::SeqCst);
            let _ = stream.read(&mut [0u8; 4096]);
            let _ = stream.write_all(answer.as_bytes());
        }
    });
    (addr, hits)
}

/// What `build_public_client` builds, without the proxy settings of this machine.
fn guarded_client() -> reqwest::Client {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(redirect_policy())
        .dns_resolver(PublicOnlyResolver::with_exempt_hosts([]))
        .build()
        .unwrap()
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

#[tokio::test]
async fn a_guarded_client_refuses_a_name_that_resolves_locally() {
    let (addr, hits) = serve_ok();
    let sent = guarded_client()
        .get(format!("http://localhost:{}/cover", addr.port()))
        .send()
        .await;
    assert!(sent.is_err(), "{sent:?}");
    assert_eq!(hits.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_guarded_client_refuses_a_redirect_to_a_local_name() {
    let (private, private_hits) = serve_ok();
    // The chain starts at a local address, so the redirect policy lets it through and only the
    // resolver can refuse the name.
    let (start, start_hits) =
        serve(|_| redirect_to(&format!("http://localhost:{}/private", private.port())));
    let sent = guarded_client()
        .get(format!("http://{start}/cover"))
        .send()
        .await;
    assert!(sent.is_err(), "{sent:?}");
    assert_eq!(start_hits.load(Ordering::SeqCst), 1);
    assert_eq!(private_hits.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_refused_address_is_not_retried() {
    let started = Instant::now();
    let request = guarded_client().get("http://localhost:9/cover");
    assert!(send_with_retry(request).await.is_err());
    assert!(
        started.elapsed() < Duration::from_millis(400),
        "{:?}",
        started.elapsed()
    );
}

/// Self-hosted servers and users of fake-IP DNS depend on this.
#[tokio::test]
async fn the_plain_client_still_reaches_local_names() {
    let (addr, hits) = serve_ok();
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(redirect_policy())
        .build()
        .unwrap();
    client
        .get(format!("http://localhost:{}/cover", addr.port()))
        .send()
        .await
        .unwrap();
    assert_eq!(hits.load(Ordering::SeqCst), 1);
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
