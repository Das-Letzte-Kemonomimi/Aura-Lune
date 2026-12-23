//! Tells a self-hosted server about plays of its tracks.
//!
//! Server tracks have no library row, so the local history never sees them. They get their own
//! [`ListeningTracker`], which gives them the same "this counts as a play" rule.

use domain::listening::{ListeningTracker, PlaybackSample};
use providers::{parse_logical_uri, CatalogItemKind};

/// A play to send to the server it came from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerPlay {
    pub provider_id: String,
    pub track_id: String,
    /// Unix seconds.
    pub started_at: i64,
}

#[derive(Debug, Default)]
pub struct ServerPlayWatch {
    tracker: ListeningTracker,
    /// The last sample was a server track, so the tracker must hear that it ended.
    following: bool,
}

impl ServerPlayWatch {
    pub const fn new() -> Self {
        Self {
            tracker: ListeningTracker::new(),
            following: false,
        }
    }

    /// Feeds one playback tick; returns the play at the moment it counts, once per playback.
    pub fn on_sample(&mut self, sample: &PlaybackSample, uri: Option<&str>) -> Option<ServerPlay> {
        let target = uri
            .and_then(parse_logical_uri)
            .filter(|(_, kind, _)| *kind == CatalogItemKind::Track);
        let was_following = std::mem::replace(&mut self.following, target.is_some());
        if target.is_none() && !was_following {
            return None;
        }
        let mut sample = sample.clone();
        // The tracker only needs to know that this is a track; the queue item ID tells
        // one from another.
        sample.track_id = target.as_ref().map(|_| 0);
        let counted = self
            .tracker
            .on_sample(&sample)
            .into_iter()
            .find(|update| update.became_counted)?;
        let (provider_id, _, track_id) = target?;
        Some(ServerPlay {
            provider_id,
            track_id,
            started_at: counted.started_at,
        })
    }
}
