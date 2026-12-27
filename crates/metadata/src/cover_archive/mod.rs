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
use crate::text::{clean_album_title, clean_artist_name, urlencoding};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, watch};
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

fn count_good(candidates: &[CoverCandidateDto]) -> usize {
    candidates
        .iter()
        .filter(|c| c.match_score >= AUTO_ACCEPT_SCORE)
        .count()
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
    in_flight_searches: Arc<std::sync::Mutex<HashMap<String, watch::Sender<bool>>>>,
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

struct InFlightSearchGuard {
    key: String,
    tx: watch::Sender<bool>,
    map: Arc<std::sync::Mutex<HashMap<String, watch::Sender<bool>>>>,
}

impl Drop for InFlightSearchGuard {
    fn drop(&mut self) {
        {
            let mut map = self.map.lock().unwrap_or_else(|p| p.into_inner());
            map.remove(&self.key);
        }
        let _ = self.tx.send(true);
    }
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
            search_cache: Arc::new(Mutex::new(HashMap::new())),
            in_flight_searches: Arc::new(std::sync::Mutex::new(HashMap::new())),
            requests: vec![Arc::default()],
        }
    }

    /// Searches Deezer and Apple Music (iTunes) for cover candidates, in the style of the
    /// Poweramp Cover Art Picker. See [`Self::search_cover_candidates_with`].
    pub async fn search_cover_candidates(
        &self,
        album: &str,
        artist: &str,
    ) -> Vec<CoverCandidateDto> {
        self.search_cover_candidates_with(album, artist, None).await
    }

    /// Searches for cover candidates without extra album verification context.
    pub async fn search_cover_candidates_with(
        &self,
        album: &str,
        artist: &str,
        mb: Option<&MusicBrainzClient>,
    ) -> Vec<CoverCandidateDto> {
        self.search_cover_candidates_for_album(album, artist, &AlbumLookupContext::default(), mb)
            .await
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
        cache.insert(
            key,
            SearchCacheEntry {
                cached_at: Instant::now(),
                candidates: results,
            },
        );
    }

    /// Searches for cover candidates using album year, track count and sample tracks to
    /// disambiguate same-name artists and titles. Rung 1 runs first; if needed, remaining ladder
    /// rungs run concurrently with MusicBrainz/Cover Art Archive discovery.
    pub async fn search_cover_candidates_for_album(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Vec<CoverCandidateDto> {
        let ladder = cover_query::query_ladder(album, artist);
        if ladder.is_empty() {
            return Vec::new();
        }

        let cache_key = format!(
            "{}---{}---{:?}---{:?}---{}---{}",
            cover_query::normalize(&clean_album_title(album)),
            cover_query::normalize(&clean_artist_name(artist)),
            ctx.year,
            ctx.track_count,
            ctx.sample_tracks
                .first()
                .map(|t| cover_query::normalize(t))
                .unwrap_or_default(),
            mb.is_some(),
        );
        if let Some(cached) = self.read_search_cache(&cache_key).await {
            debug!("Cover art search cache hit for: '{album}' / '{artist}'");
            return cached;
        }

        // Single-flight: if another caller is already querying the exact same cache key, wait for
        // its result to populate `search_cache` instead of repeating identical HTTP requests.
        let _in_flight_guard = loop {
            let existing = {
                let mut map = self
                    .in_flight_searches
                    .lock()
                    .unwrap_or_else(|p| p.into_inner());
                if let Some(tx) = map.get(&cache_key) {
                    Err(tx.subscribe())
                } else {
                    let (tx, _rx) = watch::channel(false);
                    map.insert(cache_key.clone(), tx.clone());
                    Ok(InFlightSearchGuard {
                        key: cache_key.clone(),
                        tx,
                        map: Arc::clone(&self.in_flight_searches),
                    })
                }
            };
            match existing {
                Ok(guard) => {
                    if let Some(cached) = self.read_search_cache(&cache_key).await {
                        return cached;
                    }
                    break guard;
                }
                Err(mut rx) => {
                    if !*rx.borrow() {
                        let _ = rx.changed().await;
                    }
                    if let Some(cached) = self.read_search_cache(&cache_key).await {
                        debug!("Cover art search single-flight hit for: '{album}' / '{artist}'");
                        return cached;
                    }
                }
            }
        };

        let search = self.counting_own_answers();
        let mut candidates: Vec<CoverCandidateDto> = Vec::new();
        let mut seen_urls = HashSet::new();
        let mut add = |found: Vec<CoverCandidateDto>, candidates: &mut Vec<CoverCandidateDto>| {
            for mut cand in found {
                if !seen_urls.insert(cand.full_url.clone()) {
                    continue;
                }
                let cand_ctx = CandidateContext {
                    title: &cand.title,
                    artist: &cand.artist,
                    year: cand.release_year,
                    track_count: cand.track_count,
                    release_mbid: cand.release_mbid.as_deref(),
                };
                cand.match_score =
                    cover_query::match_score_with_context(album, artist, ctx, &cand_ctx);
                candidates.push(cand);
            }
        };

        // Run strict rung 1 concurrently across Deezer & iTunes first.
        if let Some(first_rung) = ladder.first() {
            add(search.query_ladder_rung(first_rung).await, &mut candidates);
        }

        let strong_top = candidates
            .iter()
            .any(|c| c.match_score >= BACKGROUND_AUTO_ACCEPT_SCORE);
        if count_good(&candidates) < ENOUGH_GOOD_CANDIDATES && !strong_top {
            let rest_ladder_fut = async {
                let mut extra = Vec::new();
                let mut good = 0;
                for query in ladder.iter().skip(1).take(MAX_LADDER_RUNGS - 1) {
                    let found = search.query_ladder_rung(query).await;
                    good += found
                        .iter()
                        .filter(|cand| {
                            let cand_ctx = CandidateContext {
                                title: &cand.title,
                                artist: &cand.artist,
                                year: cand.release_year,
                                track_count: cand.track_count,
                                release_mbid: cand.release_mbid.as_deref(),
                            };
                            cover_query::match_score_with_context(album, artist, ctx, &cand_ctx)
                                >= AUTO_ACCEPT_SCORE
                        })
                        .count();
                    extra.extend(found);
                    if good >= ENOUGH_GOOD_CANDIDATES {
                        break;
                    }
                }
                extra
            };

            let mb_fut = async {
                if let Some(mb) = mb {
                    search
                        .query_musicbrainz_covers_with_context(mb, album, artist, ctx)
                        .await
                } else {
                    Vec::new()
                }
            };

            let (ladder_more, mb_more) = tokio::join!(rest_ladder_fut, mb_fut);
            add(ladder_more, &mut candidates);
            add(mb_more, &mut candidates);
        }

        candidates.sort_by_key(|c| std::cmp::Reverse(c.match_score));
        // Without an answer nothing is known, so the next search asks the stores again.
        if !search.went_unanswered() {
            self.write_search_cache(cache_key, candidates.clone()).await;
        }
        candidates
    }

    /// Asks Deezer (strict and loose) and iTunes about one step of the query ladder.
    async fn query_ladder_rung(&self, query: &cover_query::CoverQuery) -> Vec<CoverCandidateDto> {
        let album = query.album.replace('"', "");
        let album = album.trim();
        let artist = query.artist.as_deref().unwrap_or_default().replace('"', "");
        let artist = artist.trim();

        let deezer_strict = (!artist.is_empty() && !album.is_empty()).then(|| {
            let q = format!("artist:\"{artist}\" album:\"{album}\"");
            format!(
                "{}/search/album?q={}&limit=10",
                self.deezer_base_url,
                urlencoding::encode(&q)
            )
        });
        let loose = format!("{artist} {album}").trim().to_string();
        let deezer_loose = (!loose.is_empty()).then(|| {
            format!(
                "{}/search/album?q={}&limit=10",
                self.deezer_base_url,
                urlencoding::encode(&loose)
            )
        });
        let itunes_term = format!("{album} {artist}").trim().to_string();
        let itunes = (!itunes_term.is_empty()).then(|| {
            format!(
                "{}/search?term={}&entity=album&limit=8",
                self.itunes_base_url,
                urlencoding::encode(&itunes_term)
            )
        });

        let (strict, itunes, loose) = tokio::join!(
            async {
                match &deezer_strict {
                    Some(url) => self.query_deezer(url, album, artist).await,
                    None => Vec::new(),
                }
            },
            async {
                match &itunes {
                    Some(url) => self.query_itunes(url, album, artist).await,
                    None => Vec::new(),
                }
            },
            async {
                match &deezer_loose {
                    Some(url) => self.query_deezer(url, album, artist).await,
                    None => Vec::new(),
                }
            }
        );
        strict.into_iter().chain(itunes).chain(loose).collect()
    }
}
