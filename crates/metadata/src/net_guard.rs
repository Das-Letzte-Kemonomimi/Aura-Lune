//! SSRF protection for URLs supplied by the UI (e.g. a manually chosen cover).
//!
//! The address must use `https` and point at a public host: every IP address the name
//! resolves to is checked, so the request cannot reach `localhost`, the LAN
//! or cloud metadata services (`169.254.169.254`).
//!
//! [`ensure_public_https_url`] checks before the request, [`PublicOnlyResolver`] while connecting.
//! Both are needed: an IP address in a URL never reaches a resolver, and a name may lead
//! somewhere else by the time of the request, or after a redirect.

use crate::MetadataError;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;

/// Whether the IP address is publicly routable (not loopback, LAN, link-local, CGNAT, multicast…).
pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_ipv4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public_ipv4(v4),
            None => is_public_ipv6(v6),
        },
    }
}

fn is_public_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    let cgnat = a == 100 && (64..128).contains(&b);
    let benchmarking = a == 198 && (b == 18 || b == 19);
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || cgnat
        || benchmarking
        || a == 0
        || a >= 240)
}

fn is_public_ipv6(ip: Ipv6Addr) -> bool {
    let first = ip.segments()[0];
    let unique_local = first & 0xfe00 == 0xfc00;
    let link_local = first & 0xffc0 == 0xfe80;
    let site_local = first & 0xffc0 == 0xfec0;
    let documentation = first == 0x2001 && ip.segments()[1] == 0x0db8;
    let embeds_local_ipv4 = embedded_ipv4(ip).is_some_and(|v4| !is_public_ipv4(v4));
    !(ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || unique_local
        || link_local
        || site_local
        || embeds_local_ipv4
        || documentation)
}

/// The IPv4 address that a NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`) or IPv4-compatible
/// (`::/96`) address leads to.
fn embedded_ipv4(ip: Ipv6Addr) -> Option<Ipv4Addr> {
    let (high, low) = match ip.segments() {
        [0x64, 0xff9b, 0, 0, 0, 0, high, low] => (high, low),
        [0x2002, high, low, ..] => (high, low),
        [0, 0, 0, 0, 0, 0, high, low] => (high, low),
        _ => return None,
    };
    Some(Ipv4Addr::from(u32::from(high) << 16 | u32::from(low)))
}

/// Whether a DNS answer has addresses and all of them are public.
pub fn all_public(addrs: &[SocketAddr]) -> bool {
    !addrs.is_empty() && addrs.iter().all(|a| is_public_ip(a.ip()))
}

/// Checks that `url` is `https://` to a public host (after DNS resolution).
pub async fn ensure_public_https_url(url: &str) -> Result<(), MetadataError> {
    // The errors do not quote the address: it can hold a password, and `redact_urls` finds one
    // only in a well-formed web address.
    let parsed =
        reqwest::Url::parse(url).map_err(|e| MetadataError::Query(format!("Invalid URL: {e}")))?;
    if parsed.scheme() != "https" {
        return Err(MetadataError::Query(format!(
            "Only https addresses are allowed, not {}",
            parsed.scheme()
        )));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| MetadataError::Query("No host in the URL".to_string()))?;
    let port = parsed.port_or_known_default().unwrap_or(443);
    let addrs: Vec<_> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
        .await
        .map_err(|e| MetadataError::Query(format!("Cannot resolve host {host}: {e}")))?
        .collect();
    if !all_public(&addrs) {
        return Err(MetadataError::Query(format!(
            "Address {host} points to a local network, download refused"
        )));
    }
    Ok(())
}

/// A name that does not lead to the internet: it has no address, or one of them is local.
#[derive(Debug, thiserror::Error)]
#[error("Address {host} points to a local network, connection refused")]
pub struct BlockedAddress {
    host: String,
}

/// The variables reqwest reads its proxies from.
const PROXY_VARIABLES: [&str; 6] = [
    "HTTP_PROXY",
    "http_proxy",
    "HTTPS_PROXY",
    "https_proxy",
    "ALL_PROXY",
    "all_proxy",
];

/// A DNS resolver that refuses names with a non-public address, so the address that was checked
/// is also the one connected to. For clients that fetch URLs chosen by the UI or a server.
///
/// It also refuses `198.18.0.0/15`, which fake-IP DNS (Clash, sing-box) answers for every name.
/// That is why the clients for fixed services do not use it.
///
/// Behind an HTTP proxy the proxy resolves the names, so only [`ensure_public_https_url`] applies.
#[derive(Debug, Clone)]
pub struct PublicOnlyResolver {
    exempt_hosts: Arc<HashSet<String>>,
}

impl PublicOnlyResolver {
    /// Lets the proxies configured in the environment be local: their names are resolved here too.
    pub fn from_env() -> Self {
        let values = PROXY_VARIABLES.iter().filter_map(|v| std::env::var(v).ok());
        Self::with_exempt_hosts(values.filter_map(|value| proxy_host(&value)))
    }

    /// Does not check the addresses of `hosts`.
    pub fn with_exempt_hosts(hosts: impl IntoIterator<Item = String>) -> Self {
        Self {
            exempt_hosts: Arc::new(hosts.into_iter().map(|h| h.to_ascii_lowercase()).collect()),
        }
    }
}

impl Resolve for PublicOnlyResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let exempt = self
            .exempt_hosts
            .contains(&name.as_str().to_ascii_lowercase());
        Box::pin(async move {
            let host = name.as_str();
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, 0)).await?.collect();
            if !exempt && !all_public(&addrs) {
                return Err(BlockedAddress {
                    host: host.to_string(),
                }
                .into());
            }
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

/// The lowercase host name in the value of a proxy variable, with or without a scheme.
pub fn proxy_host(value: &str) -> Option<String> {
    let value = value.trim();
    let url = if value.contains("://") {
        reqwest::Url::parse(value)
    } else {
        reqwest::Url::parse(&format!("http://{value}"))
    };
    Some(url.ok()?.host_str()?.to_ascii_lowercase())
}
