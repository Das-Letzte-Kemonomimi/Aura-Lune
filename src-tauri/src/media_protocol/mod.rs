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
    audio_answer_limit, audio_chunk_range, parse_range, serve_audio_file, serve_background,
    serve_media_file, video_answer_limit,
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
use provider_covers::fetch_uncached_provider_cover;
use response::{response_404, response_405, response_bytes_with_cache};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::Ordering;
use tauri::http::{Method, Request, Response, StatusCode, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};
use tracing::debug;

pub const MEDIA_SCHEME: &str = "auralune-media";
pub const MEDIA_HOST: &str = "localhost";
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

static APP_DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Records the resolved app data directory so protocol handlers can locate `backgrounds/`.
pub fn init_app_data_dir(dir: PathBuf) {
    let _ = APP_DATA_DIR.set(dir);
}

/// The directory recorded by [`init_app_data_dir`] at startup.
fn app_data_dir() -> Option<&'static Path> {
    APP_DATA_DIR.get().map(PathBuf::as_path)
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

/// Serves an image that the listener picked, from one of the app's folders.
async fn serve_image(
    folder: fn(&Path) -> PathBuf,
    file_name: String,
    range_header: Option<String>,
    if_none_match: Option<String>,
    head_only: bool,
) -> Response<Vec<u8>> {
    let Some(data_dir) = app_data_dir() else {
        return response_404();
    };
    tokio::task::spawn_blocking(move || {
        serve_media_file(
            &folder(data_dir),
            &file_name,
            IMAGE_EXTENSIONS,
            range_header.as_deref(),
            if_none_match.as_deref(),
            head_only,
        )
    })
    .await
    .unwrap_or_else(|_| response_404())
}

/// Asynchronous Tauri URI scheme protocol handler registered under `auralune-media`.
pub fn handle_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    match *request.method() {
        Method::OPTIONS => {
            responder.respond(response_options());
            return;
        }
        Method::GET | Method::HEAD => {}
        _ => {
            responder.respond(response_405());
            return;
        }
    }
    let head_only = *request.method() == Method::HEAD;

    let uri_str = request.uri().to_string();
    let Some(route) = parse_media_route(&uri_str) else {
        debug!("auralune-media 404 (invalid route): {uri_str}");
        responder.respond(response_404());
        return;
    };

    let text_header = |name: header::HeaderName| {
        let value = request.headers().get(name)?;
        value.to_str().ok().map(str::to_string)
    };
    let range_header = text_header(header::RANGE);
    let if_none_match = text_header(header::IF_NONE_MATCH);
    let app_handle = ctx.app_handle().clone();

    tauri::async_runtime::spawn(async move {
        let Some(state) = app_handle.try_state::<AppState>() else {
            responder.respond(response_404());
            return;
        };

        let response = match route {
            MediaRoute::Background { file_name } => match app_data_dir() {
                Some(dir) => {
                    let ranged = range_header.is_some();
                    let serve = move || {
                        serve_background(
                            &backgrounds_dir(dir),
                            &file_name,
                            range_header.as_deref(),
                            if_none_match.as_deref(),
                            head_only,
                            screen_size(),
                        )
                    };
                    // A request for the whole file may resize it, so it waits its turn.
                    // Video chunks must not wait for that.
                    let served = if ranged {
                        tokio::task::spawn_blocking(serve).await
                    } else {
                        run_wallpaper_job(serve).await
                    };
                    served.unwrap_or_else(|_| response_404())
                }
                None => response_404(),
            },
            MediaRoute::RadioCover { file_name } => {
                serve_image(
                    radio_covers_dir,
                    file_name,
                    range_header,
                    if_none_match,
                    head_only,
                )
                .await
            }
            MediaRoute::PlaylistCover { file_name } => {
                serve_image(
                    playlist_covers_dir,
                    file_name,
                    range_header,
                    if_none_match,
                    head_only,
                )
                .await
            }
            MediaRoute::TrackAudio { track_id } => {
                // The path comes from the library database, never from the URL.
                match state.db.get_track_by_id(track_id).await.ok().flatten() {
                    Some(track) if !track.path.starts_with("http") => {
                        let path = audio_engine::uri::local_path(&track.path);
                        tokio::task::spawn_blocking(move || {
                            serve_audio_file(
                                &path,
                                range_header.as_deref(),
                                if_none_match.as_deref(),
                                head_only,
                            )
                        })
                        .await
                        .unwrap_or_else(|_| response_404())
                    }
                    _ => {
                        debug!("auralune-media 404 (audio miss): {uri_str}");
                        response_404()
                    }
                }
            }
            MediaRoute::ProviderCover {
                ref provider_id,
                ref cover_id,
            } if !state.providers.cache_enabled.load(Ordering::Relaxed) => {
                match fetch_uncached_provider_cover(&state.providers, provider_id, cover_id).await {
                    Some((bytes, mime)) => response_bytes_with_cache(
                        StatusCode::OK,
                        &mime,
                        "no-store",
                        bytes,
                        head_only,
                    ),
                    None => {
                        debug!("auralune-media 404 (uncached provider cover miss): {uri_str}");
                        response_404()
                    }
                }
            }
            ref cover_route => {
                let cache_control = cover_cache_control(cover_route);
                let read = move |path: &Path| {
                    serve_cover_file(path, cache_control, if_none_match.as_deref(), head_only)
                };
                let served = match cover_route {
                    MediaRoute::AlbumCover { size, .. }
                    | MediaRoute::TrackCover { size, .. }
                    | MediaRoute::CurrentCover { size } => {
                        match cover_sources(state.inner(), cover_route).await {
                            Some(sources) => with_thumbnail(sources, *size, read).await.flatten(),
                            None => None,
                        }
                    }
                    _ => match resolve_cover_thumbnail_path(state.inner(), cover_route, None).await
                    {
                        Some(path) => tokio::task::spawn_blocking(move || read(&path))
                            .await
                            .ok()
                            .flatten(),
                        None => None,
                    },
                };
                served.unwrap_or_else(|| {
                    debug!("auralune-media 404 (cover miss): {uri_str}");
                    response_404()
                })
            }
        };

        responder.respond(response);
    });
}
