//! The JSON and waveform files stored next to cached audio.

use super::*;
use providers::shared::original_cover_url;

/// One writer at a time per sidecar file.
static SIDECAR_LOCKS: LazyLock<SingleFlightLocks<PathBuf, std::sync::Mutex<()>>> =
    LazyLock::new(SingleFlightLocks::default);

fn write_json_atomically<T: serde::Serialize>(path: &Path, value: &T) {
    if let Ok(json) = serde_json::to_string_pretty(value) {
        let _ = write_atomic(path, json);
    }
}

pub fn read_any_sidecar_meta(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
) -> Option<CachedProviderSidecar> {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    let path = sidecar_meta_path(&dir, &key);
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str::<CachedProviderSidecar>(&raw).ok()
}

pub fn write_any_sidecar_meta(
    data_dir: &Path,
    provider_id: &str,
    external_id: &str,
    meta: &CachedProviderSidecar,
) {
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    let path = sidecar_meta_path(&dir, &key);
    let lock = SIDECAR_LOCKS.get(path.as_path());
    let _guard = lock.lock_safe();
    write_json_atomically(&path, meta);
}

/// The cover of a YouTube track comes from the web, so an app address in its sidecar would lead
/// back to the sidecar. The covers of a server are only reachable through the app and stay.
fn keep_original_cover(provider_id: &str, sidecar: &mut CachedProviderSidecar) {
    if provider_id == providers::youtube::PROVIDER_ID {
        sidecar.cover_url = sidecar.cover_url.as_deref().and_then(original_cover_url);
    }
}

/// Atomically reads, mutates, and persists the metadata sidecar under a per-file mutex.
pub fn update_any_sidecar_meta<F>(data_dir: &Path, provider_id: &str, external_id: &str, update: F)
where
    F: FnOnce(&mut CachedProviderSidecar),
{
    let (dir, key) = sidecar_dir_and_key(data_dir, provider_id, external_id);
    let path = sidecar_meta_path(&dir, &key);
    let lock = SIDECAR_LOCKS.get(path.as_path());
    let _guard = lock.lock_safe();
    let mut sidecar = std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<CachedProviderSidecar>(&raw).ok())
        .unwrap_or_default();
    keep_original_cover(provider_id, &mut sidecar);
    update(&mut sidecar);
    keep_original_cover(provider_id, &mut sidecar);
    write_json_atomically(&path, &sidecar);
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
