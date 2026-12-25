//! Which addresses the Download Hub accepts.

use auralune_desktop::commands::downloads::ensure_download_url;

/// None of these needs the network: they are refused by scheme or by a local address.
#[tokio::test]
async fn download_urls_must_be_https_and_public() {
    for url in [
        "http://archive.org/x.flac",
        "https://127.0.0.1/x",
        "https://localhost/x",
        "https://[::1]/x",
        "https://192.168.1.10/x",
        "file:///etc/passwd",
    ] {
        assert!(ensure_download_url(url).await.is_err(), "{url}");
    }
}
