//! Synced lyrics (LRC), AcoustID fingerprinting and MusicBrainz release search.

use super::super::error::CommandError;
use crate::AppState;
use audio_engine::lyrics_dictionary::LYRICS_DICTIONARY_ID;
use audio_engine::sound_models::installed_model;
use domain::vocals::VocalStretch;
use lyrics_text::{LyricWord, LyricsReader};
use metadata::{AcoustidClient, LyricsDto, ReleaseCandidateDto, TrackFingerprintMatchDto};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;
use tracing::{info, warn};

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
                let path = track_for_lyrics(&audio_engine::uri::local_path(&raw))?;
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

/// The audio file to look for lyrics beside: the one a link points to, because that is where
/// [`save_lyrics_lrc`] writes them. Lyrics that sit only beside the link itself count too.
pub fn track_for_lyrics(path: &Path) -> Option<PathBuf> {
    let resolved =
        super::super::paths::ensure_readable(path, super::super::paths::AUDIO_EXTENSIONS).ok()?;
    if !resolved.with_extension("lrc").is_file() && path.with_extension("lrc").is_file() {
        return Some(path.to_path_buf());
    }
    Some(resolved)
}

/// Splits Japanese lyrics into words with their readings, one list per line. `None` when the
/// dictionary is not installed.
#[tauri::command]
pub async fn annotate_lyrics(
    lines: Vec<String>,
) -> Result<Option<Vec<Vec<LyricWord>>>, CommandError> {
    tokio::task::spawn_blocking(move || {
        let Some(dictionary) = installed_model(LYRICS_DICTIONARY_ID) else {
            return Ok(None);
        };
        let reader = LyricsReader::open(Path::new(&dictionary.file_path))?;
        let words: Result<Vec<_>, _> = lines.iter().map(|line| reader.read(line)).collect();
        Ok(Some(words?))
    })
    .await?
}

/// Where a song may be sung, for placing lyrics that have no times.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct SingingTimesDto {
    /// True when the stretches come from separated vocals; otherwise there is one at most, the
    /// audible part of the song.
    pub from_vocals: bool,
    pub stretches: Vec<VocalStretch>,
}

/// Finds the sung parts of a library track in its separated vocals, if it has any.
#[tauri::command]
pub async fn get_singing_times(
    track_id: i64,
    state: State<'_, AppState>,
) -> Result<SingingTimesDto, CommandError> {
    let track = state
        .db
        .get_track_by_id(track_id)
        .await?
        .ok_or_else(|| CommandError::not_found("Track not found"))?;
    let stems = vocal_stems(&state, track_id).await?;
    let duration_ms = u64::try_from(track.duration_ms).ok();
    Ok(
        tokio::task::spawn_blocking(move || singing_times(&stems, &track.path, duration_ms))
            .await?,
    )
}

/// The vocal stems of a track, most complete first: a whole vocal stem holds the backing vocals
/// too, but the lead alone follows the lyrics just as well.
async fn vocal_stems(state: &AppState, track_id: i64) -> Result<Vec<PathBuf>, CommandError> {
    let mut paths = Vec::new();
    if let Some(stems) = state.db.get_stem_tracks(track_id).await? {
        paths.push(PathBuf::from(stems.vocals_path));
    }
    let projects = state.db.list_stem_projects().await?;
    let ready = projects.into_iter().filter(|project| {
        project.track_id == track_id && project.status == domain::StemProjectStatus::Ready
    });
    for project in ready {
        for id in ["vocals", "lead_vocal"] {
            let channel = project.channels.iter().find(|channel| channel.id == id);
            paths.extend(channel.map(|channel| PathBuf::from(&channel.file_path)));
        }
    }
    Ok(paths)
}

/// Blocking.
fn singing_times(stems: &[PathBuf], track_path: &str, duration_ms: Option<u64>) -> SingingTimesDto {
    for stem in stems.iter().filter(|path| path.is_file()) {
        match audio_engine::analysis::detect_vocal_stretches(&stem.to_string_lossy()) {
            Ok(stretches) if !stretches.is_empty() => {
                return SingingTimesDto {
                    from_vocals: true,
                    stretches,
                };
            }
            Ok(_) => info!("The separated vocals do not show where the singing is"),
            Err(e) => warn!("Could not read the separated vocals: {e}"),
        }
    }
    SingingTimesDto {
        from_vocals: false,
        stretches: audible_part(track_path, duration_ms).into_iter().collect(),
    }
}

fn audible_part(track_path: &str, duration_ms: Option<u64>) -> Option<VocalStretch> {
    if !Path::new(track_path).is_file() {
        return None;
    }
    let threshold_db = domain::SilenceTrimmingConfig::default().threshold_db;
    let bounds = audio_engine::detect_silence_bounds(track_path, threshold_db, duration_ms, None)
        .inspect_err(|e| warn!("Could not find the audible part of the track: {e}"))
        .ok()??;
    Some(VocalStretch {
        start_ms: bounds.start_ms,
        end_ms: bounds.end_ms.or(duration_ms)?,
    })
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
