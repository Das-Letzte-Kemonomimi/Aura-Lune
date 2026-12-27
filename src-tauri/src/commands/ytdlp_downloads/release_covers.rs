//! Puts the covers of releases into songs that were downloaded from YouTube before.

use super::cover::{STORE_TIMEOUT, cover_http, fetch_square_cover, shows_the_same};
use crate::commands::error::CommandError;
use crate::commands::library::LIBRARY_TAGS_REFRESHED_EVENT;
use crate::commands::library_refresh::ProgressEmitter;
use crate::commands::metadata::show_song_cover_on_discord;
use crate::commands::paths;
use crate::commands::playback::{DiscordCoverCache, remember_song_cover};
use crate::state::AppState;
use audio_engine::{AudioEngine, DownloadTags};
use library::LibraryScanner;
use lofty::file::TaggedFileExt;
use metadata::ReleaseCover;
use serde::Serialize;
use std::future::Future;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;
use storage::{Database, TrackRecord};
use tauri::{AppHandle, Emitter, State};
use tracing::{info, warn};

const PHASE: &str = "release-covers";

/// Between two songs, because Apple allows about 20 searches a minute.
const PAUSE: Duration = Duration::from_millis(3_300);

/// How often a waiting job looks whether it was cancelled.
const CANCEL_CHECK: Duration = Duration::from_millis(100);

/// After this many songs in a row without an answer the stores are not asked again.
const MAX_UNANSWERED_SONGS: usize = 3;

/// What [`update_download_covers`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ReleaseCoverSummary {
    /// Songs with an answer from the stores.
    pub checked: usize,
    pub updated: usize,
    /// Songs that had the cover already.
    pub unchanged: usize,
    pub not_found: usize,
    pub failed: usize,
    /// Songs left out because the stores did not answer.
    pub unanswered: usize,
    pub cancelled: bool,
}

/// What a search for the cover of one song led to.
enum Lookup {
    Found {
        picture: Vec<u8>,
        /// The smaller public picture, for Discord.
        thumbnail_url: String,
    },
    NotFound,
    /// There is a cover, but it could not be used.
    Unusable,
    Unanswered,
}

/// Replaces the picture in the files of YouTube songs without an album by the cover of their
/// release. Songs without a match keep theirs.
#[tauri::command]
pub async fn update_download_covers(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ReleaseCoverSummary, CommandError> {
    let job = state.jobs.library.clone();
    let _guard = job.begin().await?;
    let cancel = job.reset_cancel();
    let songs = state.db.youtube_songs_without_album().await?;
    let emitter = ProgressEmitter::new(app.clone(), job.clone());

    let http = cover_http();
    let update = CoverUpdate {
        db: &state.db,
        scanner: &state.scanner,
        engine: &state.engine,
        discord_covers: &state.integrations.discord_covers,
        cancel: &cancel,
        pause: PAUSE,
    };
    let summary = update
        .run(
            songs,
            |song| {
                let (stores, http) = (&state.cover_archive, &http);
                async move { look_up(stores, http, &song).await }
            },
            |done, total| emitter.publish_phase(PHASE, done, total),
            |track_id, url| {
                let state = state.inner().clone();
                let url = url.to_string();
                drop(tokio::task::spawn_blocking(move || {
                    show_song_cover_on_discord(&state, track_id, &url);
                }));
            },
        )
        .await;
    emitter.finish();

    info!("Release covers of downloads: {summary:?}");
    if summary.updated > 0 {
        let _ = app.emit(LIBRARY_TAGS_REFRESHED_EVENT, summary.updated);
    }
    Ok(summary)
}

async fn look_up(
    stores: &metadata::CoverArtArchiveClient,
    http: &metadata::http::LazyClient,
    song: &TrackRecord,
) -> Lookup {
    let duration_ms = u64::try_from(song.duration_ms).unwrap_or(0);
    let search = stores.find_release_cover(&song.title, &song.artist, duration_ms);
    let found = tokio::time::timeout(STORE_TIMEOUT, search)
        .await
        .unwrap_or(ReleaseCover::Unanswered);
    match found {
        ReleaseCover::Found {
            full_url,
            thumbnail_url,
        } => match fetch_square_cover(http, &full_url).await {
            Some(picture) => Lookup::Found {
                picture,
                thumbnail_url,
            },
            None => Lookup::Unusable,
        },
        ReleaseCover::NotFound => Lookup::NotFound,
        ReleaseCover::Unanswered => Lookup::Unanswered,
    }
}

struct CoverUpdate<'a> {
    db: &'a Database,
    scanner: &'a LibraryScanner,
    engine: &'a Arc<AudioEngine>,
    discord_covers: &'a RwLock<DiscordCoverCache>,
    cancel: &'a AtomicBool,
    pause: Duration,
}

impl CoverUpdate<'_> {
    /// `on_cover` gets the id of a song and the public address of its cover.
    async fn run<F: Future<Output = Lookup>>(
        &self,
        songs: Vec<TrackRecord>,
        look_up: impl Fn(TrackRecord) -> F,
        on_progress: impl Fn(usize, usize),
        on_cover: impl Fn(i64, &str),
    ) -> ReleaseCoverSummary {
        let summary = self
            .update_songs(songs, look_up, on_progress, on_cover)
            .await;
        // Reading a single file again gives its artist a placeholder album of their own.
        if summary.updated > 0
            && let Err(e) = self.db.reconcile_library().await
        {
            warn!("Library regrouping failed: {e}");
        }
        summary
    }

    async fn update_songs<F: Future<Output = Lookup>>(
        &self,
        songs: Vec<TrackRecord>,
        look_up: impl Fn(TrackRecord) -> F,
        on_progress: impl Fn(usize, usize),
        on_cover: impl Fn(i64, &str),
    ) -> ReleaseCoverSummary {
        let mut summary = ReleaseCoverSummary::default();
        let total = songs.len();
        let mut unanswered_in_a_row = 0;
        for (done, song) in songs.into_iter().enumerate() {
            on_progress(done, total);
            if done > 0 {
                self.unless_cancelled(tokio::time::sleep(self.pause)).await;
            }
            let track_id = song.id;
            let Some(found) = self.unless_cancelled(look_up(song)).await else {
                summary.cancelled = true;
                return summary;
            };
            if matches!(found, Lookup::Unanswered) {
                summary.unanswered += 1;
                unanswered_in_a_row += 1;
                if unanswered_in_a_row >= MAX_UNANSWERED_SONGS {
                    summary.unanswered += total - done - 1;
                    return summary;
                }
                continue;
            }
            unanswered_in_a_row = 0;
            summary.checked += 1;
            let (picture, thumbnail_url) = match found {
                Lookup::Found {
                    picture,
                    thumbnail_url,
                } => (picture, thumbnail_url),
                Lookup::Unusable => {
                    summary.failed += 1;
                    continue;
                }
                Lookup::NotFound | Lookup::Unanswered => {
                    summary.not_found += 1;
                    continue;
                }
            };
            match self.apply(track_id, picture, &thumbnail_url).await {
                Ok(true) => {
                    summary.updated += 1;
                    on_cover(track_id, &thumbnail_url);
                }
                Ok(false) => summary.unchanged += 1,
                Err(e) => {
                    warn!("Failed to update the cover of song #{track_id}: {e}");
                    summary.failed += 1;
                }
            }
        }
        on_progress(total, total);
        summary
    }

    /// None as soon as the job is cancelled.
    async fn unless_cancelled<T>(&self, work: impl Future<Output = T>) -> Option<T> {
        let cancelled = async {
            while !self.cancel.load(Ordering::Acquire) {
                tokio::time::sleep(CANCEL_CHECK).await;
            }
        };
        tokio::select! {
            biased;
            () = cancelled => None,
            done = work => Some(done),
        }
    }

    /// Returns whether the file was changed.
    async fn apply(
        &self,
        track_id: i64,
        picture: Vec<u8>,
        thumbnail_url: &str,
    ) -> Result<bool, CommandError> {
        // Read again: the song may have been renamed or removed since the job began.
        let song = self
            .db
            .get_track_by_id(track_id)
            .await?
            .ok_or_else(|| CommandError::not_found("The song is no longer in the library"))?;
        let library_path = audio_engine::uri::local_path(&song.path);
        let engine = Arc::clone(self.engine);
        let path = library_path.clone();
        let changed =
            tokio::task::spawn_blocking(move || embed_cover(&engine, &path, picture)).await??;
        if changed {
            let scan = self.scanner.scan_paths(&[library_path], self.db).await?;
            if scan.errors > 0 {
                return Err(CommandError::internal(
                    "The file could not be read again after its cover was replaced",
                ));
            }
        }
        remember_song_cover(
            self.db,
            self.discord_covers,
            &song.title,
            &song.artist,
            thumbnail_url,
        )
        .await;
        Ok(changed)
    }
}

/// Replaces only the picture; the other tags stay. Returns false for a file that has this cover
/// already. Blocking.
fn embed_cover(
    engine: &AudioEngine,
    library_path: &Path,
    picture: Vec<u8>,
) -> Result<bool, CommandError> {
    let file = paths::ensure_readable(library_path, paths::AUDIO_EXTENSIONS)?;
    if embedded_picture(&file).is_some_and(|old| shows_the_same(&old, &picture)) {
        return Ok(false);
    }
    let tags = DownloadTags {
        cover: Some(picture),
        ..DownloadTags::default()
    };
    let released = paths::release_engine_handle_if_needed(engine, &file);
    let written = audio_engine::write_download_tags(&file, &tags);
    if let Some(released) = released {
        released.restore(engine, None);
    }
    written?;
    Ok(true)
}

fn embedded_picture(file: &Path) -> Option<Vec<u8>> {
    let file = lofty::read_from_path(file).ok()?;
    let tag = file.primary_tag().or_else(|| file.first_tag())?;
    library::cover_picture(tag).map(|picture| picture.data().to_vec())
}

#[cfg(test)]
#[path = "release_covers_test.rs"]
mod tests;
