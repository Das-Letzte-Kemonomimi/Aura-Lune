//! Files that versions before the `.auralune-backup` format exported: a profile (DSP presets,
//! themes and playlists) or a single theme, both as JSON.

use super::archive::{Backup, damaged};
use crate::commands::error::CommandError;
use domain::Theme;
use serde::Deserialize;
use std::collections::HashMap;
use storage::{
    BackupContents, BackupPlaylist, BackupPreset, BackupSmartPlaylist, BackupTrack, PlaylistsPart,
    SoundPart, ThemesPart,
};

#[derive(Deserialize)]
struct LegacyProfile {
    version: String,
    #[serde(default)]
    exported_at_timestamp: i64,
    dsp_presets: Vec<BackupPreset>,
    /// Kept as JSON, so that one broken theme does not spoil the file.
    themes: Vec<serde_json::Value>,
    playlists: Vec<LegacyPlaylist>,
    /// Missing from backups made before 2.6.
    #[serde(default)]
    smart_playlists: Vec<BackupSmartPlaylist>,
}

#[derive(Deserialize)]
struct LegacyPlaylist {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    track_paths: Vec<String>,
}

pub(super) fn parse_backup(json: &[u8]) -> Result<Backup, CommandError> {
    let value: serde_json::Value = serde_json::from_slice(json).map_err(damaged)?;
    if value.get("tokens").is_some() {
        return Ok(Backup {
            contents: BackupContents {
                themes: Some(ThemesPart {
                    active: None,
                    themes: vec![serde_json::from_value(value).map_err(damaged)?],
                }),
                ..BackupContents::default()
            },
            ..Backup::default()
        });
    }
    let profile: LegacyProfile = serde_json::from_value(value)
        .map_err(|_| CommandError::validation("This file is not an Aura-Lune backup or theme"))?;
    Ok(profile.into())
}

impl From<LegacyProfile> for Backup {
    fn from(profile: LegacyProfile) -> Self {
        let mut tracks: Vec<BackupTrack> = Vec::new();
        let mut index_of: HashMap<String, usize> = HashMap::new();
        let playlists = profile
            .playlists
            .into_iter()
            .map(|playlist| BackupPlaylist {
                name: playlist.name,
                description: playlist.description,
                pinned: playlist.pinned,
                created_at: profile.exported_at_timestamp,
                cover: None,
                tracks: playlist
                    .track_paths
                    .into_iter()
                    .map(|path| {
                        *index_of.entry(path.clone()).or_insert_with(|| {
                            tracks.push(BackupTrack {
                                path,
                                ..BackupTrack::default()
                            });
                            tracks.len() - 1
                        })
                    })
                    .collect(),
            })
            .collect();
        let themes: Vec<Theme> = profile
            .themes
            .into_iter()
            .filter_map(|theme| serde_json::from_value(theme).ok())
            .collect();
        Self {
            app_version: profile.version,
            created_at: profile.exported_at_timestamp,
            contents: BackupContents {
                tracks,
                sound: (!profile.dsp_presets.is_empty()).then(|| SoundPart {
                    presets: profile.dsp_presets,
                    ..SoundPart::default()
                }),
                themes: (!themes.is_empty()).then_some(ThemesPart {
                    active: None,
                    themes,
                }),
                playlists: Some(PlaylistsPart {
                    playlists,
                    smart_playlists: profile.smart_playlists,
                }),
                ..BackupContents::default()
            },
            ..Self::default()
        }
    }
}
