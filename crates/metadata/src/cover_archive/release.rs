//! The release cover of a song from YouTube.

use super::stores::{deezer_art, itunes_art};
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

fn itunes_song(entry: &Value) -> Option<StoreSong> {
    let art = itunes_art(entry)?;
    Some(StoreSong {
        title: entry["trackName"].as_str()?.to_string(),
        artist: entry["artistName"].as_str()?.to_string(),
        album: entry["collectionName"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        duration_ms: entry["trackTimeMillis"].as_u64()?,
        cover_url: art.full_url,
        thumbnail_url: art.thumbnail_url,
    })
}

fn deezer_song(entry: &Value) -> Option<StoreSong> {
    let album = &entry["album"];
    let art = deezer_art(album)?;
    Some(StoreSong {
        title: entry["title"].as_str()?.to_string(),
        artist: entry["artist"]["name"].as_str()?.to_string(),
        album: album["title"].as_str().unwrap_or_default().to_string(),
        duration_ms: entry["duration"].as_u64()? * 1000,
        cover_url: art.full_url,
        thumbnail_url: art.thumbnail_url,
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
        let songs = json["results"].as_array()?.iter();
        Some(songs.filter_map(itunes_song).collect())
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
        let json = self.get_release_json(&url, region).await?;
        let songs = json["data"].as_array()?.iter();
        Some(songs.filter_map(deezer_song).collect())
    }

    async fn get_release_json(&self, url: &str, region: StoreRegion) -> Option<Value> {
        let request = self.http.client().ok()?.get(url);
        self.ask_store(request.header(reqwest::header::ACCEPT_LANGUAGE, region.language()))
            .await
    }
}
