//! Loads the rest of a YouTube Music playlist, which arrives 100 tracks at a time.

use super::parser;
use crate::model::CollectionDetail;
use crate::ProviderError;
use serde_json::Value;
use std::future::Future;

/// Pages loaded for one playlist, the first included: 1,000 tracks. Each page is a request of its
/// own, made while the listener waits for the playlist to open.
pub const MAX_PLAYLIST_PAGES: usize = 10;

/// Appends the pages after the first to `detail`, asking `fetch` for each continuation token.
/// A failed page ends the list early: part of a playlist is more use than an error.
pub async fn append_remaining_pages<F, Fut>(
    detail: &mut CollectionDetail,
    mut next_token: Option<String>,
    fetch: F,
) where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<Value, ProviderError>>,
{
    for _ in 1..MAX_PLAYLIST_PAGES {
        let Some(token) = next_token.take() else {
            return;
        };
        let body = match fetch(token).await {
            Ok(body) => body,
            Err(e) => {
                let loaded = detail.tracks.len();
                tracing::warn!("Stopped loading a YouTube playlist after {loaded} tracks: {e}");
                return;
            }
        };
        let page = parser::parse_playlist_page(&body, detail.cover_url.as_deref());
        detail.tracks.extend(page.tracks);
        next_token = page.next_token;
    }
}
