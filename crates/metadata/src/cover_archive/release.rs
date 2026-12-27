//! The release cover of a song from YouTube.

use super::*;
use domain::release_match::{ReleaseQuery, StoreRegion, StoreSong, WantedRelease};
use serde_json::Value;

/// How a search for a release cover ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReleaseCover {
    Found {
        full_url: String,
        thumbnail_url: String,
    },
    NotFound,
    /// A store gave no answer, so there may still be a cover.
    Unanswered,
}

fn text(value: &Value, name: &str) -> Option<String> {
    Some(value.get(name)?.as_str()?.to_string())
}

fn itunes_song(entry: &Value) -> Option<StoreSong> {
    let art = text(entry, "artworkUrl100")?;
    Some(StoreSong {
        title: text(entry, "trackName")?,
        artist: text(entry, "artistName")?,
        album: text(entry, "collectionName").unwrap_or_default(),
        duration_ms: entry.get("trackTimeMillis")?.as_u64()?,
        cover_url: art.replace("100x100bb.jpg", "1200x1200bb.jpg"),
        thumbnail_url: art.replace("100x100bb.jpg", "300x300bb.jpg"),
    })
}

fn deezer_song(entry: &Value) -> Option<StoreSong> {
    let album = entry.get("album")?;
    let secure = |url: String| url.replacen("http://", "https://", 1);
    let cover_url = secure(text(album, "cover_xl").or_else(|| text(album, "cover_big"))?);
    Some(StoreSong {
        title: text(entry, "title")?,
        artist: text(entry.get("artist")?, "name")?,
        album: text(album, "title").unwrap_or_default(),
        duration_ms: entry.get("duration")?.as_u64()? * 1000,
        thumbnail_url: text(album, "cover_medium").map_or_else(|| cover_url.clone(), secure),
        cover_url,
    })
}

impl CoverArtArchiveClient {
    /// The cover of the release of a song from YouTube, whose title and artist may be spelled as
    /// uploads spell them. Without a length nothing is found.
    pub async fn find_release_cover(
        &self,
        title: &str,
        artist: &str,
        duration_ms: u64,
    ) -> ReleaseCover {
        let Some(wanted) = WantedRelease::new(title, artist, duration_ms) else {
            return ReleaseCover::NotFound;
        };
        let mut all_answered = true;
        for query in wanted.queries() {
            let (itunes, deezer) = tokio::join!(
                self.itunes_songs(query, wanted.region()),
                self.deezer_songs(query, wanted.region()),
            );
            all_answered &= itunes.is_some() && deezer.is_some();
            let songs: Vec<StoreSong> = [itunes, deezer].into_iter().flatten().flatten().collect();
            if let Some(song) = wanted.pick(&songs) {
                debug!("Release cover for '{title}': '{}'", song.album);
                return ReleaseCover::Found {
                    full_url: song.cover_url.clone(),
                    thumbnail_url: song.thumbnail_url.clone(),
                };
            }
        }
        if all_answered {
            ReleaseCover::NotFound
        } else {
            ReleaseCover::Unanswered
        }
    }

    async fn itunes_songs(
        &self,
        query: &ReleaseQuery,
        region: StoreRegion,
    ) -> Option<Vec<StoreSong>> {
        let term = format!("{} {}", query.artist, query.title);
        let url = format!(
            "{}/search?term={}&entity=song&limit=15&country={}",
            self.itunes_base_url,
            urlencoding::encode(&term),
            region.country()
        );
        let json = self.get_release_json(&url, region).await?;
        Some(
            json.get("results")?
                .as_array()?
                .iter()
                .filter_map(itunes_song)
                .collect(),
        )
    }

    async fn deezer_songs(
        &self,
        query: &ReleaseQuery,
        region: StoreRegion,
    ) -> Option<Vec<StoreSong>> {
        let term = format!("{} {}", query.artist, query.title);
        let url = format!(
            "{}/search/track?q={}&limit=15",
            self.deezer_base_url,
            urlencoding::encode(&term)
        );
        // Over its request limit Deezer answers "200 OK" with an error instead of `data`.
        let json = self.get_release_json(&url, region).await?;
        Some(
            json.get("data")?
                .as_array()?
                .iter()
                .filter_map(deezer_song)
                .collect(),
        )
    }

    async fn get_release_json(&self, url: &str, region: StoreRegion) -> Option<Value> {
        let request = self
            .http
            .client()
            .ok()?
            .get(url)
            .header(reqwest::header::ACCEPT_LANGUAGE, region.language());
        self.note_sent();
        let answer = tokio::time::timeout(FAST_SEARCH_TIMEOUT, async {
            let response = request.send().await.ok()?.error_for_status().ok()?;
            response.json::<Value>().await.ok()
        });
        let json = answer.await.ok()??;
        if json.get("error").is_some() {
            return None;
        }
        self.note_answer();
        Some(json)
    }
}
