//! Cover search in the Deezer and Apple Music catalogues.

use super::*;
use std::future::Future;

/// Asks both at once. The answer of `preferred` wins and, when it is a hit, does not wait for
/// `fallback`.
async fn first_found<T>(
    preferred: impl Future<Output = Option<T>>,
    fallback: impl Future<Output = Option<T>>,
) -> Option<T> {
    tokio::pin!(preferred, fallback);
    tokio::select! {
        biased;
        found = &mut preferred => match found {
            Some(found) => Some(found),
            None => fallback.await,
        },
        found = &mut fallback => preferred.await.or(found),
    }
}

/// Whether both URLs have the same scheme, host and port.
fn has_same_origin(a: &str, b: &str) -> bool {
    match (reqwest::Url::parse(a), reqwest::Url::parse(b)) {
        (Ok(a), Ok(b)) => a.origin() == b.origin(),
        _ => false,
    }
}

impl CoverArtArchiveClient {
    pub(super) async fn query_deezer(
        &self,
        url: &str,
        default_album: &str,
        default_artist: &str,
    ) -> Vec<CoverCandidateDto> {
        debug!("Searching Deezer covers: {}", url);
        let Some(json) = self.get_json(url).await else {
            return Vec::new();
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

    pub(super) async fn query_itunes(
        &self,
        url: &str,
        default_album: &str,
        default_artist: &str,
    ) -> Vec<CoverCandidateDto> {
        debug!("Searching iTunes covers: {}", url);
        let Some(json) = self.get_json(url).await else {
            return Vec::new();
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

    pub(super) async fn verify_candidate_tracks(
        &self,
        cand: &CoverCandidateDto,
        sample_tracks: &[String],
        mb: Option<&MusicBrainzClient>,
    ) -> Option<bool> {
        if let (Some(mbid), Some(mb)) = (cand.release_mbid.as_deref(), mb) {
            return mb.release_matches_sample_tracks(mbid, sample_tracks).await;
        }
        let tracklist_url = cand.tracklist_url.as_deref()?;
        let json = if has_same_origin(tracklist_url, &self.deezer_base_url) {
            self.get_json(tracklist_url).await?
        } else {
            net_guard::ensure_public_https_url(tracklist_url)
                .await
                .ok()?;
            self.get_json_with(&self.chosen_url_http, tracklist_url)
                .await?
        };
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

    /// Cover of one song: the store's song entry, or else the single or EP named after it.
    /// Only a title and artist that both match are accepted.
    pub async fn find_song_cover(&self, artist: &str, title: &str) -> Option<CoverCandidateDto> {
        let (artist, title) = (artist.trim(), title.trim());
        if title.is_empty() || cover_query::is_neutral_artist(&clean_artist_name(artist)) {
            return None;
        }
        let cleaned_artist = clean_artist_name(artist);
        let wanted_title = cover_query::normalize(&clean_album_title(title));

        let itunes = self.find_itunes_cover_by_song(artist, &cleaned_artist, title, &wanted_title);
        let deezer = self.find_deezer_cover_by_song(artist, &cleaned_artist, title, &wanted_title);
        if let Some(cand) = first_found(itunes, deezer).await {
            return Some(cand);
        }
        self.find_single_named_after_song(artist, &cleaned_artist, title, &wanted_title)
            .await
    }

    /// The song searches of some stores romanise Japanese titles, while the single named after
    /// the song keeps the original one.
    async fn find_single_named_after_song(
        &self,
        artist: &str,
        cleaned_artist: &str,
        title: &str,
        wanted_title: &str,
    ) -> Option<CoverCandidateDto> {
        let term = format!("{cleaned_artist} {title}");
        let url = format!(
            "{}/search?term={}&entity=album&limit=8",
            self.itunes_base_url,
            urlencoding::encode(term.trim())
        );
        self.query_itunes(&url, "", "")
            .await
            .into_iter()
            .find(|cand| {
                let name = cand
                    .title
                    .strip_suffix(" - Single")
                    .or_else(|| cand.title.strip_suffix(" - EP"))
                    .unwrap_or(&cand.title);
                cover_query::normalize(&clean_album_title(name)) == wanted_title
                    && cover_query::artists_match(artist, &cand.artist)
            })
            .map(|cand| CoverCandidateDto {
                match_score: 90,
                ..cand
            })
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
    pub(super) async fn get_json(&self, url: &str) -> Option<serde_json::Value> {
        self.get_json_with(&self.http, url).await
    }

    async fn get_json_with(&self, http: &http::LazyClient, url: &str) -> Option<serde_json::Value> {
        let request = http.client().ok()?.get(url);
        self.note_sent();
        let resp = tokio::time::timeout(FAST_SEARCH_TIMEOUT, request.send())
            .await
            .ok()?
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        self.note_answer();
        resp.json().await.ok()
    }
}
