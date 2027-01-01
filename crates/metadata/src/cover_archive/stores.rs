//! Cover search in the Deezer and Apple Music catalogues.

use super::*;
use serde_json::Value;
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

/// A picture in two sizes.
pub(super) struct StoreArt {
    pub full_url: String,
    pub thumbnail_url: String,
}

/// The cover of an iTunes album or song.
pub(super) fn itunes_art(entry: &Value) -> Option<StoreArt> {
    let art = entry["artworkUrl100"].as_str()?;
    Some(StoreArt {
        full_url: art.replace("100x100bb.jpg", "1200x1200bb.jpg"),
        thumbnail_url: art.replace("100x100bb.jpg", "300x300bb.jpg"),
    })
}

/// The cover of a Deezer album.
pub(super) fn deezer_art(album: &Value) -> Option<StoreArt> {
    let secure = |name: &str| Some(album[name].as_str()?.replacen("http://", "https://", 1));
    let medium = secure("cover_medium");
    let full_url = secure("cover_xl")
        .or_else(|| secure("cover_big"))
        .or_else(|| medium.clone())?;
    Some(StoreArt {
        thumbnail_url: medium.unwrap_or_else(|| full_url.clone()),
        full_url,
    })
}

fn text_or(value: &Value, default: &str) -> String {
    value.as_str().unwrap_or(default).to_string()
}

fn count(value: &Value) -> Option<usize> {
    value.as_u64().map(|n| n as usize)
}

/// An iTunes album or song; the defaults stand in for names it lacks.
fn itunes_candidate(entry: &Value, title: &str, artist: &str) -> Option<CoverCandidateDto> {
    let art = itunes_art(entry)?;
    Some(CoverCandidateDto {
        source: "Apple Music (1200px)".to_string(),
        title: text_or(&entry["collectionName"], title),
        artist: text_or(&entry["artistName"], artist),
        thumbnail_url: art.thumbnail_url,
        full_url: art.full_url,
        width: Some(1200),
        height: Some(1200),
        match_score: 0,
        release_mbid: None,
        release_year: year_of(entry["releaseDate"].as_str()),
        track_count: count(&entry["trackCount"]),
        tracklist_url: None,
    })
}

/// A Deezer album; `title` stands in for a missing one.
fn deezer_candidate(album: &Value, title: &str, artist: String) -> Option<CoverCandidateDto> {
    let art = deezer_art(album)?;
    Some(CoverCandidateDto {
        source: "Deezer (1000px)".to_string(),
        title: text_or(&album["title"], title),
        artist,
        thumbnail_url: art.thumbnail_url,
        full_url: art.full_url,
        width: Some(1000),
        height: Some(1000),
        match_score: 0,
        release_mbid: None,
        release_year: None,
        track_count: count(&album["nb_tracks"]),
        tracklist_url: album["tracklist"].as_str().map(str::to_string),
    })
}

/// The song a cover is wanted for.
struct WantedSong<'a> {
    artist: &'a str,
    /// Without bracketed notes.
    search_artist: String,
    title: &'a str,
    normalized_title: String,
}

impl WantedSong<'_> {
    fn is(&self, title: &str, artist: &str) -> bool {
        cover_query::normalize(&clean_album_title(title)) == self.normalized_title
            && cover_query::artists_match(self.artist, artist)
    }
}

impl CoverArtArchiveClient {
    /// Albums Deezer finds for `query`. An empty query finds nothing.
    pub(super) async fn query_deezer(
        &self,
        query: &str,
        default_album: &str,
        default_artist: &str,
    ) -> Vec<CoverCandidateDto> {
        if query.is_empty() {
            return Vec::new();
        }
        let url = format!(
            "{}/search/album?q={}&limit=10",
            self.deezer_base_url,
            urlencoding::encode(query)
        );
        let json = self.get_json(&url).await.unwrap_or_default();
        let albums = json["data"].as_array().into_iter().flatten();
        albums
            .filter_map(|album| {
                let artist = text_or(&album["artist"]["name"], default_artist);
                deezer_candidate(album, default_album, artist)
            })
            .collect()
    }

    /// Albums iTunes finds for `term`. An empty term finds nothing.
    pub(super) async fn query_itunes(
        &self,
        term: &str,
        default_album: &str,
        default_artist: &str,
    ) -> Vec<CoverCandidateDto> {
        let term = term.trim();
        if term.is_empty() {
            return Vec::new();
        }
        let url = format!(
            "{}/search?term={}&entity=album&limit=8",
            self.itunes_base_url,
            urlencoding::encode(term)
        );
        let json = self.get_json(&url).await.unwrap_or_default();
        let albums = json["results"].as_array().into_iter().flatten();
        albums
            .filter_map(|album| itunes_candidate(album, default_album, default_artist))
            .collect()
    }

    /// Whether the release of the candidate has one of the sample tracks; `None` when unknown.
    pub(super) async fn verify_candidate_tracks(
        &self,
        cand: &CoverCandidateDto,
        sample_tracks: &[String],
        mb: Option<&MusicBrainzClient>,
    ) -> Option<bool> {
        if let (Some(mbid), Some(mb)) = (cand.release_mbid.as_deref(), mb) {
            return mb.release_matches_sample_tracks(mbid, sample_tracks).await;
        }
        let wanted = cover_query::SampleTitles::new(sample_tracks)?;
        let tracklist_url = cand.tracklist_url.as_deref()?;
        let http = if has_same_origin(tracklist_url, &self.deezer_base_url) {
            &self.http
        } else {
            net_guard::ensure_public_https_url(tracklist_url)
                .await
                .ok()?;
            &self.chosen_url_http
        };
        let json = self
            .ask_store(http.client().ok()?.get(tracklist_url))
            .await?;
        Some(wanted.is_on(json["data"].as_array()?))
    }

    /// Cover of one song: the store's song entry, or else the single or EP named after it.
    /// Only a title and artist that both match are accepted.
    pub async fn find_song_cover(&self, artist: &str, title: &str) -> Option<CoverCandidateDto> {
        let song = WantedSong {
            artist: artist.trim(),
            search_artist: clean_artist_name(artist.trim()),
            title: title.trim(),
            normalized_title: cover_query::normalize(&clean_album_title(title.trim())),
        };
        if song.title.is_empty() || cover_query::is_neutral_artist(&song.search_artist) {
            return None;
        }
        let in_stores = first_found(
            self.find_itunes_cover_by_song(&song),
            self.find_deezer_cover_by_song(&song),
        );
        let cover = match in_stores.await {
            Some(cover) => cover,
            None => self.find_single_named_after_song(&song).await?,
        };
        Some(CoverCandidateDto {
            match_score: 90,
            ..cover
        })
    }

    /// The song searches of some stores romanise Japanese titles, while the single named after
    /// the song keeps the original one.
    async fn find_single_named_after_song(
        &self,
        song: &WantedSong<'_>,
    ) -> Option<CoverCandidateDto> {
        let term = format!("{} {}", song.search_artist, song.title);
        let albums = self.query_itunes(&term, "", "").await;
        albums.into_iter().find(|album| {
            let name = album
                .title
                .strip_suffix(" - Single")
                .or_else(|| album.title.strip_suffix(" - EP"))
                .unwrap_or(&album.title);
            song.is(name, &album.artist)
        })
    }

    async fn find_itunes_cover_by_song(&self, song: &WantedSong<'_>) -> Option<CoverCandidateDto> {
        let term = format!("{} {}", song.search_artist, song.title);
        let url = format!(
            "{}/search?term={}&entity=song&limit=10",
            self.itunes_base_url,
            urlencoding::encode(&term)
        );
        let json = self.get_json(&url).await?;
        json["results"].as_array()?.iter().find_map(|entry| {
            let (title, artist) = (entry["trackName"].as_str()?, entry["artistName"].as_str()?);
            if !song.is(title, artist) {
                return None;
            }
            itunes_candidate(entry, title, artist)
        })
    }

    async fn find_deezer_cover_by_song(&self, song: &WantedSong<'_>) -> Option<CoverCandidateDto> {
        let query = format!("artist:\"{}\" track:\"{}\"", song.search_artist, song.title);
        let url = format!(
            "{}/search/track?q={}&limit=10",
            self.deezer_base_url,
            urlencoding::encode(&query)
        );
        let json = self.get_json(&url).await?;
        json["data"].as_array()?.iter().find_map(|entry| {
            let (title, artist) = (entry["title"].as_str()?, entry["artist"]["name"].as_str()?);
            if !song.is(title, artist) {
                return None;
            }
            deezer_candidate(&entry["album"], title, artist.to_string())
        })
    }

    /// [`Self::ask_store`] for the address of a fixed host.
    pub(super) async fn get_json(&self, url: &str) -> Option<Value> {
        self.ask_store(self.http.client().ok()?.get(url)).await
    }

    /// Sends a request with the fast interactive search timeout; `None` on any failure.
    pub(super) async fn ask_store(&self, request: reqwest::RequestBuilder) -> Option<Value> {
        self.note_sent();
        let answer = tokio::time::timeout(FAST_SEARCH_TIMEOUT, async {
            let response = request.send().await.ok()?.error_for_status().ok()?;
            response.json::<Value>().await.ok()
        });
        let json = answer.await.ok()??;
        // Over its request limit Deezer answers "200 OK" with an error instead of `data`.
        if json.get("error").is_some() {
            return None;
        }
        self.note_answer();
        Some(json)
    }
}
