//! Downloads a remote stream into the cache.

use super::*;
use crate::commands::paths::is_web_url;
use crate::state::ProviderRuntime;
use providers::ProviderHttp;
use std::time::Duration;

const MAX_REMOTE_AUDIO_CACHE_BYTES: usize = 128 * 1024 * 1024;

/// Longest silence of the server. The whole download may take as long as the link needs.
const READ_TIMEOUT: Duration = Duration::from_secs(30);

/// One download at a time per remote track.
static DOWNLOAD_LOCKS: LazyLock<SingleFlightLocks<String>> =
    LazyLock::new(SingleFlightLocks::default);

fn extension_from_mime_or_url(mime: Option<&str>, url: &str) -> &'static str {
    const KNOWN: [(&str, &str); 10] = [
        ("flac", "flac"),
        (".flac", "flac"),
        ("opus", "opus"),
        ("ogg", "ogg"),
        (".ogg", "ogg"),
        ("mp4", "m4a"),
        ("aac", "m4a"),
        (".m4a", "m4a"),
        ("wav", "wav"),
        (".wav", "wav"),
    ];
    let mime = mime.unwrap_or_default().to_ascii_lowercase();
    KNOWN
        .iter()
        .find(|(hint, _)| {
            if hint.starts_with('.') {
                url.contains(hint)
            } else {
                mime.contains(hint)
            }
        })
        .map_or("mp3", |(_, extension)| extension)
}

/// Follows redirects, but sends the stream's headers only to the server they belong to.
static REMOTE_HTTP: LazyLock<ProviderHttp> =
    LazyLock::new(|| ProviderHttp::new_direct_download(READ_TIMEOUT));

struct PartFileCleanup(Option<PathBuf>);

impl Drop for PartFileCleanup {
    fn drop(&mut self) {
        if let Some(ref p) = self.0 {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// Saves the `stream` of a song on `server`. Gives up when the app moves on to another server.
pub(super) async fn download_remote_stream_to_cache(
    providers: &ProviderRuntime,
    server: &ServerScope,
    external_id: &str,
    stream: &ResolvedStream,
    max_bytes: u64,
) -> Option<PathBuf> {
    if max_bytes == 0 {
        return None;
    }
    let dir = remote_audio_cache_dir(&providers.data_dir);
    tokio::fs::create_dir_all(&dir).await.ok()?;
    let sweep_dir = dir.clone();
    let _ = tokio::task::spawn_blocking(move || {
        providers::youtube::cache::sweep_stale_part_files_once(&sweep_dir);
    })
    .await;
    let key = remote_cache_key(server.provider_id(), external_id);
    let key_lock = DOWNLOAD_LOCKS.get(&key);
    let _singleflight = key_lock.lock().await;
    if !server.is_current(providers) {
        return None;
    }

    if let Some(existing) = use_cached_audio(dir.clone(), key.clone()).await {
        return Some(existing);
    }

    let mut req = REMOTE_HTTP.client().ok()?.get(&stream.url);
    for (k, v) in &stream.headers {
        req = req.header(k.as_str(), v.as_str());
    }
    let mut resp = REMOTE_HTTP.send_once(req).await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_REMOTE_AUDIO_CACHE_BYTES as u64)
    {
        return None;
    }
    let mime = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .or_else(|| stream.mime_type.clone());
    let ext = extension_from_mime_or_url(mime.as_deref(), &stream.url);
    let target = dir.join(format!("{key}.{ext}"));

    static PART_SEQ: AtomicU64 = AtomicU64::new(1);
    let seq = PART_SEQ.fetch_add(1, Ordering::Relaxed);
    let part_path = dir.join(providers::youtube::cache::part_file_name(
        &key,
        std::process::id(),
        seq,
    ));
    let mut part_cleanup = PartFileCleanup(Some(part_path.clone()));

    let mut file = tokio::fs::File::create(&part_path).await.ok()?;
    let mut written = 0_usize;
    while let Some(chunk) = resp.chunk().await.ok()? {
        if !server.is_current(providers) {
            return None;
        }
        let next_total = written.checked_add(chunk.len())?;
        if next_total > MAX_REMOTE_AUDIO_CACHE_BYTES {
            return None;
        }
        file.write_all(&chunk).await.ok()?;
        written = next_total;
    }
    if written == 0 {
        return None;
    }
    file.flush().await.ok()?;
    drop(file);

    {
        let _held = server.hold(providers).await?;
        tokio::fs::rename(&part_path, &target).await.ok()?;
    }
    part_cleanup.0 = None;

    let keep = target.clone();
    let _ = tokio::task::spawn_blocking(move || {
        prune_audio_cache_to_budget(&dir, &[keep.as_path()], max_bytes);
    })
    .await;
    Some(target)
}

/// Resolves a local cached audio file path for `auralune-provider://...`, downloading it into the
/// stream cache first if needed. Used wherever GStreamer has to decode the whole track: the
/// waveform and the key/BPM, chord and note analysis.
pub async fn resolve_provider_audio_path(
    state: &AppState,
    logical_uri: &str,
) -> Result<PathBuf, CommandError> {
    let (provider_id, kind, external_id) = parse_logical_uri(logical_uri)
        .ok_or_else(|| CommandError::validation(format!("Invalid provider URI: {logical_uri}")))?;
    let (dir, key) = sidecar_dir_and_key(&state.providers.data_dir, &provider_id, &external_id);
    if let Some(existing) = use_cached_audio(dir, key).await {
        return Ok(existing);
    }
    let registry = current_registry(state).await;
    let provider = registry.get(&provider_id)?;
    let server = ServerScope::of(provider.as_ref());
    let stream = provider.resolve_stream(kind, &external_id).await?;
    if let Some(local) = stream.local_path.as_deref() {
        let path = PathBuf::from(local);
        if path.is_file() {
            return Ok(path);
        }
    }
    if let Ok(url) = reqwest::Url::parse(&stream.url)
        && url.scheme() == "file"
        && let Ok(path) = url.to_file_path()
        && path.is_file()
    {
        return Ok(path);
    }
    let (enabled, max_mb) = live_cache_policy(state);
    if enabled
        && is_web_url(&stream.url)
        && let Some(path) = download_remote_stream_to_cache(
            &state.providers,
            &server,
            &external_id,
            &stream,
            max_bytes_for_mb(max_mb),
        )
        .await
    {
        return Ok(path);
    }
    Err(CommandError::not_found(
        "This track could not be saved to the stream cache, so it cannot be analysed. \
         Check that the stream cache is turned on in Settings → Providers.",
    ))
}

#[cfg(test)]
#[path = "remote_audio_test.rs"]
mod tests;
