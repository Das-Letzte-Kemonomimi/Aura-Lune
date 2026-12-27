//! Media controls that can be used before their backend has connected.

use super::{MediaControls, MediaTrackInfo};
use domain::PlaybackState;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};

/// Stands in for a backend that is still connecting (the D-Bus session bus can take a while).
///
/// Until [`attach`](Self::attach) it keeps the newest track, state, volume and position, and hands
/// them to the backend then.
#[derive(Default)]
pub struct LateMediaControls {
    backend: OnceLock<Arc<dyn MediaControls>>,
    pending: Mutex<Pending>,
}

#[derive(Default)]
struct Pending {
    track: Option<MediaTrackInfo>,
    state: Option<PlaybackState>,
    volume: Option<f64>,
    /// The last seek in `track`, such as the place where a restored song resumes.
    position_ms: Option<u64>,
}

impl LateMediaControls {
    /// Hands over to `backend`. Only the first call counts.
    pub fn attach(&self, backend: Arc<dyn MediaControls>) {
        // Held until the backend is in place, so that no newer update can overtake these.
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        if self.backend.get().is_some() {
            return;
        }
        let kept = std::mem::take(&mut *pending);
        if let Some(track) = kept.track {
            backend.update_track(track);
        }
        if let Some(state) = kept.state {
            backend.update_playback_status(state);
        }
        if let Some(volume) = kept.volume {
            backend.update_volume(volume);
        }
        if let Some(position_ms) = kept.position_ms {
            backend.emit_seeked(position_ms);
        }
        let _ = self.backend.set(backend);
    }

    /// Calls `send` with the backend, or `keep` while there is none.
    fn deliver(&self, send: impl FnOnce(&dyn MediaControls), keep: impl FnOnce(&mut Pending)) {
        if let Some(backend) = self.backend.get() {
            return send(backend.as_ref());
        }
        let mut pending = self.pending.lock().unwrap_or_else(PoisonError::into_inner);
        match self.backend.get() {
            Some(backend) => send(backend.as_ref()),
            None => keep(&mut pending),
        }
    }
}

impl MediaControls for LateMediaControls {
    fn update_track(&self, info: MediaTrackInfo) {
        // Only one of the two closures runs, so the track is moved, never cloned.
        let info = std::cell::Cell::new(Some(info));
        self.deliver(
            |backend| {
                if let Some(info) = info.take() {
                    backend.update_track(info);
                }
            },
            |pending| {
                let info = info.take();
                let is_same = match (&pending.track, &info) {
                    (Some(old), Some(new)) => old.is_same_song(new),
                    _ => false,
                };
                if !is_same {
                    pending.position_ms = None;
                }
                pending.track = info;
            },
        );
    }

    fn update_playback_status(&self, state: PlaybackState) {
        self.deliver(
            |backend| backend.update_playback_status(state),
            |pending| pending.state = Some(state),
        );
    }

    fn update_volume(&self, volume: f64) {
        self.deliver(
            |backend| backend.update_volume(volume),
            |pending| pending.volume = Some(volume),
        );
    }

    fn emit_seeked(&self, position_ms: u64) {
        self.deliver(
            |backend| backend.emit_seeked(position_ms),
            |pending| pending.position_ms = Some(position_ms),
        );
    }

    /// `true` while connecting: what is sent then is kept for the backend.
    fn is_active(&self) -> bool {
        self.backend.get().is_none_or(|backend| backend.is_active())
    }

    fn backend_name(&self) -> &'static str {
        self.backend
            .get()
            .map_or("Connecting", |backend| backend.backend_name())
    }
}
