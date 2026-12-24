//! Which file a waveform request means, and when a streamed track may be decoded.

use super::*;

/// A provider track's waveform is a full decode of its cached download. Started together with the
/// track, it competes with the first seconds of playback (and with the next track's pre-warm), so
/// it waits until the playing track has reached this position.
const PROVIDER_WAVEFORM_START_GRACE_MS: u64 = 3_000;
/// Upper bound for that wait (a paused or stalled track must not hold the waveform back).
const PROVIDER_WAVEFORM_MAX_WAIT: Duration = Duration::from_secs(5);
/// How often the wait re-reads the playback position.
const PROVIDER_WAVEFORM_POLL: Duration = Duration::from_millis(250);

/// How much longer a provider waveform decode for `uri` should wait, given the playing track's
/// URI and position: `None` when it may start now (another track is playing, nothing is playing,
/// or this track is past the grace period).
pub fn provider_waveform_wait_ms(
    playing_uri: Option<&str>,
    position_ms: u64,
    uri: &str,
) -> Option<u64> {
    if playing_uri != Some(uri) || position_ms >= PROVIDER_WAVEFORM_START_GRACE_MS {
        return None;
    }
    Some(PROVIDER_WAVEFORM_START_GRACE_MS - position_ms)
}

/// Waits (at most [`PROVIDER_WAVEFORM_MAX_WAIT`]) until the provider track `uri`, if it is the one
/// playing, has played past the start grace period.
pub(super) async fn wait_for_provider_track_start(state: &AppState, uri: &str) {
    let deadline = tokio::time::Instant::now() + PROVIDER_WAVEFORM_MAX_WAIT;
    loop {
        let status = state.last_status.read_safe().clone();
        let wait_ms = status.and_then(|st| {
            let playing_uri = st.current_track.as_ref().map(|t| t.uri.as_str());
            provider_waveform_wait_ms(playing_uri, st.position_ms, uri)
        });
        let Some(wait_ms) = wait_ms else {
            return;
        };
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return;
        }
        let step = Duration::from_millis(wait_ms)
            .min(PROVIDER_WAVEFORM_POLL)
            .min(deadline - now);
        tokio::time::sleep(step).await;
    }
}

/// Container/audio extensions accepted when decoding cached remote provider streams (e.g. yt-dlp `.webm`).
const WAVEFORM_PROVIDER_EXTENSIONS: &[&str] = &[
    "flac", "mp3", "ogg", "opus", "wav", "m4a", "aac", "alac", "aiff", "aif", "wv", "ape", "webm",
    "weba", "mka", "mp4",
];

pub(crate) fn allowed_waveform_extensions(is_provider_uri: bool) -> &'static [&'static str] {
    if is_provider_uri {
        WAVEFORM_PROVIDER_EXTENSIONS
    } else {
        crate::commands::paths::AUDIO_EXTENSIONS
    }
}

/// A file the UI asked the waveform of, after the path checks.
#[derive(Debug)]
pub(super) struct WaveformSource {
    pub(super) path: PathBuf,
    /// Version of the file, see [`file_mtime_secs`].
    pub(super) mtime: i64,
    /// The library track, if it is one.
    pub(super) track_id: Option<i64>,
    /// The file is the cached download of a streaming provider's track.
    pub(super) is_provider: bool,
}

impl WaveformSource {
    /// Resolves the path or `auralune-provider://` URI sent by the UI.
    pub(super) async fn resolve(
        state: &AppState,
        path: &str,
        track_id: Option<i64>,
    ) -> Result<Self, CommandError> {
        if !path.starts_with("auralune-provider://") {
            return Self::open_local(&state.db, path, track_id).await;
        }
        let cached_audio =
            crate::commands::integrations::search::cache_meta::resolve_provider_audio_path(
                state, path,
            )
            .await?;
        let path = crate::commands::paths::ensure_readable_async(
            cached_audio,
            allowed_waveform_extensions(true),
        )
        .await?;
        Ok(Self {
            mtime: file_mtime_secs(&path).await,
            path,
            track_id: None,
            is_provider: true,
        })
    }

    pub(super) async fn open_local(
        db: &Database,
        path: &str,
        track_id: Option<i64>,
    ) -> Result<Self, CommandError> {
        let path =
            crate::commands::paths::ensure_readable_async(path, allowed_waveform_extensions(false))
                .await?;
        let track_id = match track_id {
            Some(id) => Some(id),
            None => db
                .find_track_by_path_or_uri(&path.to_string_lossy())
                .await
                .ok()
                .flatten()
                .map(|t| t.id),
        };
        Ok(Self {
            mtime: file_mtime_secs(&path).await,
            path,
            track_id,
            is_provider: false,
        })
    }
}
