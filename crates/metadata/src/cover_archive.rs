//! Multi-provider album cover search (Deezer, Apple Music / iTunes, MusicBrainz / Cover Art Archive).

use crate::cover_io::ensure_safe_token;
use crate::cover_query::{
    self, AlbumLookupContext, CandidateContext, AUTO_ACCEPT_SCORE, BACKGROUND_AUTO_ACCEPT_SCORE,
    CLOSEST_ACCEPT_SCORE,
};
use crate::http;
use crate::musicbrainz::{MusicBrainzClient, ReleaseCandidateDto};
use crate::net_guard;
use crate::text::{clean_album_title, clean_artist_name, urlencoding};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{watch, Mutex};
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
    pub(crate) http: reqwest::Client,
    pub(crate) cache_dir: PathBuf,
    deezer_base_url: String,
    itunes_base_url: String,
    search_cache: Arc<Mutex<HashMap<String, SearchCacheEntry>>>,
    in_flight_searches: Arc<std::sync::Mutex<HashMap<String, watch::Sender<bool>>>>,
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
        let http = http::build_client(Duration::from_secs(15));

        Self {
            http,
            cache_dir: cache_dir.as_ref().to_path_buf(),
            deezer_base_url: deezer_base_url.into().trim_end_matches('/').to_string(),
            itunes_base_url: itunes_base_url.into().trim_end_matches('/').to_string(),
            search_cache: Arc::new(Mutex::new(HashMap::new())),
            in_flight_searches: Arc::new(std::sync::Mutex::new(HashMap::new())),
        }
    }

    async fn query_deezer(
        &self,
        url: &str,
        default_album: &str,
        default_artist: &str,
    ) -> Vec<CoverCandidateDto> {
        debug!("Searching Deezer covers: {}", url);
        let req = self.http.get(url).send();

        let resp = match tokio::time::timeout(FAST_SEARCH_TIMEOUT, req).await {
            Ok(Ok(r)) => r,
            _ => return Vec::new(),
        };

        if !resp.status().is_success() {
            return Vec::new();
        }

        let json = match resp.json::<serde_json::Value>().await {
            Ok(j) => j,
            Err(_) => return Vec::new(),
        };

        let mut results = Vec::new();
        if let Some(data) = json.get("data").and_then(|d| d.as_array()) {
            for item in data {
                let title = item
                    .get("title")
                    .and_then(|t| t.as_str())
                    .unwrap_or(default_album)
                    .to_string();
                let artist_name = item
                    .get("artist")
                    .and_then(|a| a.get("name"))
                    .and_then(|n| n.as_str())
                    .unwrap_or(default_artist)
                    .to_string();
                let track_count = item
                    .get("nb_tracks")
                    .and_then(|n| n.as_u64())
                    .map(|n| n as usize);
                let tracklist_url = item
                    .get("tracklist")
                    .and_then(|t| t.as_str())
                    .map(str::to_string);
                let cover_xl = item.get("cover_xl").and_then(|c| c.as_str());
                let cover_big = item.get("cover_big").and_then(|c| c.as_str());
                let cover_med = item.get("cover_medium").and_then(|c| c.as_str());

                if let Some(full) = cover_xl.or(cover_big) {
                    let thumb = cover_med.unwrap_or(full);
                    results.push(CoverCandidateDto {
                        source: "Deezer (1000px)".to_string(),
                        title,
                        artist: artist_name,
                        thumbnail_url: thumb.to_string(),
                        full_url: full.to_string(),
                        width: Some(1000),
                        height: Some(1000),
                        match_score: 0,
                        release_mbid: None,
                        release_year: None,
                        track_count,
                        tracklist_url,
                    });
                }
            }
        }
        results
    }

    async fn query_itunes(
        &self,
        url: &str,
        default_album: &str,
        default_artist: &str,
    ) -> Vec<CoverCandidateDto> {
        debug!("Searching iTunes covers: {}", url);
        let req = self.http.get(url).send();

        let resp = match tokio::time::timeout(FAST_SEARCH_TIMEOUT, req).await {
            Ok(Ok(r)) => r,
            _ => return Vec::new(),
        };

        if !resp.status().is_success() {
            return Vec::new();
        }

        let json = match resp.json::<serde_json::Value>().await {
            Ok(j) => j,
            Err(_) => return Vec::new(),
        };

        let mut results = Vec::new();
        if let Some(res_arr) = json.get("results").and_then(|r| r.as_array()) {
            for res in res_arr {
                let title = res
                    .get("collectionName")
                    .and_then(|s| s.as_str())
                    .unwrap_or(default_album)
                    .to_string();
                let artist_name = res
                    .get("artistName")
                    .and_then(|s| s.as_str())
                    .unwrap_or(default_artist)
                    .to_string();
                let track_count = res
                    .get("trackCount")
                    .and_then(|n| n.as_u64())
                    .map(|n| n as usize);
                let release_year = res
                    .get("releaseDate")
                    .and_then(|s| s.as_str())
                    .and_then(|s| s.get(..4))
                    .and_then(|y| y.parse::<i64>().ok());
                if let Some(thumb) = res.get("artworkUrl100").and_then(|s| s.as_str()) {
                    let full = thumb.replace("100x100bb.jpg", "1200x1200bb.jpg");
                    let thumb_300 = thumb.replace("100x100bb.jpg", "300x300bb.jpg");
                    results.push(CoverCandidateDto {
                        source: "Apple Music (1200px)".to_string(),
                        title,
                        artist: artist_name,
                        thumbnail_url: thumb_300,
                        full_url: full,
                        width: Some(1200),
                        height: Some(1200),
                        match_score: 0,
                        release_mbid: None,
                        release_year,
                        track_count,
                        tracklist_url: None,
                    });
                }
            }
        }
        results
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
            add(self.query_ladder_rung(first_rung).await, &mut candidates);
        }

        let strong_top = candidates
            .iter()
            .any(|c| c.match_score >= BACKGROUND_AUTO_ACCEPT_SCORE);
        if count_good(&candidates) < ENOUGH_GOOD_CANDIDATES && !strong_top {
            let rest_ladder_fut = async {
                let mut extra = Vec::new();
                for query in ladder.iter().skip(1).take(MAX_LADDER_RUNGS - 1) {
                    let found = self.query_ladder_rung(query).await;
                    extra.extend(found);
                    if extra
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
                        .count()
                        >= ENOUGH_GOOD_CANDIDATES
                    {
                        break;
                    }
                }
                extra
            };

            let mb_fut = async {
                if let Some(mb) = mb {
                    self.query_musicbrainz_covers_with_context(mb, album, artist, ctx)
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
        self.write_search_cache(cache_key, candidates.clone()).await;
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

    /// Looks releases up on MusicBrainz and checks the Cover Art Archive concurrently for all
    /// qualifying releases. Used for anime/game soundtracks, niche releases, and homonym disambiguation.
    async fn query_musicbrainz_covers_with_context(
        &self,
        mb: &MusicBrainzClient,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
    ) -> Vec<CoverCandidateDto> {
        let Ok(releases) = mb
            .search_releases_with_context(album, artist, &ctx.sample_tracks)
            .await
        else {
            return Vec::new();
        };

        let mut seen_release_keys = HashSet::new();
        let mut selected = Vec::new();
        for release in releases {
            if selected.len() >= MAX_MB_RELEASES {
                break;
            }
            let release_year = release
                .date
                .as_deref()
                .and_then(|d| d.get(..4))
                .and_then(|y| y.parse::<i64>().ok());
            let cand_ctx = CandidateContext {
                title: &release.title,
                artist: &release.artist,
                year: release_year,
                track_count: release.track_count,
                release_mbid: Some(&release.mbid),
            };
            let score = cover_query::match_score_with_context(album, artist, ctx, &cand_ctx);
            if score < MIN_MB_RELEASE_SCORE {
                continue;
            }
            let dedup_key = (
                cover_query::normalize(&release.title),
                cover_query::normalize(&release.artist),
                release.track_count,
            );
            if !seen_release_keys.insert(dedup_key) {
                continue;
            }
            selected.push(release);
        }

        let mut join_set = JoinSet::new();
        for release in selected {
            let this = self.clone();
            join_set.spawn(async move { this.caa_front_candidate(&release).await });
        }

        let mut out = Vec::new();
        while let Some(res) = join_set.join_next().await {
            if let Ok(Some(cand)) = res {
                out.push(cand);
            }
        }
        out
    }

    /// Reads the Cover Art Archive index of a release. `None` when it has no images.
    async fn caa_front_candidate(
        &self,
        release: &ReleaseCandidateDto,
    ) -> Option<CoverCandidateDto> {
        ensure_safe_token(&release.mbid).ok()?;
        let url = format!("https://coverartarchive.org/release/{}", release.mbid);
        let json = self.get_json(&url).await?;
        let images = json.get("images")?.as_array()?;
        let image = images
            .iter()
            .find(|i| i.get("front").and_then(|f| f.as_bool()) == Some(true))
            .or_else(|| images.first())?;
        let https = |s: &str| s.replacen("http://", "https://", 1);
        let full = https(image.get("image")?.as_str()?);
        let thumb = image
            .get("thumbnails")
            .and_then(|t| t.get("500").or_else(|| t.get("large")))
            .and_then(|t| t.as_str())
            .map(https)
            .unwrap_or_else(|| full.clone());
        let release_year = release
            .date
            .as_deref()
            .and_then(|d| d.get(..4))
            .and_then(|y| y.parse::<i64>().ok());
        Some(CoverCandidateDto {
            source: "Cover Art Archive".to_string(),
            title: release.title.clone(),
            artist: release.artist.clone(),
            thumbnail_url: thumb,
            full_url: full,
            width: None,
            height: None,
            match_score: 0,
            release_mbid: Some(release.mbid.clone()),
            release_year,
            track_count: release.track_count,
            tracklist_url: None,
        })
    }

    /// Public URL of the front cover of a release (after redirects), or `None` when the
    /// Cover Art Archive has none. Used for Discord, which needs a direct public image URL.
    pub async fn release_front_url(&self, mbid: &str) -> Option<String> {
        ensure_safe_token(mbid).ok()?;
        let url = format!("https://coverartarchive.org/release/{mbid}/front-500");
        let resp = tokio::time::timeout(FAST_SEARCH_TIMEOUT, self.http.head(&url).send())
            .await
            .ok()?
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let final_url = resp.url().as_str();
        final_url
            .starts_with("https://")
            .then(|| final_url.to_string())
    }

    /// Returns the best cover only when it really is the wanted album
    /// (`match_score >= AUTO_ACCEPT_SCORE`).
    pub async fn find_best_cover(
        &self,
        album: &str,
        artist: &str,
        title_hint: Option<&str>,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        self.find_best_cover_for_album(
            album,
            artist,
            title_hint,
            &AlbumLookupContext::default(),
            mb,
        )
        .await
    }

    /// Context-aware best cover lookup (`match_score >= AUTO_ACCEPT_SCORE`) for single-album auto-fetch
    /// and Discord Rich Presence.
    pub async fn find_best_cover_for_album(
        &self,
        album: &str,
        artist: &str,
        title_hint: Option<&str>,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        if !cover_query::is_unknown_album(album) {
            let candidates = self
                .search_cover_candidates_for_album(album, artist, ctx, mb)
                .await;
            if let Some(best) = candidates
                .into_iter()
                .find(|c| c.match_score >= AUTO_ACCEPT_SCORE)
            {
                return Some(best);
            }
        }
        let title = title_hint?.trim();
        if title.is_empty() || cover_query::is_neutral_artist(&clean_artist_name(artist)) {
            return None;
        }
        self.find_cover_by_song(artist, title).await
    }

    /// Closest release for Discord Rich Presence when no candidate reaches `AUTO_ACCEPT_SCORE`
    /// (e.g. an edition album whose parent release exists online under another artist credit and
    /// track count). Re-ranks the cached [`Self::search_cover_candidates_for_album`] results with
    /// [`cover_query::closest_match_score`]; ties prefer the closest release year.
    pub async fn find_closest_cover_for_album(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        let candidates = self
            .search_cover_candidates_for_album(album, artist, ctx, mb)
            .await;
        candidates
            .into_iter()
            .filter_map(|c| {
                let score = cover_query::closest_match_score(album, artist, &c.title, &c.artist);
                (score >= CLOSEST_ACCEPT_SCORE).then_some((score, c))
            })
            .min_by_key(|(score, c)| {
                let year_gap = match (ctx.year, c.release_year) {
                    (Some(a), Some(b)) => (a - b).abs(),
                    _ => i64::MAX,
                };
                (std::cmp::Reverse(*score), year_gap)
            })
            .map(|(_, c)| c)
    }

    /// Stricter lookup for unattended background cover fetching (`BACKGROUND_AUTO_ACCEPT_SCORE = 90`).
    /// Prevents homonym/short-name mistakes by refusing neutral artists (without a verified MBID),
    /// rejecting close-tie different covers, and verifying against album track titles when ambiguous.
    pub async fn find_high_confidence_cover(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        if cover_query::is_unknown_album(album) {
            return None;
        }
        let has_mbid = ctx
            .release_mbid
            .as_deref()
            .is_some_and(|m| !m.trim().is_empty());
        if cover_query::is_neutral_artist(&clean_artist_name(artist)) && !has_mbid {
            return None;
        }

        let candidates = self
            .search_cover_candidates_for_album(album, artist, ctx, mb)
            .await;
        let top = candidates.first()?;
        if top.match_score < BACKGROUND_AUTO_ACCEPT_SCORE {
            return None;
        }

        let has_close_conflict = candidates.iter().skip(1).any(|other| {
            other.full_url != top.full_url
                && top.match_score.saturating_sub(other.match_score) <= 6
                && cover_query::normalize(&other.title) != cover_query::normalize(&top.title)
        });
        let needs_track_verification = cover_query::is_ambiguity_prone(album, artist)
            || has_close_conflict
            || top.match_score < 95;

        if needs_track_verification && !ctx.sample_tracks.is_empty() {
            let track_verified = self
                .verify_candidate_tracks(top, &ctx.sample_tracks, mb)
                .await;
            match track_verified {
                Some(true) => return Some(top.clone()),
                Some(false) => return None,
                None if has_close_conflict || cover_query::is_ambiguity_prone(album, artist) => {
                    return None
                }
                None => {}
            }
        } else if has_close_conflict {
            return None;
        }

        Some(top.clone())
    }

    async fn verify_candidate_tracks(
        &self,
        cand: &CoverCandidateDto,
        sample_tracks: &[String],
        mb: Option<&MusicBrainzClient>,
    ) -> Option<bool> {
        if let (Some(mbid), Some(mb)) = (cand.release_mbid.as_deref(), mb) {
            return mb.release_matches_sample_tracks(mbid, sample_tracks).await;
        }
        let tracklist_url = cand.tracklist_url.as_deref()?;
        if !tracklist_url.starts_with(&self.deezer_base_url)
            && net_guard::ensure_public_https_url(tracklist_url)
                .await
                .is_err()
        {
            return None;
        }
        let json = self.get_json(tracklist_url).await?;
        let data = json.get("data")?.as_array()?;
        let wanted: HashSet<String> = sample_tracks
            .iter()
            .map(|t| cover_query::normalize(&clean_album_title(t)))
            .filter(|t| t.len() >= 3)
            .collect();
        if wanted.is_empty() {
            return None;
        }
        let matched = data.iter().any(|item| {
            item.get("title")
                .and_then(|t| t.as_str())
                .map(|t| wanted.contains(&cover_query::normalize(&clean_album_title(t))))
                .unwrap_or(false)
        });
        Some(matched)
    }

    /// Single-song cover lookup: tries iTunes first, then falls back to Deezer track search,
    /// accepting only a track whose title and artist match.
    async fn find_cover_by_song(&self, artist: &str, title: &str) -> Option<CoverCandidateDto> {
        let cleaned_artist = clean_artist_name(artist);
        let wanted_title = cover_query::normalize(&clean_album_title(title));

        if let Some(cand) = self
            .find_itunes_cover_by_song(artist, &cleaned_artist, title, &wanted_title)
            .await
        {
            return Some(cand);
        }

        self.find_deezer_cover_by_song(artist, &cleaned_artist, title, &wanted_title)
            .await
    }

    async fn find_itunes_cover_by_song(
        &self,
        artist: &str,
        cleaned_artist: &str,
        title: &str,
        wanted_title: &str,
    ) -> Option<CoverCandidateDto> {
        let term = format!("{cleaned_artist} {title}");
        let url = format!(
            "{}/search?term={}&entity=song&limit=10",
            self.itunes_base_url,
            urlencoding::encode(term.trim())
        );
        let json = self.get_json(&url).await?;
        json.get("results")?.as_array()?.iter().find_map(|res| {
            let track = res.get("trackName")?.as_str()?;
            let track_artist = res.get("artistName")?.as_str()?;
            if cover_query::normalize(&clean_album_title(track)) != wanted_title
                || !cover_query::artists_match(artist, track_artist)
            {
                return None;
            }
            let thumb = res.get("artworkUrl100")?.as_str()?;
            let track_count = res
                .get("trackCount")
                .and_then(|n| n.as_u64())
                .map(|n| n as usize);
            let release_year = res
                .get("releaseDate")
                .and_then(|s| s.as_str())
                .and_then(|s| s.get(..4))
                .and_then(|y| y.parse::<i64>().ok());
            Some(CoverCandidateDto {
                source: "Apple Music (1200px)".to_string(),
                title: res
                    .get("collectionName")
                    .and_then(|s| s.as_str())
                    .unwrap_or(track)
                    .to_string(),
                artist: track_artist.to_string(),
                thumbnail_url: thumb.replace("100x100bb.jpg", "300x300bb.jpg"),
                full_url: thumb.replace("100x100bb.jpg", "1200x1200bb.jpg"),
                width: Some(1200),
                height: Some(1200),
                match_score: 90,
                release_mbid: None,
                release_year,
                track_count,
                tracklist_url: None,
            })
        })
    }

    async fn find_deezer_cover_by_song(
        &self,
        artist: &str,
        cleaned_artist: &str,
        title: &str,
        wanted_title: &str,
    ) -> Option<CoverCandidateDto> {
        let query = format!("artist:\"{}\" track:\"{}\"", cleaned_artist, title.trim());
        let url = format!(
            "{}/search/track?q={}&limit=10",
            self.deezer_base_url,
            urlencoding::encode(&query)
        );
        let json = self.get_json(&url).await?;
        json.get("data")?.as_array()?.iter().find_map(|res| {
            let track = res.get("title")?.as_str()?;
            let track_artist = res.get("artist")?.get("name")?.as_str()?;
            if cover_query::normalize(&clean_album_title(track)) != wanted_title
                || !cover_query::artists_match(artist, track_artist)
            {
                return None;
            }
            let album_obj = res.get("album")?;
            let full = album_obj
                .get("cover_xl")
                .or_else(|| album_obj.get("cover_big"))
                .or_else(|| album_obj.get("cover_medium"))
                .and_then(|v| v.as_str())?
                .replacen("http://", "https://", 1);
            let thumb = album_obj
                .get("cover_medium")
                .or_else(|| album_obj.get("cover_big"))
                .and_then(|v| v.as_str())
                .map(|s| s.replacen("http://", "https://", 1))
                .unwrap_or_else(|| full.clone());
            Some(CoverCandidateDto {
                source: "Deezer (1000px)".to_string(),
                title: album_obj
                    .get("title")
                    .and_then(|s| s.as_str())
                    .unwrap_or(track)
                    .to_string(),
                artist: track_artist.to_string(),
                thumbnail_url: thumb,
                full_url: full,
                width: Some(1000),
                height: Some(1000),
                match_score: 90,
                release_mbid: None,
                release_year: None,
                track_count: None,
                tracklist_url: None,
            })
        })
    }

    /// GET with the fast interactive search timeout; `None` on any failure.
    async fn get_json(&self, url: &str) -> Option<serde_json::Value> {
        let resp = tokio::time::timeout(FAST_SEARCH_TIMEOUT, self.http.get(url).send())
            .await
            .ok()?
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        resp.json().await.ok()
    }
}
