use metadata::net_guard::{
    PublicOnlyResolver, all_public, ensure_public_https_url, is_public_ip, proxy_host,
};
use reqwest::dns::Resolve;
use std::net::{IpAddr, SocketAddr};

fn ip(s: &str) -> IpAddr {
    s.parse().unwrap()
}

#[test]
fn public_addresses_are_allowed() {
    for a in [
        "1.1.1.1",
        "142.250.74.14",
        "2606:4700:4700::1111",
        // 1.1.1.1 on an IPv6-only network (NAT64).
        "64:ff9b::101:101",
    ] {
        assert!(is_public_ip(ip(a)), "{a} should be public");
    }
}

#[test]
fn local_and_reserved_addresses_are_rejected() {
    for a in [
        "127.0.0.1",
        "10.0.0.5",
        "172.16.3.4",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "255.255.255.255",
        "224.0.0.1",
        "::1",
        "::",
        "fc00::1",
        "fe80::1",
        "::ffff:127.0.0.1",
        "::ffff:192.168.0.1",
        // Local IPv4 addresses inside NAT64, 6to4 and IPv4-compatible ones.
        "64:ff9b::7f00:1",
        "64:ff9b::a9fe:a9fe",
        "2002:7f00:1::",
        "::127.0.0.1",
        "fec0::1",
    ] {
        assert!(!is_public_ip(ip(a)), "{a} must not be treated as public");
    }
}

#[test]
fn an_answer_with_a_private_address_or_none_at_all_is_refused() {
    let answer = |addresses: &[&str]| -> Vec<SocketAddr> {
        addresses.iter().map(|a| (ip(a), 443).into()).collect()
    };
    assert!(all_public(&answer(&["1.1.1.1", "2606:4700:4700::1111"])));
    assert!(!all_public(&answer(&["1.1.1.1", "192.168.1.1"])));
    assert!(!all_public(&answer(&["::1", "1.1.1.1"])));
    assert!(!all_public(&[]));
}

#[tokio::test]
async fn non_https_and_local_urls_are_rejected() {
    for url in [
        "http://coverartarchive.org/release/x/front",
        "file:///etc/passwd",
        "https://127.0.0.1/cover.jpg",
        "https://localhost/cover.jpg",
        "https://[::1]/cover.jpg",
        "not a url",
    ] {
        assert!(
            ensure_public_https_url(url).await.is_err(),
            "{url} should be rejected"
        );
    }
}

#[tokio::test]
async fn an_error_does_not_quote_the_secrets_of_the_url() {
    for url in [
        "http://music.example/cover?token=hunter2",
        "HTTP://music.example/cover?token=hunter2",
        "https://user:hunter2@:x/cover",
        "HTTPS://user:hunter2@:x/cover",
        "music.example:hunter2@/cover",
    ] {
        let error = ensure_public_https_url(url).await.unwrap_err().to_string();
        assert!(!error.contains("hunter2"), "{error}");
    }
}

#[tokio::test]
async fn the_configured_proxy_host_may_be_local() {
    let resolves = async |resolver: PublicOnlyResolver, name: &str| {
        resolver.resolve(name.parse().unwrap()).await.is_ok()
    };
    let with_proxy = || PublicOnlyResolver::with_exempt_hosts(["LocalHost".to_string()]);
    assert!(resolves(with_proxy(), "localhost").await);
    assert!(!resolves(PublicOnlyResolver::with_exempt_hosts([]), "localhost").await);
}

#[test]
fn proxy_host_reads_the_name_with_or_without_a_scheme() {
    for (value, host) in [
        ("http://localhost:7890", Some("localhost")),
        ("localhost:7890", Some("localhost")),
        ("http://u:p@proxy.lan:3128", Some("proxy.lan")),
        ("socks5://Proxy.LAN:1080", Some("proxy.lan")),
        ("", None),
    ] {
        assert_eq!(proxy_host(value).as_deref(), host, "{value}");
    }
}
