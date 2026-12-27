#[cfg(target_os = "linux")]
use desktop_integration::write_waybar_status_to_path;
use desktop_integration::{ControlIpcServer, WaybarStatus, waybar_status_changed};
#[cfg(target_os = "linux")]
use std::fs;

#[test]
fn test_waybar_change_detection_ignores_position_jitter() {
    let base = WaybarStatus {
        text: "A - B".into(),
        alt: "playing".into(),
        tooltip: "B".into(),
        class: "playing".into(),
        percentage: 25,
        volume: 80,
        art_url: None,
        title: "B".into(),
        artist: "A".into(),
        album: String::new(),
        state: "Playing".into(),
        position_ms: 45_000,
        duration_ms: 180_000,
    };

    assert!(waybar_status_changed(None, &base));

    let same_pct_new_pos = WaybarStatus {
        position_ms: 45_500,
        ..base.clone()
    };
    assert!(!waybar_status_changed(Some(&base), &same_pct_new_pos));

    let next_pct = WaybarStatus {
        percentage: 26,
        ..same_pct_new_pos.clone()
    };
    assert!(waybar_status_changed(Some(&base), &next_pct));

    let paused = WaybarStatus {
        state: "Paused".into(),
        class: "paused".into(),
        alt: "paused".into(),
        ..same_pct_new_pos
    };
    assert!(waybar_status_changed(Some(&base), &paused));
}

#[cfg(target_os = "linux")]
#[test]
fn test_waybar_status_serialization_and_write() {
    let tmp_path =
        std::env::temp_dir().join(format!("test_auralune_waybar_{}.json", std::process::id()));
    let tmp_path_str = tmp_path.to_string_lossy().into_owned();
    let status = WaybarStatus {
        text: "Kitsune - Resonance".to_string(),
        alt: "playing".to_string(),
        tooltip: "Resonance\nKitsune\nNeo Tokyo Vibe\n44.1 kHz FLAC".to_string(),
        class: "playing".to_string(),
        percentage: 65,
        volume: 90,
        art_url: Some("/path/to/cover.png".to_string()),
        title: "Resonance".to_string(),
        artist: "Kitsune".to_string(),
        album: "Neo Tokyo Vibe".to_string(),
        state: "Playing".to_string(),
        position_ms: 120000,
        duration_ms: 184000,
    };

    let res = write_waybar_status_to_path(&status, &tmp_path_str);
    assert!(res.is_ok(), "Writing the status file succeeded");

    let read_back = fs::read_to_string(&tmp_path).expect("Read the status file");
    assert!(read_back.contains("\"text\": \"Kitsune - Resonance\""));
    assert!(read_back.contains("\"class\": \"playing\""));
    assert!(read_back.contains("\"percentage\": 65"));

    let _ = fs::remove_file(&tmp_path);
}

#[test]
fn test_control_ipc_command_parsing() {
    let engine = std::sync::Arc::new(audio_engine::AudioEngine::new().expect("AudioEngine init"));

    // Test ping
    let resp = ControlIpcServer::execute_command(&engine, "ping");
    assert_eq!(resp, "PONG: AURALUNE_IPC_OK");

    // Test volume up
    let resp = ControlIpcServer::execute_command(&engine, "vol_up");
    assert_eq!(resp, "OK: VOLUME_UP");

    // Test volume down
    let resp = ControlIpcServer::execute_command(&engine, "vol_down");
    assert_eq!(resp, "OK: VOLUME_DOWN");

    // Test stop
    let resp = ControlIpcServer::execute_command(&engine, "stop");
    assert_eq!(resp, "OK: STOP");

    // Test mute toggle
    let resp = ControlIpcServer::execute_command(&engine, "mute");
    assert!(resp.starts_with("OK:"));

    // Test seek variations
    let resp_seek_pos = ControlIpcServer::execute_command(&engine, "seek 15");
    assert_eq!(resp_seek_pos, "OK: SEEK");

    let resp_seek_neg = ControlIpcServer::execute_command(&engine, "seek -10");
    assert_eq!(resp_seek_neg, "OK: SEEK");

    let resp_seek_missing = ControlIpcServer::execute_command(&engine, "seek");
    assert_eq!(resp_seek_missing, "ERR: MISSING_SEEK_ARG");

    let resp_seek_invalid = ControlIpcServer::execute_command(&engine, "seek not_a_number");
    assert_eq!(resp_seek_invalid, "ERR: INVALID_SEEK_ARG");

    // Test volume boundaries via IPC
    for _ in 0..25 {
        ControlIpcServer::execute_command(&engine, "vol_up");
    }
    assert!(engine.volume() <= 1.0, "Volume should clamp at 1.0 via IPC");

    for _ in 0..25 {
        ControlIpcServer::execute_command(&engine, "vol_down");
    }
    assert!(engine.volume() >= 0.0, "Volume should clamp at 0.0 via IPC");

    // Test unknown command
    let resp = ControlIpcServer::execute_command(&engine, "unknown_cmd_xyz");
    assert!(resp.starts_with("ERR: UNKNOWN_COMMAND"));
}

#[test]
fn mute_gives_back_the_volume_it_took() {
    let engine = std::sync::Arc::new(audio_engine::AudioEngine::new().expect("AudioEngine init"));
    engine.set_volume(0.3).expect("volume");

    assert_eq!(
        ControlIpcServer::execute_command(&engine, "mute"),
        "OK: MUTED"
    );
    assert_eq!(engine.volume(), 0.0);
    assert_eq!(
        ControlIpcServer::execute_command(&engine, "mute"),
        "OK: UNMUTED"
    );
    assert!((engine.volume() - 0.3).abs() < 1e-6);

    // Turned down by hand: there is no level to give back, and full volume would be a shock.
    engine.set_volume(0.0).expect("volume");
    ControlIpcServer::execute_command(&engine, "mute");
    assert!((engine.volume() - 0.5).abs() < 1e-6);
}
