//! The JSON and waveform files stored next to cached audio.

use super::*;
use providers::shared::original_cover_url;
use providers::youtube::cache::SIDECAR_LOCKS;

fn read_sidecar(path: &Path) -> Option<CachedProviderSidecar> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn read_any_sidecar_meta(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
) -> Option<CachedProviderSidecar> {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    read_sidecar(&sidecar_meta_path(&dir, &key))
}

/// The cover of a YouTube track comes from the web, so an app address in its sidecar would lead
/// back to the sidecar. The covers of a server are only reachable through the app and stay.
fn keep_original_cover(provider_id: &str, sidecar: &mut CachedProviderSidecar) {
    if provider_id == PROVIDER_ID {
        sidecar.cover_url = sidecar.cover_url.as_deref().and_then(original_cover_url);
    }
}

/// Atomically reads, mutates, and persists the metadata sidecar under a per-file mutex.
pub fn update_any_sidecar_meta(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
    update: impl FnOnce(&mut CachedProviderSidecar),
) {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    update_sidecar(&sidecar_meta_path(&dir, &key), |sidecar| {
        keep_original_cover(provider_id, sidecar);
        update(sidecar);
        keep_original_cover(provider_id, sidecar);
    });
}

/// [`update_any_sidecar_meta`] for the sidecar at `path`.
pub fn update_sidecar(path: &Path, update: impl FnOnce(&mut CachedProviderSidecar)) {
    let lock = SIDECAR_LOCKS.get(path);
    let _guard = lock.lock_safe();
    let mut sidecar = read_sidecar(path).unwrap_or_default();
    update(&mut sidecar);
    if let Ok(json) = serde_json::to_string_pretty(&sidecar) {
        let _ = write_atomic(path, json);
    }
}

fn waveform_sidecar_path(audio_path: &Path) -> Option<PathBuf> {
    let parent = audio_path.parent()?;
    let stem = audio_path.file_stem()?.to_str()?;
    Some(parent.join(format!("{stem}.wave.json")))
}

pub fn read_provider_waveform_sidecar(
    audio_path: &Path,
    count: usize,
) -> Option<TrackWaveformData> {
    let path = waveform_sidecar_path(audio_path)?;
    let raw = std::fs::read_to_string(path).ok()?;
    let data = serde_json::from_str::<TrackWaveformData>(&raw).ok()?;
    (data.sample_count == count && data.peaks.len() == count).then_some(data)
}

pub fn write_provider_waveform_sidecar(audio_path: &Path, data: &TrackWaveformData) {
    // The song was removed while it was analysed; its place may go to one of another server.
    if !audio_path.is_file() {
        return;
    }
    if let Some(path) = waveform_sidecar_path(audio_path)
        && let Ok(json) = serde_json::to_string(data)
    {
        let lock = SIDECAR_LOCKS.get(path.as_path());
        let _guard = lock.lock_safe();
        let _ = write_atomic(&path, json);
    }
}
