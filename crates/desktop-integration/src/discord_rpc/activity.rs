//! Discord Rich Presence JSON payload construction.

use super::DiscordTrackInfo;
use domain::PlaybackState;

fn truncate_str(s: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        s.chars()
            .take(max_chars.saturating_sub(1))
            .collect::<String>()
            + "…"
    }
}

/// Discord refuses texts shorter than two characters, and the whole activity with them.
fn activity_text(s: &str) -> String {
    let text = truncate_str(s.trim(), 128);
    if text.chars().count() < 2 {
        // A blank that is not trimmed away like a space.
        return text + "\u{2800}";
    }
    text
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
    let is_playing = playback_state == PlaybackState::Playing;

    // Line 1: track title
    let details = if track.title.trim().is_empty() {
        "Unknown Track".to_string()
    } else {
        activity_text(&track.title)
    };

    // Line 2: artist (only the artist, without repeating the album)
    let state = if !track.artist.trim().is_empty() {
        activity_text(&track.artist)
    } else {
        "Auralune".to_string()
    };

    // Line 3: album (and the cover tooltip)
    let large_text = if !track.album.trim().is_empty() {
        activity_text(&track.album)
    } else {
        "Auralune Player".to_string()
    };

    // Timestamps for the Discord progress bar (Type 2: Listening)
    // Discord renders the progress bar only when both `start` and `end` are present (in unix seconds)
    let timestamps = if is_playing {
        let elapsed_secs = current_position_ms / 1000;
        let start_time = now_unix.saturating_sub(elapsed_secs);
        let duration_secs = current_duration_ms / 1000;

        if duration_secs > 0 {
            Some(serde_json::json!({
                "start": start_time,
                "end": start_time + duration_secs
            }))
        } else {
            Some(serde_json::json!({
                "start": start_time
            }))
        }
    } else {
        None
    };

    // ONLY public HTTPS/HTTP addresses or asset keys may be sent to the Discord Gateway.
    let default_logo_url = "https://raw.githubusercontent.com/Das-Letzte-Kemonomimi/Aura-Lune/main/src-tauri/icons/128x128.png";
    let large_image = match &track.art_url {
        Some(url) if url.starts_with("http://") || url.starts_with("https://") => url.clone(),
        _ => default_logo_url.to_string(),
    };

    let mut activity = serde_json::json!({
        "name": "Auralune",
        "type": 2, // 2 = Listening to
        "details": details,
        "state": state,
        "assets": {
            "large_image": large_image,
            "large_text": large_text
        },
        "buttons": [
            {
                "label": "Auralune Player",
                "url": "https://github.com/Das-Letzte-Kemonomimi/Aura-Lune"
            }
        ]
    });

    if let Some(ts) = timestamps {
        activity["timestamps"] = ts;
    }

    activity
}
