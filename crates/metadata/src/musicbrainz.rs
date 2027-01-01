//! MusicBrainz WS/2 release search and track verification client.

use crate::cover_io::ensure_safe_token;
use crate::cover_query;
use crate::error::MetadataError;
use crate::http;
use crate::musicbrainz_credits::credited_artist;
use crate::text::{clean_album_title, clean_artist_name, urlencoding};
use serde::{Deserialize, Serialize};
use serde_json::Value;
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
    http: http::LazyClient,
    limiter: http::RateLimiter,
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
            http: http::LazyClient::new(Duration::from_secs(10)),
            // MusicBrainz: at most 1 request per second.
            limiter: http::RateLimiter::new(Duration::from_millis(1050)),
            base_url: base_url.into().trim_end_matches('/').to_string(),
        }
    }

    /// One rate-limited GET of `path` (starting with `/`) as JSON.
    pub(crate) async fn get_json(&self, path: &str) -> Result<Value, MetadataError> {
        let url = format!("{}{path}", self.base_url);
        debug!("MusicBrainz API request: {url}");
        let request = self
            .http
            .client()?
            .get(&url)
            .header("Accept", "application/json");
        let resp = http::send_with_retry_paced(request, &self.limiter).await?;
        if !resp.status().is_success() {
            return Err(MetadataError::Query(format!(
                "MusicBrainz server returned HTTP status: {}",
                resp.status()
            )));
        }
        Ok(resp.json().await?)
    }

    /// Searches releases by album title and artist. Sample track titles, if known, tell apart
    /// same-name artists and titles where soundtrack tags differ from MusicBrainz formatting.
    pub async fn search_releases(
        &self,
        album: &str,
        artist: &str,
        sample_tracks: &[String],
    ) -> Result<Vec<ReleaseCandidateDto>, MetadataError> {
        let mut last_error = None;
        for query in Self::release_queries(album, artist, sample_tracks) {
            match self.run_release_query(&query).await {
                Ok(found) if !found.is_empty() => return Ok(found),
                Ok(_) => {}
                Err(e) => last_error = Some(e),
            }
        }
        last_error.map_or(Ok(Vec::new()), Err)
    }

    /// Checks whether a specific MusicBrainz release contains at least one normalized track title
    /// from `sample_tracks` (`inc=recordings`).
    pub async fn release_matches_sample_tracks(
        &self,
        mbid: &str,
        sample_tracks: &[String],
    ) -> Option<bool> {
        ensure_safe_token(mbid).ok()?;
        let wanted = cover_query::SampleTitles::new(sample_tracks)?;
        let body = self
            .get_json(&format!(
                "/release/{}?inc=recordings&fmt=json",
                urlencoding::encode(mbid)
            ))
            .await
            .ok()?;
        Some(
            body["media"]
                .as_array()?
                .iter()
                .filter_map(|disc| disc["tracks"].as_array())
                .any(|tracks| wanted.is_on(tracks)),
        )
    }

    /// Lucene queries from strict to loose: album + full artist, tokenized album + primary artist,
    /// sample recording + album tokens (pins homonymous releases), variants, then token-AND fallback.
    pub fn release_queries(album: &str, artist: &str, sample_tracks: &[String]) -> Vec<String> {
        let unquoted = |text: &str| text.replace(['"', '\\'], " ");
        let raw_album = unquoted(album);
        let raw_album = raw_album.split_whitespace().collect::<Vec<_>>().join(" ");
        let cleaned_album = unquoted(&clean_album_title(album)).trim().to_string();
        if raw_album.is_empty() && cleaned_album.is_empty() {
            return Vec::new();
        }
        let full_artist = clean_artist_name(artist).replace(['"', '\\'], "");
        let full_artist = full_artist.trim();
        let primary = cover_query::split_artists(full_artist)
            .into_iter()
            .next()
            .unwrap_or_default();
        let has_artist = !cover_query::is_neutral_artist(full_artist);
        let album_tokens = token_expr(&cleaned_album);

        let mut queries: Vec<String> = Vec::new();
        let mut push = |q: String| {
            if !queries.contains(&q) {
                queries.push(q);
            }
        };

        if has_artist {
            if !cleaned_album.is_empty() {
                for name in [full_artist, &primary] {
                    push(format!("release:\"{cleaned_album}\" AND artist:\"{name}\""));
                }
            }
            // Also try full unstripped album when soundtracks have "ORIGINAL SOUNDTRACK" inside quotes.
            if !raw_album.is_empty() {
                push(format!("release:\"{raw_album}\" AND artist:\"{primary}\""));
            }
            let widest = if raw_album.is_empty() {
                &cleaned_album
            } else {
                &raw_album
            };
            if let Some(toks) = token_expr(widest) {
                push(format!("release:({toks}) AND artist:\"{primary}\""));
            }
        }

        // Pin homonymous or guest-vocalist album tracks via recording title + release tokens.
        if let Some(first_track) = sample_tracks
            .iter()
            .map(|title| unquoted(title).trim().to_string())
            .find(|title| title.chars().count() >= 3)
        {
            if let Some(toks) = &album_tokens {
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
        if let Some(toks) = &album_tokens {
            push(format!("release:({toks})"));
        }

        let has_primary = has_artist && !primary.is_empty();
        if has_primary {
            for variant in cover_query::album_variants(album) {
                let variant = variant.replace(['"', '\\'], "");
                let variant = variant.trim();
                if !variant.is_empty() {
                    push(format!("release:\"{variant}\" AND artist:\"{primary}\""));
                }
            }
        }

        // Titles too short for a token query (fewer than two words) fall back to the exact phrase.
        if album_tokens.is_none() && !cleaned_album.is_empty() {
            push(format!("release:\"{cleaned_album}\""));
        }
        if has_primary {
            let tail = if cleaned_album.is_empty() {
                &raw_album
            } else {
                &cleaned_album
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
    pub fn parse_release_candidates(json: &Value) -> Vec<ReleaseCandidateDto> {
        let text = |value: &Value| value.as_str().map(str::to_string);
        let releases = json["releases"].as_array().into_iter().flatten();
        let mut candidates: Vec<ReleaseCandidateDto> = releases
            .filter_map(|r| {
                Some(ReleaseCandidateDto {
                    mbid: text(&r["id"])?,
                    title: text(&r["title"]).unwrap_or_else(|| "Unknown Album".to_string()),
                    artist: Some(credited_artist(r))
                        .filter(|credited| !credited.is_empty())
                        .unwrap_or_else(|| "Unknown Artist".to_string()),
                    date: text(&r["date"]),
                    country: text(&r["country"]),
                    track_count: r["track-count"].as_u64().map(|n| n as usize),
                    score: r["score"].as_u64().unwrap_or(0) as u32,
                })
            })
            .collect();
        candidates.sort_by_key(|a| std::cmp::Reverse(a.score));
        candidates
    }
}

/// The telling words of a title as one Lucene expression. `None` for fewer than two.
fn token_expr(text: &str) -> Option<String> {
    let norm = cover_query::normalize(text);
    let toks: Vec<&str> = norm
        .split_whitespace()
        .filter(|t| t.len() >= 2 && !matches!(*t, "and" | "the" | "of" | "a"))
        .collect();
    (toks.len() >= 2).then(|| toks.join(" AND "))
}
