//! Discord Rich Presence JSON payload construction.

use super::DiscordTrackInfo;
use domain::PlaybackState;
use serde_json::json;

const LOGO_URL: &str = "https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/src-tauri/icons/128x128.png";
const MAX_TEXT_CHARS: usize = 128;

/// `text` the way Discord takes it, or `default` when there is none. Discord refuses texts
/// shorter than two characters, and the whole activity with them.
fn text_or(text: &str, default: &str) -> String {
    let text = text.trim();
    match text.chars().count() {
        0 => default.to_string(),
        // A blank that is not trimmed away like a space.
        1 => format!("{text}\u{2800}"),
        2..=MAX_TEXT_CHARS => text.to_string(),
        _ => text.chars().take(MAX_TEXT_CHARS - 1).chain(['…']).collect(),
    }
}

/// Builds the activity structure (Activity Type 2: Listening) for Discord RPC.
///
/// Discord Rich Presence rules for Activity Type 2 (Listening):
/// - `details`: track title (line 1)
/// - `state`: artist (line 2). The album is not repeated here, because it appears
///   in line 3 as `assets.large_text` or the cover tooltip.
/// - `assets.large_text`: album (line 3 / tooltip)
/// - `timestamps`: progress bar. Discord needs `start` and `end` in UNIX seconds to draw
///   the progress bar with the current and total time (e.g. 01:42 [====-----] 03:07).
pub fn build_activity_payload(
    track: &DiscordTrackInfo,
    playback_state: PlaybackState,
    current_position_ms: u64,
    current_duration_ms: u64,
    now_unix: u64,
) -> serde_json::Value {
    // ONLY public HTTPS/HTTP addresses or asset keys may be sent to the Discord Gateway.
    let large_image = track
        .art_url
        .as_deref()
        .filter(|url| url.starts_with("http://") || url.starts_with("https://"))
        .unwrap_or(LOGO_URL);

    let mut activity = json!({
        "name": "Auralune",
        "type": 2, // 2 = Listening to
        "details": text_or(&track.title, "Unknown Track"),
        "state": text_or(&track.artist, "Auralune"),
        "assets": {
            "large_image": large_image,
            "large_text": text_or(&track.album, "Auralune Player")
        },
        "buttons": [
            {
                "label": "Auralune Player",
                "url": "https://github.com/Das-Letzte-Kemonomimi/Aura-Lune"
            }
        ]
    });

    if playback_state == PlaybackState::Playing {
        let start = now_unix.saturating_sub(current_position_ms / 1000);
        let duration_secs = current_duration_ms / 1000;
        activity["timestamps"] = if duration_secs > 0 {
            json!({ "start": start, "end": start + duration_secs })
        } else {
            json!({ "start": start })
        };
    }
    activity
}
