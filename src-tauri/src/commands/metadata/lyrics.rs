//! Synced lyrics (LRC), AcoustID fingerprinting and MusicBrainz release search.

use super::super::error::CommandError;
use crate::AppState;
use metadata::{AcoustidClient, LyricsDto, ReleaseCandidateDto, TrackFingerprintMatchDto};
use tauri::State;
use tracing::info;

#[tauri::command]
pub async fn save_lyrics_lrc(
    track_path: String,
    lrc_content: String,
) -> Result<String, CommandError> {
    tokio::task::spawn_blocking(move || {
        // The .lrc file goes only next to an existing audio file.
        let track = super::super::paths::ensure_readable(
            &audio_engine::uri::local_path(&track_path),
            super::super::paths::AUDIO_EXTENSIONS,
        )?;
        let lrc_path = super::super::paths::ensure_writable(&track.with_extension("lrc"))?;
        std::fs::write(&lrc_path, lrc_content)
            .map_err(|e| CommandError::from(e).context("Failed to write the LRC file"))?;
        info!("Saved the synced LRC file: {}", lrc_path.display());
        Ok(lrc_path.to_string_lossy().into_owned())
    })
    .await?
}

#[tauri::command]
pub async fn get_lyrics(
    track_path: Option<String>,
    title: String,
    artist: String,
    album: Option<String>,
    duration_sec: Option<f64>,
    _state: State<'_, AppState>,
) -> Result<Option<LyricsDto>, CommandError> {
    info!("Tauri command: get_lyrics('{}' - '{}')", artist, title);
    // Only an existing audio file is opened for lyrics; a stream goes straight online.
    let local_track = match track_path {
        Some(raw) => {
            tokio::task::spawn_blocking(move || {
                let path = audio_engine::uri::local_path(&raw);
                super::super::paths::ensure_readable(&path, super::super::paths::AUDIO_EXTENSIONS)
                    .ok()?;
                Some(path.to_string_lossy().into_owned())
            })
            .await?
        }
        None => None,
    };
    let lyrics = metadata::fetch_lyrics_online_or_local(
        local_track.as_deref(),
        &title,
        &artist,
        album.as_deref(),
        duration_sec,
    )
    .await;
    Ok(lyrics)
}

#[tauri::command]
pub async fn identify_track_fingerprint(
    path: String,
    client_key: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<TrackFingerprintMatchDto>, CommandError> {
    let path_buf = tokio::task::spawn_blocking(move || {
        super::super::paths::ensure_readable(
            &audio_engine::uri::local_path(&path),
            super::super::paths::AUDIO_EXTENSIONS,
        )
    })
    .await??;

    let (duration, fingerprint) = AcoustidClient::generate_fingerprint(&path_buf).await?;

    state
        .acoustid
        .lookup(duration, &fingerprint, client_key.as_deref())
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn search_musicbrainz_releases(
    album: String,
    artist: String,
    state: State<'_, AppState>,
) -> Result<Vec<ReleaseCandidateDto>, CommandError> {
    info!(
        "Tauri command: search_musicbrainz_releases('{}', '{}')",
        album, artist
    );
    state
        .mb
        .search_releases(&album, &artist)
        .await
        .map_err(CommandError::from)
}
