use desktop_integration::{build_activity_payload, DiscordTrackInfo};
use domain::PlaybackState;

#[test]
fn test_build_activity_payload_playing_with_timestamps() {
    let track = DiscordTrackInfo {
        title: "Kitsune Dream".to_string(),
        artist: "Moon Foxes".to_string(),
        album: "Lofi Beats".to_string(),
        duration_ms: 180_000,
        art_url: Some("https://example.com/cover.jpg".to_string()),
    };

    let payload = build_activity_payload(
        &track,
        PlaybackState::Playing,
        30_000,
        180_000,
        1_700_000_000,
    );

    assert_eq!(payload["name"], "Auralune");
    assert_eq!(payload["type"], 2);
    assert_eq!(payload["details"], "Kitsune Dream");
    assert_eq!(payload["state"], "Moon Foxes");
    assert_eq!(
        payload["assets"]["large_image"],
        "https://example.com/cover.jpg"
    );
    assert_eq!(payload["assets"]["large_text"], "Lofi Beats");

    let ts = &payload["timestamps"];
    assert!(ts.is_object());
    assert_eq!(ts["start"], 1_700_000_000 - 30);
    assert_eq!(ts["end"], 1_700_000_000 - 30 + 180);
}

#[test]
fn test_build_activity_payload_paused_omits_timestamps() {
    let track = DiscordTrackInfo {
        title: "Paused Track".to_string(),
        artist: "".to_string(),
        album: "".to_string(),
        duration_ms: 200_000,
        art_url: None,
    };

    let payload = build_activity_payload(
        &track,
        PlaybackState::Paused,
        10_000,
        200_000,
        1_700_000_000,
    );

    assert_eq!(payload["details"], "Paused Track");
    assert_eq!(payload["state"], "Auralune");
    assert_eq!(payload["assets"]["large_text"], "Auralune Player");
    assert!(payload.get("timestamps").is_none());
}

#[test]
fn test_build_activity_payload_truncates_long_strings() {
    let long_title = "A".repeat(200);
    let track = DiscordTrackInfo {
        title: long_title,
        artist: "Artist".to_string(),
        album: "Album".to_string(),
        duration_ms: 100_000,
        art_url: None,
    };

    let payload = build_activity_payload(&track, PlaybackState::Playing, 0, 100_000, 1_700_000_000);
    let details = payload["details"].as_str().unwrap();
    assert!(details.len() <= 135);
    assert!(details.ends_with('…'));
}
