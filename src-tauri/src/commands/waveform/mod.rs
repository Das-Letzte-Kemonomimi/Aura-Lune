//! Waveforms: the `get_track_waveform` (seekbar overview) and `get_track_waveform_detail` (full
//! resolution) commands, their caches, and the decode they share with silence detection.
//!
//! An overview is looked up in the database (`track_waveform_profiles`), then in a small in-memory
//! cache (for files that are not in the library), and only then decoded. Every decode registers a
//! [`WaveformJob`] for its file, so a second request for the same file waits for the first one
//! instead of decoding again. The silence trimmer registers one too when it decodes a new track for
//! both the waveform and the silence bounds ([`audio_engine::analyze_waveform_and_silence`]).
//!
//! Every decode yields the detail too, which is kept in memory only ([`super::waveform_detail`]).

mod cache;
mod source;

use super::error::CommandError;
use super::waveform_detail::{WaveformDetailCache, encode_detail};
use crate::AppState;
use audio_engine::sync::{LockExt, RwLockExt};
use audio_engine::{
    WAVEFORM_ANALYZER_VERSION, WaveformDecode, WaveformDetail, extract_track_waveform_spectrum,
};
use cache::DecodeClaim;
pub use cache::WaveformCacheState;
pub(crate) use cache::{WaveformJob, cached_waveform, file_mtime_secs, store_waveform};
use domain::analysis::TrackWaveformData;
pub(crate) use source::allowed_waveform_extensions;
pub use source::provider_waveform_wait_ms;
use source::{WaveformSource, wait_for_provider_track_start};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::Database;
use tauri::State;
use tauri::ipc::Response;
use tokio::sync::watch;

/// Bucket count the player's seekbar requests (`WAVEFORM_BUCKETS` in
/// `src/hooks/useCurrentTrackInfo.ts`). The silence trimmer's shared decode builds this size.
pub(crate) const DEFAULT_WAVEFORM_BUCKETS: usize = 960;
const MIN_WAVEFORM_BUCKETS: usize = 32;
const MAX_WAVEFORM_BUCKETS: usize = 1024;

/// Computes (or returns from cache) the real FFT spectral waveform profile for an audio track.
#[tauri::command]
pub async fn get_track_waveform(
    path: String,
    track_id: Option<i64>,
    sample_count: Option<usize>,
    force_recompute: Option<bool>,
    state: State<'_, AppState>,
) -> Result<TrackWaveformData, CommandError> {
    let source = WaveformSource::resolve(&state, &path, track_id).await?;
    let count = sample_count
        .unwrap_or(DEFAULT_WAVEFORM_BUCKETS)
        .clamp(MIN_WAVEFORM_BUCKETS, MAX_WAVEFORM_BUCKETS);
    let recompute = force_recompute.unwrap_or(false);
    let cache = &state.waveform_cache;
    let in_memory = |cache: &WaveformCacheState| {
        let mut mem = cache.read_memory(&source.path, source.mtime, count)?;
        mem.track_id = source.track_id;
        Some(mem)
    };

    if !recompute {
        if let Some(hit) = cached_waveform(
            &state.db,
            cache,
            source.track_id,
            &source.path,
            source.mtime,
            count,
        )
        .await
        {
            return Ok(hit);
        }
        if source.is_provider {
            let resolved_for_sidecar = source.path.clone();
            if let Ok(Some(sidecar)) = tokio::task::spawn_blocking(move || {
                crate::commands::integrations::search::cache_meta::read_provider_waveform_sidecar(
                    &resolved_for_sidecar,
                    count,
                )
            })
            .await
            {
                cache.write_memory(source.path, source.mtime, count, sidecar.clone());
                return Ok(sidecar);
            }
        }
        // The same file may be decoding already (the silence trimmer's shared decode on a
        // track change, or a concurrent request): wait for it rather than decode twice.
        if cache.wait_for_job(&source.path).await
            && let Some(hit) = in_memory(cache)
        {
            return Ok(hit);
        }
    }

    if source.is_provider {
        wait_for_provider_track_start(&state, &path).await;
    }
    let job = if recompute {
        cache.begin_job(&source.path)
    } else {
        match cache.claim_decode(&source.path, in_memory).await {
            DecodeClaim::Decode(job) => job,
            DecodeClaim::Cached(hit) => return Ok(hit),
        }
    };
    let (overview, _) = decode_waveform(cache, &source, count).await?;
    let data = overview?;
    save_overview(&state.db, cache, &source, count, &data).await;
    drop(job);
    Ok(data)
}

/// The waveform of an audio track at full resolution, about 43 frames per second, as raw bytes: see
/// [`encode_detail`] for the layout. A file that could only be decoded in part has fewer frames.
#[tauri::command]
pub async fn get_track_waveform_detail(
    path: String,
    track_id: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Response, CommandError> {
    let source = WaveformSource::resolve(&state, &path, track_id).await?;
    let cache = &state.waveform_cache;
    let in_memory = |cache: &WaveformCacheState| cache.read_detail(&source.path, source.mtime);

    if let Some(hit) = in_memory(cache) {
        return Ok(Response::new(encode_detail(&hit)));
    }
    if cache.wait_for_job(&source.path).await
        && let Some(hit) = in_memory(cache)
    {
        return Ok(Response::new(encode_detail(&hit)));
    }
    if source.is_provider {
        wait_for_provider_track_start(&state, &path).await;
    }
    let job = match cache.claim_decode(&source.path, in_memory).await {
        DecodeClaim::Decode(job) => job,
        DecodeClaim::Cached(hit) => return Ok(Response::new(encode_detail(&hit))),
    };
    let detail = decode_detail(&state.db, cache, &source).await?;
    drop(job);
    Ok(Response::new(encode_detail(&detail)))
}

/// Decodes `source` for its detail. The overview comes with it, so it is saved unless it is known
/// already: a `get_track_waveform` waiting for this decode must find it.
async fn decode_detail(
    db: &Database,
    cache: &WaveformCacheState,
    source: &WaveformSource,
) -> Result<Arc<WaveformDetail>, CommandError> {
    let count = DEFAULT_WAVEFORM_BUCKETS;
    let (overview, detail) = decode_waveform(cache, source, count).await?;
    if let Ok(data) = overview
        && cached_waveform(
            db,
            cache,
            source.track_id,
            &source.path,
            source.mtime,
            count,
        )
        .await
        .is_none()
    {
        save_overview(db, cache, source, count, &data).await;
    }
    Ok(detail)
}

/// Decodes the whole file and caches its detail. The overview (`count` buckets) is an error of its
/// own when only the detail could be built, see [`WaveformDecode`].
async fn decode_waveform(
    cache: &WaveformCacheState,
    source: &WaveformSource,
    count: usize,
) -> Result<(Result<TrackWaveformData, CommandError>, Arc<WaveformDetail>), CommandError> {
    let path = source.path.to_string_lossy().into_owned();
    let track_id = source.track_id;
    let WaveformDecode { waveform, detail } = tokio::task::spawn_blocking(move || {
        extract_track_waveform_spectrum(&path, count, track_id)
    })
    .await
    .map_err(|e| CommandError::from(e).context("Waveform analysis thread error"))?
    .map_err(|e| CommandError::from(e).context("Waveform analysis error"))?;
    let detail = Arc::new(detail);
    cache.write_detail(source.path.clone(), source.mtime, Arc::clone(&detail));
    let waveform = waveform.map_err(|e| CommandError::from(e).context("Waveform analysis error"));
    Ok((waveform, detail))
}

/// Saves a decoded overview: [`store_waveform`], and next to the audio file for provider tracks.
async fn save_overview(
    db: &Database,
    cache: &WaveformCacheState,
    source: &WaveformSource,
    count: usize,
    data: &TrackWaveformData,
) {
    if source.is_provider && !data.partial {
        let resolved_for_sidecar = source.path.clone();
        let data_for_sidecar = data.clone();
        let _ = tokio::task::spawn_blocking(move || {
            crate::commands::integrations::search::cache_meta::write_provider_waveform_sidecar(
                &resolved_for_sidecar,
                &data_for_sidecar,
            );
        })
        .await;
    }
    store_waveform(
        db,
        cache,
        source.track_id,
        source.path.clone(),
        source.mtime,
        count,
        data,
    )
    .await;
}

#[cfg(test)]
#[path = "waveform_test.rs"]
mod tests;
