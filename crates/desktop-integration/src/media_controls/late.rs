//! Media controls that can be used before their backend has connected.

use super::{MediaControls, MediaTrackInfo};
use audio_engine::sync::LockExt;
use domain::PlaybackState;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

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

/// Where an update goes.
enum Route<'a> {
    Backend(&'a dyn MediaControls),
    /// There is no backend yet, and none is put in place while this is held.
    Waiting(MutexGuard<'a, Pending>),
}

impl LateMediaControls {
    /// Hands over to `backend`. Only the first call counts.
    pub fn attach(&self, backend: Arc<dyn MediaControls>) {
        // Held until the backend is in place, so that no newer update can overtake these.
        let mut pending = self.pending.lock_safe();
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

    fn route(&self) -> Route<'_> {
        if let Some(backend) = self.backend.get() {
            return Route::Backend(backend.as_ref());
        }
        let pending = self.pending.lock_safe();
        // The backend may have arrived while this waited for the lock.
        match self.backend.get() {
            Some(backend) => Route::Backend(backend.as_ref()),
            None => Route::Waiting(pending),
        }
    }
}

impl MediaControls for LateMediaControls {
    fn update_track(&self, info: MediaTrackInfo) {
        match self.route() {
            Route::Backend(backend) => backend.update_track(info),
            Route::Waiting(mut pending) => {
                let is_same = pending
                    .track
                    .as_ref()
                    .is_some_and(|old| old.is_same_song(&info));
                if !is_same {
                    pending.position_ms = None;
                }
                pending.track = Some(info);
            }
        }
    }

    fn update_playback_status(&self, state: PlaybackState) {
        match self.route() {
            Route::Backend(backend) => backend.update_playback_status(state),
            Route::Waiting(mut pending) => pending.state = Some(state),
        }
    }

    fn update_volume(&self, volume: f64) {
        match self.route() {
            Route::Backend(backend) => backend.update_volume(volume),
            Route::Waiting(mut pending) => pending.volume = Some(volume),
        }
    }

    fn emit_seeked(&self, position_ms: u64) {
        match self.route() {
            Route::Backend(backend) => backend.emit_seeked(position_ms),
            Route::Waiting(mut pending) => pending.position_ms = Some(position_ms),
        }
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
