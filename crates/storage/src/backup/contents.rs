//! Looking into a backup without touching the database.

use super::{BackupContents, BackupPart};
use std::collections::BTreeSet;

impl BackupContents {
    /// The parts this backup has.
    pub fn parts(&self) -> Vec<BackupPart> {
        BackupPart::ALL
            .into_iter()
            .filter(|part| self.count(*part).is_some())
            .collect()
    }

    /// How many entries a part has; `None` when the backup lacks it, 0 only when it is empty.
    pub fn count(&self, part: BackupPart) -> Option<usize> {
        match part {
            BackupPart::Settings => self.settings.as_ref().map(std::collections::BTreeMap::len),
            BackupPart::Sound => self
                .sound
                .as_ref()
                .map(|sound| sound.settings.len() + sound.presets.len() + sound.devices.len()),
            BackupPart::Themes => self.themes.as_ref().map(|themes| themes.themes.len()),
            BackupPart::Playlists => self
                .playlists
                .as_ref()
                .map(|lists| lists.playlists.len() + lists.smart_playlists.len()),
            BackupPart::Favourites => self
                .favourites
                .as_ref()
                .map(|favourites| favourites.tracks.len() + favourites.merged_artists.len()),
            // Play counts can outlive the history they came from.
            BackupPart::Plays => self.plays.as_ref().map(|plays| {
                let events: usize = plays.tracks.iter().map(|t| t.data.events.len()).sum();
                events.max(plays.tracks.len())
            }),
        }
    }

    /// Drops the parts that are not in `parts`.
    pub fn keep_only(&mut self, parts: &BTreeSet<BackupPart>) {
        for part in BackupPart::ALL {
            if parts.contains(&part) {
                continue;
            }
            match part {
                BackupPart::Settings => self.settings = None,
                BackupPart::Sound => self.sound = None,
                BackupPart::Themes => self.themes = None,
                BackupPart::Playlists => self.playlists = None,
                BackupPart::Favourites => self.favourites = None,
                BackupPart::Plays => self.plays = None,
            }
        }
    }

    /// Indexes of the songs the parts refer to. A damaged backup may name songs it lacks.
    pub fn used_tracks(&self) -> BTreeSet<usize> {
        let in_playlists = self
            .playlists
            .iter()
            .flat_map(|part| part.playlists.iter().flat_map(|p| p.tracks.iter().copied()));
        let in_favourites = self
            .favourites
            .iter()
            .flat_map(|part| part.tracks.iter().map(|t| t.track));
        let in_plays = self
            .plays
            .iter()
            .flat_map(|part| part.tracks.iter().map(|t| t.track));
        in_playlists.chain(in_favourites).chain(in_plays).collect()
    }
}
