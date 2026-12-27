use desktop_integration::{LateMediaControls, MediaControls, MediaTrackInfo};
use domain::PlaybackState;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Recorder(Mutex<Vec<String>>);

impl Recorder {
    fn calls(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }

    fn note(&self, call: String) {
        self.0.lock().unwrap().push(call);
    }
}

impl MediaControls for Recorder {
    fn update_track(&self, info: MediaTrackInfo) {
        self.note(format!("track {}", info.title));
    }
    fn update_playback_status(&self, state: PlaybackState) {
        self.note(format!("state {state:?}"));
    }
    fn update_volume(&self, volume: f64) {
        self.note(format!("volume {volume}"));
    }
    fn emit_seeked(&self, position_ms: u64) {
        self.note(format!("seek {position_ms}"));
    }
    fn is_active(&self) -> bool {
        false
    }
    fn backend_name(&self) -> &'static str {
        "Recorder"
    }
}

fn track(title: &str) -> MediaTrackInfo {
    MediaTrackInfo {
        title: title.to_string(),
        ..Default::default()
    }
}

#[test]
fn the_backend_gets_the_newest_state_sent_while_it_was_connecting() {
    let controls = LateMediaControls::default();
    assert!(controls.is_active());
    controls.update_track(track("First"));
    controls.emit_seeked(3);
    controls.update_track(track("Second"));
    controls.update_playback_status(PlaybackState::Paused);
    controls.emit_seeked(5);

    let backend = Arc::new(Recorder::default());
    controls.attach(backend.clone());

    assert_eq!(backend.calls(), ["track Second", "state Paused", "seek 5"]);
    assert!(!controls.is_active(), "the backend answers once attached");
    assert_eq!(controls.backend_name(), "Recorder");
}

#[test]
fn updates_go_straight_to_an_attached_backend() {
    let controls = LateMediaControls::default();
    let backend = Arc::new(Recorder::default());
    controls.attach(backend.clone());
    controls.attach(Arc::new(Recorder::default()));

    controls.update_volume(0.5);
    controls.emit_seeked(1200);

    assert_eq!(backend.calls(), ["volume 0.5", "seek 1200"]);
}

#[test]
fn a_seek_in_the_song_before_is_not_kept_for_the_next_one() {
    let controls = LateMediaControls::default();
    controls.update_track(track("First"));
    controls.emit_seeked(5);
    controls.update_track(track("Second"));

    let backend = Arc::new(Recorder::default());
    controls.attach(backend.clone());

    assert_eq!(backend.calls(), ["track Second"]);
}
