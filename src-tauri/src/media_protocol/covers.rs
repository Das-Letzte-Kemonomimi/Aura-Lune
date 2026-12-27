//! Covers of albums, library tracks and the loaded file.

use super::provider_covers::resolve_provider_cover_path;
use super::range::content_type_for_path;
use super::response::{
    ALLOW_ANY_ORIGIN, CACHE_CONTROL_IMMUTABLE, CACHE_CONTROL_SERVER_COVER, cache_file_etag,
    etag_matches, response_304,
};
use super::routes::MediaRoute;
use super::{
    DEFAULT_COVER_SIZE, app_data_dir, media_origin, playlist_covers_dir, radio_covers_dir,
};
use crate::AppState;
use crate::commands::paths::{IMAGE_EXTENSIONS, ensure_readable};
use crate::media_cache::{CoverSource, fnv64, with_thumbnail};
use audio_engine::sync::RwLockExt;
use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};
use storage::Database;
use tauri::http::{Response, StatusCode, header};

/// Builds the URLs of album covers. A cover file that was overwritten in this session gets a new
/// URL, because the WebView keeps the old one as immutable.
#[derive(Default)]
pub struct CoverVersions {
    changes: AtomicU64,
    /// Number of the last change per album.
    changed: RwLock<HashMap<i64, u64>>,
}

impl CoverVersions {
    /// Records that the cover file of an album was overwritten.
    pub fn bump(&self, album_id: i64) {
        let change = self.changes.fetch_add(1, Ordering::Relaxed) + 1;
        self.changed.write_safe().insert(album_id, change);
    }

    /// Builds an I/O-free media URL (or passes through an HTTP(S) URL) for an album cover.
    pub fn url(&self, album_id: i64, cover_path: &str) -> String {
        if cover_path.starts_with("http://") || cover_path.starts_with("https://") {
            return cover_path.to_string();
        }
        let version = match self.changed.read_safe().get(&album_id) {
            Some(change) => format!("{:016x}-{change}", fnv64(cover_path)),
            None => format!("{:016x}", fnv64(cover_path)),
        };
        format!(
            "{}/cover/album/{album_id}?s={DEFAULT_COVER_SIZE}&v={version}",
            media_origin()
        )
    }

    /// Like [`Self::url`], for a database value that may be missing or empty.
    pub fn url_opt(&self, album_id: i64, cover_path: Option<&str>) -> Option<String> {
        let cover_path = cover_path.filter(|path| !path.trim().is_empty())?;
        Some(self.url(album_id, cover_path))
    }
}

/// Resolves the audio engine's currently loaded local file path, ignoring URLs and raw UI paths.
pub fn engine_local_track_path(engine: &audio_engine::AudioEngine) -> Option<PathBuf> {
    let raw_uri = engine
        .current_uri()
        .filter(|u| !u.starts_with("stem"))
        .or_else(|| engine.original_track_uri())
        .or_else(|| engine.current_item().map(|item| item.uri))?;

    if raw_uri.starts_with("http://") || raw_uri.starts_with("https://") {
        return None;
    }
    Some(audio_engine::uri::local_path(&raw_uri))
}

/// How long the WebView may keep the cover of `route` without asking again.
pub(super) fn cover_cache_control(route: &MediaRoute) -> &'static str {
    match route {
        MediaRoute::ProviderCover { provider_id, .. }
            if provider_id != providers::youtube::PROVIDER_ID =>
        {
            CACHE_CONTROL_SERVER_COVER
        }
        _ => CACHE_CONTROL_IMMUTABLE,
    }
}

/// Answers with a cover from one of the app's caches.
pub(super) fn serve_cover_file(
    path: &Path,
    cache_control: &str,
    if_none_match: Option<&str>,
    head_only: bool,
) -> Option<Response<Vec<u8>>> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let etag = cache_file_etag(path, len);
    if etag_matches(if_none_match, &etag) {
        return Some(response_304(&etag, cache_control));
    }
    let mut body = Vec::new();
    if !head_only {
        body.reserve_exact(len as usize);
        file.read_to_end(&mut body).ok()?;
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type_for_path(path))
        .header(header::CACHE_CONTROL, cache_control)
        .header(header::ETAG, etag)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, ALLOW_ANY_ORIGIN)
        .header(header::CONTENT_LENGTH, len.to_string())
        .body(body)
        .ok()
}

/// Whether an album's cover is a file on this computer, and not a URL or empty.
fn is_local_cover(cover: &str) -> bool {
    !cover.trim().is_empty() && !cover.starts_with("http://") && !cover.starts_with("https://")
}

async fn album_cover_sources(db: &Database, album_id: i64) -> Option<Vec<CoverSource>> {
    let album = db.get_album_by_id(album_id).await.ok().flatten()?;
    let cover = album.cover_path.filter(|cover| is_local_cover(cover))?;
    Some(vec![CoverSource::Image(audio_engine::uri::local_path(
        &cover,
    ))])
}

/// The cover of the track's album, then the track's own file.
async fn track_cover_sources(db: &Database, track_id: i64) -> Option<Vec<CoverSource>> {
    let paths = db.get_track_cover_paths(track_id).await;
    let (track_path, album_cover) = paths.ok().flatten()?;
    let album_cover = album_cover.filter(|cover| is_local_cover(cover));
    Some(
        album_cover
            .map(|cover| CoverSource::Image(audio_engine::uri::local_path(&cover)))
            .into_iter()
            .chain([CoverSource::Audio(audio_engine::uri::local_path(
                &track_path,
            ))])
            .collect(),
    )
}

/// Where the cover of an album, a library track or the loaded file comes from, best first.
pub(super) async fn cover_sources(
    state: &AppState,
    route: &MediaRoute,
) -> Option<Vec<CoverSource>> {
    match route {
        MediaRoute::AlbumCover { album_id, .. } => album_cover_sources(&state.db, *album_id).await,
        MediaRoute::TrackCover { track_id, .. } => track_cover_sources(&state.db, *track_id).await,
        MediaRoute::CurrentCover { .. } => {
            let state = state.clone();
            let path = tokio::task::spawn_blocking(move || engine_local_track_path(&state.engine))
                .await
                .ok()
                .flatten()?;
            Some(vec![CoverSource::Audio(path)])
        }
        _ => None,
    }
}

async fn readable_image(folder: PathBuf, file_name: &str) -> Option<PathBuf> {
    let candidate = folder.join(file_name);
    tokio::task::spawn_blocking(move || ensure_readable(&candidate, IMAGE_EXTENSIONS).ok())
        .await
        .ok()
        .flatten()
}

/// Resolves a cover [`MediaRoute`] to its cached thumbnail file path at `size` (`256` or `768`).
pub async fn resolve_cover_thumbnail_path(
    state: &AppState,
    route: &MediaRoute,
    size_override: Option<u32>,
) -> Option<PathBuf> {
    match route {
        MediaRoute::AlbumCover { size, .. }
        | MediaRoute::TrackCover { size, .. }
        | MediaRoute::CurrentCover { size } => {
            let sources = cover_sources(state, route).await?;
            with_thumbnail(sources, size_override.unwrap_or(*size), Path::to_path_buf).await
        }
        MediaRoute::Background { .. } | MediaRoute::TrackAudio { .. } => None,
        MediaRoute::RadioCover { file_name } => {
            readable_image(radio_covers_dir(app_data_dir()?), file_name).await
        }
        MediaRoute::PlaylistCover { file_name } => {
            readable_image(playlist_covers_dir(app_data_dir()?), file_name).await
        }
        MediaRoute::ProviderCover {
            provider_id,
            cover_id,
        } => resolve_provider_cover_path(&state.providers, provider_id, cover_id).await,
    }
}

#[cfg(test)]
#[path = "covers_test.rs"]
mod tests;
