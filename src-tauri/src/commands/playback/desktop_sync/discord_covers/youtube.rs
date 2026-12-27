//! The pictures YouTube itself has for a song.

use super::*;
use crate::commands::integrations::search::cache_meta::read_any_sidecar_meta;
use crate::commands::queue::video_id_of;
use domain::youtube_url::video_id;
use providers::shared::original_cover_url;
use providers::youtube::PROVIDER_ID;
use providers::youtube::parser::square_art_url;

/// The side of the square art sent to Discord.
const ART_PX: u32 = 544;

/// A song that was uploaded to YouTube.
pub(super) struct YoutubeSong {
    video_id: String,
    /// The cover YouTube Music has for it. Plain videos have none.
    pub(super) square_art: Option<String>,
}

impl YoutubeSong {
    /// None for a song from anywhere else.
    pub(super) async fn of(state: &AppState, source: &SongSource) -> Option<Self> {
        let video_id = match source.uri.as_deref().and_then(video_id_of) {
            Some(id) => id,
            None => downloaded_video(&state.db, source.track_id?).await?,
        };
        let (data_dir, id) = (state.providers.data_dir.clone(), video_id.clone());
        let sidecar =
            tokio::task::spawn_blocking(move || read_any_sidecar_meta(&data_dir, PROVIDER_ID, &id))
                .await
                .ok()
                .flatten();
        let cover = sidecar.and_then(|sidecar| sidecar.cover_url);
        Some(Self {
            video_id,
            square_art: cover.as_deref().and_then(square_art),
        })
    }

    /// The best public picture there is. It exists for every video.
    pub(super) fn into_picture(self) -> String {
        self.square_art.unwrap_or_else(|| {
            // The larger sizes are missing for some videos or have black bars.
            format!("https://i.ytimg.com/vi/{}/mqdefault.jpg", self.video_id)
        })
    }
}

/// The video a library song was downloaded from.
pub(super) async fn downloaded_video(db: &storage::Database, track_id: i64) -> Option<String> {
    let track = db.get_track_by_id(track_id).await.ok()??;
    video_id(track.source_url.as_deref()?).map(str::to_string)
}

/// `cover` in the size for Discord, when it is square art of YouTube Music.
fn square_art(cover: &str) -> Option<String> {
    let url = original_cover_url(cover)?;
    // Any size is smaller than this one, so only the shape and the host decide.
    square_art_url(&url, u32::MAX)?;
    Some(square_art_url(&url, ART_PX).unwrap_or(url))
}

#[cfg(test)]
#[path = "youtube_test.rs"]
mod tests;
