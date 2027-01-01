//! Multi-provider album cover search (Deezer, Apple Music / iTunes, MusicBrainz / Cover Art Archive).

mod best;
mod musicbrainz;
mod release;
mod stores;

pub use release::ReleaseCover;

use crate::cover_io::ensure_safe_token;
use crate::cover_query::{
    self, AUTO_ACCEPT_SCORE, AlbumLookupContext, BACKGROUND_AUTO_ACCEPT_SCORE,
    CLOSEST_ACCEPT_SCORE, CandidateContext,
};
use crate::http;
use crate::musicbrainz::{MusicBrainzClient, ReleaseCandidateDto};
use crate::net_guard;
use crate::single_flight::SingleFlightLocks;
use crate::text::{clean_album_title, clean_artist_name, urlencoding};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;
use tokio::task::JoinSet;
use tracing::debug;

/// A cover candidate to pick in the dialog (in the style of the Poweramp Cover Art Picker).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CoverCandidateDto {
    pub source: String,
    pub title: String,
    pub artist: String,
    pub thumbnail_url: String,
    pub full_url: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// How well the candidate matches the wanted album and artist, 0-100 (best first in lists).
    #[serde(default)]
    pub match_score: u8,
    /// Matched MusicBrainz release ID when the candidate comes from MusicBrainz / CAA.
    #[serde(default)]
    pub release_mbid: Option<String>,
    /// Release year if reported by the provider.
    #[serde(default)]
    pub release_year: Option<i64>,
    /// Album track count if reported by the provider.
    #[serde(default)]
    pub track_count: Option<usize>,
    /// Internal tracklist endpoint for verifying homonymous Deezer albums.
    #[serde(default, skip_serializing)]
    pub tracklist_url: Option<String>,
}

impl CoverCandidateDto {
    /// How well the candidate matches the wanted album, 0-100.
    fn score(&self, album: &str, artist: &str, ctx: &AlbumLookupContext) -> u8 {
        let candidate = CandidateContext {
            title: &self.title,
            artist: &self.artist,
            year: self.release_year,
            track_count: self.track_count,
            release_mbid: self.release_mbid.as_deref(),
        };
        cover_query::match_score_with_context(album, artist, ctx, &candidate)
    }
}

/// Keeps the first candidate of every picture.
fn drop_repeated(candidates: &mut Vec<CoverCandidateDto>) {
    let mut seen_urls = HashSet::new();
    candidates.retain(|c| seen_urls.insert(c.full_url.clone()));
}

/// The year a date such as `2006-10-06` starts with.
fn year_of(date: Option<&str>) -> Option<i64> {
    date?.get(..4)?.parse().ok()
}

/// Interactive ladder rungs tried per search, at most.
const MAX_LADDER_RUNGS: usize = 5;
/// Number of well-matching candidates after which the ladder stops relaxing the query.
const ENOUGH_GOOD_CANDIDATES: usize = 3;
/// MusicBrainz releases inspected concurrently per search for Cover Art Archive art.
const MAX_MB_RELEASES: usize = 5;
/// MusicBrainz releases that score below this are not worth a Cover Art Archive request.
const MIN_MB_RELEASE_SCORE: u8 = 40;
/// Timeout for fast interactive cover search endpoints (Deezer, iTunes, CAA index JSON).
const FAST_SEARCH_TIMEOUT: Duration = Duration::from_millis(2500);
/// Positive search cache TTL in RAM.
const SEARCH_CACHE_HIT_TTL: Duration = Duration::from_secs(30 * 60);
/// Negative search cache TTL in RAM so repeated clicks do not stall.
const SEARCH_CACHE_MISS_TTL: Duration = Duration::from_secs(5 * 60);
/// Maximum cached searches retained in RAM.
const SEARCH_CACHE_MAX_ENTRIES: usize = 256;

#[derive(Debug, Clone)]
struct SearchCacheEntry {
    cached_at: Instant,
    candidates: Vec<CoverCandidateDto>,
}

/// Cover Art Archive client that discovers and caches covers locally.
#[derive(Clone)]
pub struct CoverArtArchiveClient {
    pub(crate) http: http::LazyClient,
    /// For URLs that the UI or a store's answer chose.
    pub(crate) chosen_url_http: http::LazyClient,
    pub(crate) cache_dir: PathBuf,
    deezer_base_url: String,
    itunes_base_url: String,
    search_cache: Arc<Mutex<HashMap<String, SearchCacheEntry>>>,
    searches: Arc<SingleFlightLocks<String>>,
    /// The counts of all requests, then one more for each
    /// [`CoverArtArchiveClient::counting_own_answers`] that led to this handle.
    requests: Vec<Arc<RequestCounts>>,
}

/// Requests to the cover stores, and how many of them were answered.
#[derive(Default)]
struct RequestCounts {
    sent: AtomicU64,
    answered: AtomicU64,
}

impl CoverArtArchiveClient {
    pub fn new(cache_dir: impl AsRef<Path>) -> Self {
        Self::with_search_base_urls(
            cache_dir,
            "https://api.deezer.com",
            "https://itunes.apple.com",
        )
    }

    pub fn with_search_base_urls(
        cache_dir: impl AsRef<Path>,
        deezer_base_url: impl Into<String>,
        itunes_base_url: impl Into<String>,
    ) -> Self {
        let timeout = Duration::from_secs(15);

        Self {
            http: http::LazyClient::new(timeout),
            chosen_url_http: http::LazyClient::public(timeout),
            cache_dir: cache_dir.as_ref().to_path_buf(),
            deezer_base_url: deezer_base_url.into().trim_end_matches('/').to_string(),
            itunes_base_url: itunes_base_url.into().trim_end_matches('/').to_string(),
            search_cache: Arc::default(),
            searches: Arc::default(),
            requests: vec![Arc::default()],
        }
    }

    /// A handle to the same client, caches included, that counts its own requests, so that
    /// searches running at the same time do not count for each other. They count for this handle too.
    pub fn counting_own_answers(&self) -> Self {
        let mut handle = self.clone();
        handle.requests.push(Arc::default());
        handle
    }

    /// How many store requests were answered so far: all of them, or only those of this handle
    /// after [`Self::counting_own_answers`]. A search that found nothing and left this unchanged
    /// never reached a store, so it says nothing about whether a cover exists.
    pub fn answered_requests(&self) -> u64 {
        self.request_counts().answered.load(Ordering::Relaxed)
    }

    /// Whether requests went out and not one was answered, as happens without a network.
    pub fn went_unanswered(&self) -> bool {
        self.sent_requests() > 0 && self.answered_requests() == 0
    }

    /// How many requests went out to the cover stores so far, answered or not: also those that
    /// timed out or were refused. Counted like [`Self::answered_requests`]; the retries of a
    /// request count with it, and MusicBrainz, which paces itself, not at all.
    pub fn sent_requests(&self) -> u64 {
        self.request_counts().sent.load(Ordering::Relaxed)
    }

    fn request_counts(&self) -> &RequestCounts {
        &self.requests[self.requests.len() - 1]
    }

    fn note_answer(&self) {
        for counts in &self.requests {
            counts.answered.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Notes the answer to a request for one image. "Not found" is an answer too, while a refusal
    /// or a server error says nothing about the image.
    pub(crate) fn note_image_answer(&self, status: reqwest::StatusCode) {
        if status.is_success() || status == reqwest::StatusCode::NOT_FOUND {
            self.note_answer();
        }
    }

    /// Call it right before a request is sent.
    pub(crate) fn note_sent(&self) {
        for counts in &self.requests {
            counts.sent.fetch_add(1, Ordering::Relaxed);
        }
    }

    async fn read_search_cache(&self, key: &str) -> Option<Vec<CoverCandidateDto>> {
        let mut cache = self.search_cache.lock().await;
        let entry = cache.get(key)?;
        let ttl = if entry.candidates.is_empty() {
            SEARCH_CACHE_MISS_TTL
        } else {
            SEARCH_CACHE_HIT_TTL
        };
        if entry.cached_at.elapsed() < ttl {
            return Some(entry.candidates.clone());
        }
        cache.remove(key);
        None
    }

    async fn write_search_cache(&self, key: String, results: Vec<CoverCandidateDto>) {
        let mut cache = self.search_cache.lock().await;
        if cache.len() >= SEARCH_CACHE_MAX_ENTRIES {
            // Evict oldest entry when capacity is reached.
            if let Some(oldest_key) = cache
                .iter()
                .min_by_key(|(_, entry)| entry.cached_at)
                .map(|(k, _)| k.clone())
            {
                cache.remove(&oldest_key);
            }
        }
        let cached_at = Instant::now();
        cache.insert(
            key,
            SearchCacheEntry {
                cached_at,
                candidates: results,
            },
        );
    }

    /// Searches Deezer, Apple Music and, with `mb`, the Cover Art Archive for covers of an album,
    /// best match first. The year, track count and sample tracks in `ctx` tell apart same-name
    /// artists and titles.
    pub async fn search_cover_candidates_for_album(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Vec<CoverCandidateDto> {
        let cache_key = format!(
            "{}---{}---{:?}---{:?}---{}---{}",
            cover_query::normalize(&clean_album_title(album)),
            cover_query::normalize(&clean_artist_name(artist)),
            ctx.year,
            ctx.track_count,
            ctx.sample_tracks
                .first()
                .map_or_default(|t| cover_query::normalize(t)),
            mb.is_some(),
        );
        // A second search for the same album waits for the first one and reads its result.
        let lock = self.searches.get(&cache_key);
        let _searching = lock.lock().await;
        if let Some(cached) = self.read_search_cache(&cache_key).await {
            debug!("Cover art search cache hit for: '{album}' / '{artist}'");
            return cached;
        }

        let search = self.counting_own_answers();
        let mut found = search.query_stores(album, artist, ctx, mb).await;
        drop_repeated(&mut found);
        for candidate in &mut found {
            candidate.match_score = candidate.score(album, artist, ctx);
        }
        found.sort_by_key(|c| std::cmp::Reverse(c.match_score));
        // Without an answer nothing is known, so the next search asks the stores again.
        if !search.went_unanswered() {
            self.write_search_cache(cache_key, found.clone()).await;
        }
        found
    }

    /// The strictest query runs first. When it finds too little, the looser ones run together
    /// with the MusicBrainz and Cover Art Archive lookup.
    async fn query_stores(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Vec<CoverCandidateDto> {
        let count_at_least = |found: &[CoverCandidateDto], score: u8| {
            let good = found
                .iter()
                .filter(|c| c.score(album, artist, ctx) >= score);
            good.count()
        };
        let ladder = cover_query::query_ladder(album, artist);
        let Some((strictest, looser)) = ladder.split_first() else {
            return Vec::new();
        };
        let mut found = self.query_ladder_rung(strictest).await;
        drop_repeated(&mut found);
        if count_at_least(&found, AUTO_ACCEPT_SCORE) >= ENOUGH_GOOD_CANDIDATES
            || count_at_least(&found, BACKGROUND_AUTO_ACCEPT_SCORE) > 0
        {
            return found;
        }

        let relaxed = async {
            let mut more = Vec::new();
            for query in looser.iter().take(MAX_LADDER_RUNGS - 1) {
                more.extend(self.query_ladder_rung(query).await);
                if count_at_least(&more, AUTO_ACCEPT_SCORE) >= ENOUGH_GOOD_CANDIDATES {
                    break;
                }
            }
            more
        };
        let from_releases = async {
            match mb {
                Some(mb) => self.query_musicbrainz_covers(mb, album, artist, ctx).await,
                None => Vec::new(),
            }
        };
        let (relaxed, from_releases) = tokio::join!(relaxed, from_releases);
        found.extend(relaxed);
        found.extend(from_releases);
        found
    }

    /// Asks Deezer (strict and loose) and iTunes about one step of the query ladder.
    async fn query_ladder_rung(&self, query: &cover_query::CoverQuery) -> Vec<CoverCandidateDto> {
        let album = query.album.replace('"', "");
        let album = album.trim();
        let artist = query.artist.as_deref().unwrap_or_default().replace('"', "");
        let artist = artist.trim();

        let strict = if artist.is_empty() || album.is_empty() {
            String::new()
        } else {
            format!("artist:\"{artist}\" album:\"{album}\"")
        };
        let loose = format!("{artist} {album}");
        let itunes_term = format!("{album} {artist}");
        let (strict, itunes, loose) = tokio::join!(
            self.query_deezer(&strict, album, artist),
            self.query_itunes(&itunes_term, album, artist),
            self.query_deezer(loose.trim(), album, artist),
        );
        strict.into_iter().chain(itunes).chain(loose).collect()
    }
}
