//! Custom `auralune-media` URI scheme protocol for serving covers and theme wallpapers.
//!
//! URLs carry only database IDs or SHA-256 content hashes (never filesystem paths):
//! - `auralune-media://localhost/cover/album/{album_id}?s={256|768}&v={ver}`
//! - `auralune-media://localhost/cover/track/{track_id}?s={256|768}&v={ver}`
//! - `auralune-media://localhost/cover/current?s={256|768}&v={ver}`
//! - `auralune-media://localhost/bg/{sha256}.{ext}`
//! - `auralune-media://localhost/radio-cover/{sha256}.{ext}`
//! - `auralune-media://localhost/playlist-cover/{sha256}.{ext}`
//! - `auralune-media://localhost/audio/track/{track_id}` (the Recap soundtrack; Range requests, read-only)

mod covers;
mod provider_covers;
mod range;
mod response;
mod routes;

pub use covers::{CoverVersions, engine_local_track_path, resolve_cover_thumbnail_path};
pub use range::{
    AUDIO_CHUNK_BYTES, ByteRange, MAX_FULL_AUDIO_BYTES, MAX_FULL_IMAGE_BYTES, MAX_FULL_VIDEO_BYTES,
    MediaRequest, answer_limit, capped_range, parse_range, serve_audio_file, serve_background,
    serve_media_file,
};
pub use response::{etag_matches, response_options};
pub use routes::{
    MediaRoute, background_url, current_cover_url, is_valid_playlist_cover_filename,
    parse_media_route, playlist_cover_url, radio_cover_url, track_cover_url, track_cover_version,
};

use crate::AppState;
use crate::commands::paths::IMAGE_EXTENSIONS;
use crate::media_cache::{run_wallpaper_job, screen_size, with_thumbnail};
use crate::platform::TargetOs;
use covers::{cover_cache_control, cover_sources, serve_cover_file};
use provider_covers::{fetch_uncached_provider_cover, resolve_provider_cover_path};
use response::{response_404, response_405, response_uncached};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use tauri::http::{Method, Request, Response, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tracing::debug;

pub const MEDIA_SCHEME: &str = "auralune-media";
pub const MEDIA_ORIGIN_UNIX: &str = "auralune-media://localhost";
pub const MEDIA_ORIGIN_WINDOWS: &str = "https://auralune-media.localhost";
pub const DEFAULT_COVER_SIZE: u32 = 256;
pub const LARGE_COVER_SIZE: u32 = 768;

/// Platform media protocol origin (`auralune-media://localhost` on Unix,
/// `https://auralune-media.localhost` on Windows WebView2 with `useHttpsScheme: true`).
pub const fn media_origin() -> &'static str {
    match TargetOs::CURRENT {
        TargetOs::Windows => MEDIA_ORIGIN_WINDOWS,
        TargetOs::Linux => MEDIA_ORIGIN_UNIX,
    }
}

/// Whether `url` uses the app's custom media protocol on any supported OS.
pub fn is_media_url(url: &str) -> bool {
    providers::shared::is_app_media_url(url)
}

/// Directory storing content-addressed wallpaper images and videos.
pub fn backgrounds_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("backgrounds")
}

/// Directory storing content-addressed custom radio station cover images.
pub fn radio_covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("radio-covers")
}

/// Directory storing content-addressed custom playlist cover images.
pub fn playlist_covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("playlist-covers")
}

/// Directory storing cached remote provider cover artwork (e.g. Navidrome).
pub fn provider_covers_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("provider-covers")
}

/// Runs `serve` on a blocking thread, because it reads files.
async fn serve_blocking(
    serve: impl FnOnce() -> Response<Vec<u8>> + Send + 'static,
) -> Option<Response<Vec<u8>>> {
    tokio::task::spawn_blocking(serve).await.ok()
}

/// The answer to a request for `route`; `None` when there is nothing to show.
async fn answer(
    state: &AppState,
    route: MediaRoute,
    request: MediaRequest,
) -> Option<Response<Vec<u8>>> {
    let data_dir = &state.providers.data_dir;
    let cache_control = cover_cache_control(&route);
    match &route {
        MediaRoute::Background { file_name } => {
            let path = backgrounds_dir(data_dir).join(file_name);
            let ranged = request.range.is_some();
            let serve = move || serve_background(&path, &request, screen_size());
            // A request for the whole file may resize it, so it waits its turn. Video chunks must
            // not wait for that.
            if ranged {
                serve_blocking(serve).await
            } else {
                run_wallpaper_job(serve).await.ok()
            }
        }
        MediaRoute::RadioCover { file_name } => {
            let path = radio_covers_dir(data_dir).join(file_name);
            serve_blocking(move || serve_media_file(&path, IMAGE_EXTENSIONS, &request)).await
        }
        MediaRoute::PlaylistCover { file_name } => {
            let path = playlist_covers_dir(data_dir).join(file_name);
            serve_blocking(move || serve_media_file(&path, IMAGE_EXTENSIONS, &request)).await
        }
        MediaRoute::TrackAudio { track_id } => {
            // The path comes from the library database, never from the URL.
            let track = state.db.get_track_by_id(*track_id).await.ok().flatten()?;
            if track.path.starts_with("http") {
                return None;
            }
            let path = audio_engine::uri::local_path(&track.path);
            serve_blocking(move || serve_audio_file(&path, &request)).await
        }
        MediaRoute::ProviderCover {
            provider_id,
            cover_id,
        } => {
            let providers = &state.providers;
            if !providers.cache_enabled.load(Ordering::Relaxed) {
                let (bytes, mime) =
                    fetch_uncached_provider_cover(providers, provider_id, cover_id).await?;
                return Some(response_uncached(&mime, bytes, request.head_only));
            }
            let path = resolve_provider_cover_path(providers, provider_id, cover_id).await?;
            tokio::task::spawn_blocking(move || serve_cover_file(&path, cache_control, &request))
                .await
                .ok()
                .flatten()
        }
        MediaRoute::AlbumCover { size, .. }
        | MediaRoute::TrackCover { size, .. }
        | MediaRoute::CurrentCover { size } => {
            let sources = cover_sources(state, &route).await?;
            let read = move |path: &Path| serve_cover_file(path, cache_control, &request);
            with_thumbnail(sources, *size, read).await.flatten()
        }
    }
}

/// Asynchronous Tauri URI scheme protocol handler registered under `auralune-media`.
pub fn handle_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    match *request.method() {
        Method::GET | Method::HEAD => {}
        Method::OPTIONS => return responder.respond(response_options()),
        _ => return responder.respond(response_405()),
    }
    let uri = request.uri().to_string();
    let Some(route) = parse_media_route(&uri) else {
        debug!("auralune-media 404 (invalid route): {uri}");
        return responder.respond(response_404());
    };

    let text_header = |name: header::HeaderName| {
        let value = request.headers().get(name)?;
        value.to_str().ok().map(str::to_string)
    };
    let asked = MediaRequest {
        range: text_header(header::RANGE),
        if_none_match: text_header(header::IF_NONE_MATCH),
        head_only: *request.method() == Method::HEAD,
    };
    let app_handle = ctx.app_handle().clone();

    tauri::async_runtime::spawn(async move {
        let answered = match app_handle.try_state::<AppState>() {
            Some(state) => answer(&state, route, asked).await,
            None => None,
        };
        responder.respond(answered.unwrap_or_else(|| {
            debug!("auralune-media 404 (nothing to show): {uri}");
            response_404()
        }));
    });
}
