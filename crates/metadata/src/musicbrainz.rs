//! MusicBrainz WS/2 release search and track verification client.

use crate::cover_io::ensure_safe_token;
use crate::cover_query;
use crate::error::MetadataError;
use crate::http;
use crate::text::{clean_album_title, clean_artist_name, urlencoding};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tracing::debug;

/// A MusicBrainz release candidate.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ReleaseCandidateDto {
    pub mbid: String,
    pub title: String,
    pub artist: String,
    pub date: Option<String>,
    pub country: Option<String>,
    pub track_count: Option<usize>,
    pub score: u32,
}

/// The public MusicBrainz web service.
const API_BASE_URL: &str = "https://musicbrainz.org/ws/2";

/// MusicBrainz API client.
pub struct MusicBrainzClient {
    http: reqwest::Client,
    limiter: Arc<http::RateLimiter>,
    base_url: String,
}

impl Default for MusicBrainzClient {
    fn default() -> Self {
        Self::new()
    }
}

impl MusicBrainzClient {
    pub fn new() -> Self {
        Self::with_base_url(API_BASE_URL)
    }

    /// A client for another server with the same API (tests use a local one).
    pub fn with_base_url(base_url: impl Into<String>) -> Self {
        Self {
            http: http::build_client(Duration::from_secs(10)),
            // MusicBrainz: at most 1 request per second.
            limiter: Arc::new(http::RateLimiter::new(Duration::from_millis(1050))),
            base_url: base_url.into().trim_end_matches('/').to_string(),
        }
    }

    /// One rate-limited GET of `path` (starting with `/`) as JSON.
    pub(crate) async fn get_json(&self, path: &str) -> Result<serde_json::Value, MetadataError> {
        self.wait_rate_limit().await;
        let url = format!("{}{path}", self.base_url);
        debug!("MusicBrainz API request: {url}");
        let resp =
            http::send_with_retry(self.http.get(&url).header("Accept", "application/json")).await?;
        if !resp.status().is_success() {
            return Err(MetadataError::Query(format!(
                "MusicBrainz server returned HTTP status: {}",
                resp.status()
            )));
        }
        Ok(resp.json().await?)
    }

    /// Enforces the limit of 1 request per second (MusicBrainz rate limit).
    async fn wait_rate_limit(&self) {
        self.limiter.wait().await;
    }

    /// Searches releases by album title and artist.
    pub async fn search_releases(
        &self,
        album: &str,
        artist: &str,
    ) -> Result<Vec<ReleaseCandidateDto>, MetadataError> {
        self.search_releases_with_context(album, artist, &[]).await
    }

    /// Searches releases using optional sample track titles to disambiguate same-name artists
    /// and titles where soundtrack tags differ from MusicBrainz formatting.
    pub async fn search_releases_with_context(
        &self,
        album: &str,
        artist: &str,
        sample_tracks: &[String],
    ) -> Result<Vec<ReleaseCandidateDto>, MetadataError> {
        let mut last_error = None;
        for query in Self::release_queries_with_tracks(album, artist, sample_tracks) {
            match self.run_release_query(&query).await {
                Ok(found) if !found.is_empty() => return Ok(found),
                Ok(_) => {}
                Err(e) => last_error = Some(e),
            }
        }
        match last_error {
            Some(e) => Err(e),
            None => Ok(Vec::new()),
        }
    }

    /// Checks whether a specific MusicBrainz release contains at least one normalized track title
    /// from `sample_tracks` (`inc=recordings`).
    pub async fn release_matches_sample_tracks(
        &self,
        mbid: &str,
        sample_tracks: &[String],
    ) -> Option<bool> {
        if sample_tracks.is_empty() || ensure_safe_token(mbid).is_err() {
            return None;
        }
        let body = self
            .get_json(&format!(
                "/release/{}?inc=recordings&fmt=json",
                urlencoding::encode(mbid)
            ))
            .await
            .ok()?;
        let wanted: HashSet<String> = sample_tracks
            .iter()
            .map(|t| cover_query::normalize(&clean_album_title(t)))
            .filter(|t| t.len() >= 3)
            .collect();
        if wanted.is_empty() {
            return None;
        }
        let media = body.get("media")?.as_array()?;
        for disc in media {
            let Some(tracks) = disc.get("tracks").and_then(|t| t.as_array()) else {
                continue;
            };
            for track in tracks {
                if let Some(title) = track.get("title").and_then(|t| t.as_str()) {
                    let norm = cover_query::normalize(&clean_album_title(title));
                    if wanted.contains(&norm) {
                        return Some(true);
                    }
                }
            }
        }
        Some(false)
    }

    /// Lucene queries from strict to loose: album + full artist, tokenized album + primary artist,
    /// sample recording + album tokens (pins homonymous releases), variants, then token-AND fallback.
    pub fn release_queries(album: &str, artist: &str) -> Vec<String> {
        Self::release_queries_with_tracks(album, artist, &[])
    }

    pub fn release_queries_with_tracks(
        album: &str,
        artist: &str,
        sample_tracks: &[String],
    ) -> Vec<String> {
        let raw_album = album.replace(['"', '\\'], " ");
        let raw_album = raw_album.split_whitespace().collect::<Vec<_>>().join(" ");
        let cleaned_album = clean_album_title(album).replace(['"', '\\'], " ");
        let cleaned_album = cleaned_album.trim().to_string();
        let full_artist = clean_artist_name(artist).replace(['"', '\\'], "");
        let full_artist = full_artist.trim();
        let primary = cover_query::split_artists(full_artist)
            .into_iter()
            .next()
            .unwrap_or_default();
        let has_artist = !cover_query::is_neutral_artist(full_artist);

        let mut queries = Vec::new();
        let mut push = |q: String| {
            if !q.is_empty() && !queries.contains(&q) {
                queries.push(q);
            }
        };

        if raw_album.is_empty() && cleaned_album.is_empty() {
            return queries;
        }

        let token_expr = |text: &str| -> Option<String> {
            let norm = cover_query::normalize(text);
            let toks: Vec<&str> = norm
                .split_whitespace()
                .filter(|t| t.len() >= 2 && !matches!(*t, "and" | "the" | "of" | "a"))
                .collect();
            if toks.len() >= 2 {
                Some(toks.join(" AND "))
            } else {
                None
            }
        };

        if has_artist {
            if !cleaned_album.is_empty() {
                push(format!(
                    "release:\"{cleaned_album}\" AND artist:\"{full_artist}\""
                ));
                if primary != full_artist {
                    push(format!(
                        "release:\"{cleaned_album}\" AND artist:\"{primary}\""
                    ));
                }
            }
            // Also try full unstripped album when soundtracks have "ORIGINAL SOUNDTRACK" inside quotes.
            if !raw_album.is_empty() && raw_album != cleaned_album {
                push(format!("release:\"{raw_album}\" AND artist:\"{primary}\""));
            }
            if let Some(toks) = token_expr(if !raw_album.is_empty() {
                &raw_album
            } else {
                &cleaned_album
            }) {
                push(format!("release:({toks}) AND artist:\"{primary}\""));
            }
        }

        // Pin homonymous or guest-vocalist album tracks via recording title + release tokens.
        if let Some(first_track) = sample_tracks
            .iter()
            .map(|s| s.replace(['"', '\\'], " ").trim().to_string())
            .find(|s| s.chars().count() >= 3)
        {
            if let Some(toks) = token_expr(&cleaned_album) {
                push(format!("release:({toks}) AND recording:\"{first_track}\""));
            } else if !cleaned_album.is_empty() {
                push(format!(
                    "release:\"{cleaned_album}\" AND recording:\"{first_track}\""
                ));
            }
        }

        // The artist tag is often a track artist, not the album artist (guest vocalists on a
        // soundtrack), so every artist-constrained query above can miss a release whose title is
        // matched exactly. Try the title alone before the shortened-title variants, which would
        // otherwise cost one more rate-limited request each.
        if let Some(toks) = token_expr(&cleaned_album) {
            push(format!("release:({toks})"));
        }

        for variant in cover_query::album_variants(album) {
            let v = variant.replace(['"', '\\'], "");
            let v = v.trim();
            if v.is_empty() || v == cleaned_album {
                continue;
            }
            if has_artist && !primary.is_empty() {
                push(format!("release:\"{v}\" AND artist:\"{primary}\""));
            }
        }

        // Titles too short for a token query (fewer than two words) fall back to the exact phrase.
        if token_expr(&cleaned_album).is_none() && !cleaned_album.is_empty() {
            push(format!("release:\"{cleaned_album}\""));
        }
        if has_artist && !primary.is_empty() {
            let tail = if !cleaned_album.is_empty() {
                &cleaned_album
            } else {
                &raw_album
            };
            push(format!("{tail} {primary}"));
        }
        queries
    }

    async fn run_release_query(
        &self,
        query: &str,
    ) -> Result<Vec<ReleaseCandidateDto>, MetadataError> {
        let body = self
            .get_json(&format!(
                "/release/?query={}&fmt=json&limit=10",
                urlencoding::encode(query)
            ))
            .await?;
        Ok(Self::parse_release_candidates(&body))
    }

    /// Parses the MusicBrainz JSON response into a list of candidates.
    pub fn parse_release_candidates(json: &serde_json::Value) -> Vec<ReleaseCandidateDto> {
        let mut candidates = Vec::new();
        if let Some(releases) = json.get("releases").and_then(|r| r.as_array()) {
            for r in releases {
                let mbid = match r.get("id").and_then(|id| id.as_str()) {
                    Some(id) => id.to_string(),
                    None => continue,
                };
                let title = r
                    .get("title")
                    .and_then(|t| t.as_str())
                    .unwrap_or("Unknown Album")
                    .to_string();

                let artist = r
                    .get("artist-credit")
                    .and_then(|ac| ac.as_array())
                    .and_then(|arr| {
                        let mut joined = String::new();
                        for entry in arr {
                            if let Some(name) = entry.get("name").and_then(|n| n.as_str()) {
                                joined.push_str(name);
                                if let Some(jp) = entry.get("joinphrase").and_then(|j| j.as_str()) {
                                    joined.push_str(jp);
                                }
                            }
                        }
                        let trimmed = joined.trim();
                        (!trimmed.is_empty()).then(|| trimmed.to_string())
                    })
                    .unwrap_or_else(|| "Unknown Artist".to_string());

                let date = r
                    .get("date")
                    .and_then(|d| d.as_str())
                    .map(|s| s.to_string());
                let country = r
                    .get("country")
                    .and_then(|c| c.as_str())
                    .map(|s| s.to_string());
                let track_count = r
                    .get("track-count")
                    .and_then(|tc| tc.as_u64())
                    .map(|n| n as usize);
                let score = r.get("score").and_then(|s| s.as_u64()).unwrap_or(0) as u32;

                candidates.push(ReleaseCandidateDto {
                    mbid,
                    title,
                    artist,
                    date,
                    country,
                    track_count,
                    score,
                });
            }
        }
        candidates.sort_by_key(|a| std::cmp::Reverse(a.score));
        candidates
    }
}
