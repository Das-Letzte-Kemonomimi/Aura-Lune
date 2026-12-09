//! The host bridge reports failures as a typed error, so callers can tell an engine failure from a
//! host one instead of parsing text.

use audio_engine::{AudioEngine, AudioEngineError};
use desktop_integration::{EngineHostBridge, HostBridgeError, PlaybackHostBridge};
use std::sync::Arc;

#[test]
fn opening_a_missing_file_fails_with_the_engines_own_error() {
    let engine = Arc::new(AudioEngine::new().expect("engine init"));
    let bridge = EngineHostBridge::new(engine);

    let err = bridge
        .open_uri("/definitely/not/here/missing.flac")
        .expect_err("a missing file cannot be opened");

    assert!(
        matches!(
            err,
            HostBridgeError::Engine(AudioEngineError::FileNotFound(_))
        ),
        "{err:?}"
    );
    assert!(err.to_string().contains("missing.flac"));
}

#[test]
fn a_host_failure_keeps_its_message_and_source() {
    #[derive(Debug, thiserror::Error)]
    #[error("queue is locked")]
    struct Locked;

    let err = HostBridgeError::host(Locked);

    assert_eq!(err.to_string(), "queue is locked");
    assert!(matches!(err, HostBridgeError::Host(_)));
}
