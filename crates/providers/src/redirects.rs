//! Redirects of servers that get credentials: a request may move freely on its own host, but
//! nothing secret goes with it to another one.
//!
//! `reqwest` removes only the standard headers (`Authorization`, `Cookie`, …) on the way to
//! another host, so a token in a header of its own would be passed on, and so would the body of a
//! `307` or `308`. The policy therefore stops there, and [`ProviderHttp`] asks the other host with
//! a new request.

use crate::model::ResolvedStream;
use crate::shared::ProviderHttp;
use reqwest::header::{
    ACCEPT, ACCEPT_LANGUAGE, HeaderMap, HeaderName, LOCATION, RANGE, USER_AGENT,
};
use reqwest::{Method, Request, Response, StatusCode, Url};
use std::sync::LazyLock;
use std::time::Duration;

/// Longest chain on one host, and most changes of the host (the default of `reqwest`).
pub(crate) const MAX_REDIRECTS: usize = 10;

/// How long playback waits to learn where a stream really is.
const SETTLE_TIMEOUT: Duration = Duration::from_secs(10);

/// The only headers another host gets. Everything else could be a credential.
const PUBLIC_HEADERS: [HeaderName; 4] = [ACCEPT, ACCEPT_LANGUAGE, RANGE, USER_AGENT];

/// Whether both addresses name the same host. The scheme and the port do not matter: a step from
/// http to https changes both.
pub fn is_same_host(a: &Url, b: &Url) -> bool {
    let host = |url: &Url| {
        url.host_str()
            .map(|host| host.trim_end_matches('.').to_ascii_lowercase())
    };
    host(a).is_some_and(|name| host(b) == Some(name))
}

/// Follows redirects on one host and hands back the response that points to another one.
pub(crate) fn same_host_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        let stays = attempt.previous().last().is_some_and(|from| {
            let is_downgrade = from.scheme() == "https" && attempt.url().scheme() == "http";
            !is_downgrade && is_same_host(from, attempt.url())
        });
        if stays {
            attempt.follow()
        } else {
            attempt.stop()
        }
    })
}

/// Where a redirect that the client did not follow leads.
pub(crate) fn pending_target(response: &Response) -> Option<Url> {
    let is_redirect = matches!(
        response.status(),
        StatusCode::MOVED_PERMANENTLY
            | StatusCode::FOUND
            | StatusCode::SEE_OTHER
            | StatusCode::TEMPORARY_REDIRECT
            | StatusCode::PERMANENT_REDIRECT
    );
    if !is_redirect {
        return None;
    }
    let location = response.headers().get(LOCATION)?.to_str().ok()?;
    let target = response.url().join(location).ok()?;
    matches!(target.scheme(), "http" | "https").then_some(target)
}

/// Method and headers of `sent` for another host, or `None` when the request may not go there:
/// one that changes something can carry a password or the listener's data.
pub(crate) fn for_other_host(sent: &Request) -> Option<(Method, HeaderMap)> {
    if !matches!(*sent.method(), Method::GET | Method::HEAD) {
        return None;
    }
    let headers = sent
        .headers()
        .iter()
        .filter(|(name, _)| PUBLIC_HEADERS.contains(name))
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();
    Some((sent.method().clone(), headers))
}

/// Follows the redirects of a stream that needs extra headers and returns its final address, with
/// the headers that may be sent there.
///
/// The player repeats extra headers to every host it is sent to, so it follows no redirects for
/// such a stream. When the server does not answer, the stream comes back unchanged and the player
/// reports the failure.
pub async fn settle_stream_redirects(mut stream: ResolvedStream) -> ResolvedStream {
    static HTTP: LazyLock<ProviderHttp> =
        LazyLock::new(|| ProviderHttp::new_direct(SETTLE_TIMEOUT));

    if stream.headers.is_empty() || !stream.url.starts_with("http") {
        return stream;
    }
    let Ok(client) = HTTP.client() else {
        return stream;
    };
    // One byte is enough: only the address is of interest.
    let mut request = client.get(&stream.url).header(RANGE, "bytes=0-0");
    for (name, value) in &stream.headers {
        request = request.header(name, value);
    }
    match HTTP.send_tracking_host(request).await {
        Ok((response, left_host)) => {
            stream.url = response.url().to_string();
            if left_host {
                stream.headers.retain(|(name, _)| {
                    PUBLIC_HEADERS
                        .iter()
                        .any(|public| public.as_str().eq_ignore_ascii_case(name))
                });
            }
        }
        Err(e) => tracing::debug!("Could not look up the address of a stream: {e}"),
    }
    stream
}
