//! Keeps credentials out of text that is logged or shown to the user.
//!
//! Stream URLs carry secrets in the query (Subsonic/Navidrome `t=` and `s=`, Jellyfin `api_key=`)
//! and sometimes in the authority (`user:pass@`). Errors from the HTTP stack and from GStreamer
//! quote those URLs, so every such message goes through [`redact_urls`] first.

const SCHEMES: [&str; 2] = ["https://", "http://"];

/// Characters that end an URL inside running text.
fn ends_url(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | '`' | '<' | '>' | ')' | ']' | '}')
}

/// Punctuation that follows an URL in a sentence rather than belonging to it.
fn is_trailing_punctuation(c: char) -> bool {
    matches!(c, ',' | '.' | ';' | ':' | '!')
}

/// Replaces every `http(s)` URL in `text` by the same URL without its query, fragment and
/// user info (`https://user:pw@host/p?t=secret` becomes `https://host/p`). Text without URLs,
/// and URLs without a query, come back unchanged.
pub fn redact_urls(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = find_url_start(rest) {
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        let end = tail.find(ends_url).unwrap_or(tail.len());
        let (url, after) = tail.split_at(end);
        out.push_str(&redact_one(url));
        rest = after;
    }
    out.push_str(rest);
    out
}

fn find_url_start(text: &str) -> Option<usize> {
    SCHEMES.iter().filter_map(|s| text.find(s)).min()
}

fn redact_one(url: &str) -> String {
    let trimmed = url.trim_end_matches(is_trailing_punctuation);
    let trailing = &url[trimmed.len()..];
    let Some(scheme) = SCHEMES.iter().find(|s| trimmed.starts_with(**s)) else {
        return url.to_string();
    };

    let without_query = trimmed
        .find(['?', '#'])
        .map_or(trimmed, |cut| &trimmed[..cut]);
    let after_scheme = &without_query[scheme.len()..];
    let authority_end = after_scheme.find('/').unwrap_or(after_scheme.len());
    let (authority, path) = after_scheme.split_at(authority_end);
    let host = authority.rsplit('@').next().unwrap_or(authority);
    if host.is_empty() {
        return url.to_string();
    }
    format!("{scheme}{host}{path}{trailing}")
}
