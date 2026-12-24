//! Reading the parts of a backup from the database.

use super::setting_class::settings_of_part;
use super::*;
use crate::artist_aliases::load_aliases;
use crate::{Database, StorageError};
use sqlx::{Row, SqliteConnection};
use std::collections::{BTreeSet, HashMap};
use tracing::warn;

/// Collects the songs the parts mention and hands out their indexes.
#[derive(Default)]
struct TrackIndex {
    ids: Vec<i64>,
    index: HashMap<i64, usize>,
}

impl TrackIndex {
    fn of(&mut self, track_id: i64) -> usize {
        *self.index.entry(track_id).or_insert_with(|| {
            self.ids.push(track_id);
            self.ids.len() - 1
        })
    }
}

async fn read_settings(
    conn: &mut SqliteConnection,
    part: BackupPart,
) -> Result<BTreeMap<String, String>, StorageError> {
    let keys = settings_of_part(part);
    let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, value FROM app_settings;")
        .fetch_all(conn)
        .await?;
    Ok(rows
        .into_iter()
        .filter(|(key, _)| keys.contains(&key.as_str()))
        .collect())
}

async fn read_sound(conn: &mut SqliteConnection) -> Result<SoundPart, StorageError> {
    let settings = read_settings(conn, BackupPart::Sound).await?;
    let presets = sqlx::query_as(
        "SELECT name, engine, pitch_semitones, tempo_ratio, rate_ratio FROM dsp_presets ORDER BY id;",
    )
    .fetch_all(&mut *conn)
    .await?;
    let devices = sqlx::query(
        "SELECT device, label, profile_json FROM device_sound_profiles ORDER BY device;",
    )
    .fetch_all(conn)
    .await?
    .iter()
    .filter_map(|row| {
        let device: String = row.get("device");
        match serde_json::from_str(row.get("profile_json")) {
            Ok(profile) => Some(BackupDevice {
                device,
                label: row.get("label"),
                profile,
            }),
            Err(e) => {
                warn!("Left the unreadable sound of '{device}' out of the backup: {e}");
                None
            }
        }
    })
    .collect();
    Ok(SoundPart {
        settings,
        presets,
        devices,
    })
}

async fn read_playlists(
    conn: &mut SqliteConnection,
    tracks: &mut TrackIndex,
) -> Result<PlaylistsPart, StorageError> {
    let entries: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT playlist_id, track_id FROM playlist_tracks ORDER BY playlist_id, position, rowid;",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut tracks_of: HashMap<i64, Vec<usize>> = HashMap::new();
    for (playlist_id, track_id) in entries {
        tracks_of
            .entry(playlist_id)
            .or_default()
            .push(tracks.of(track_id));
    }
    let playlists = sqlx::query(
        "SELECT id, name, description, pinned, created_at, cover_path FROM playlists ORDER BY id;",
    )
    .fetch_all(&mut *conn)
    .await?
    .iter()
    .map(|row| BackupPlaylist {
        name: row.get("name"),
        description: row.get("description"),
        pinned: row.get::<i64, _>("pinned") != 0,
        created_at: row.get("created_at"),
        cover: row
            .get::<Option<String>, _>("cover_path")
            .filter(|cover| !cover.trim().is_empty()),
        tracks: tracks_of.remove(&row.get("id")).unwrap_or_default(),
    })
    .collect();
    let smart_playlists = sqlx::query("SELECT name, rules_json FROM smart_playlists ORDER BY id;")
        .fetch_all(conn)
        .await?
        .iter()
        .filter_map(|row| {
            let name: String = row.get("name");
            match serde_json::from_str(row.get("rules_json")) {
                Ok(rules) => Some(BackupSmartPlaylist { name, rules }),
                Err(e) => {
                    warn!("Left the unreadable smart playlist '{name}' out of the backup: {e}");
                    None
                }
            }
        })
        .collect();
    Ok(PlaylistsPart {
        playlists,
        smart_playlists,
    })
}

async fn read_favourites(
    conn: &mut SqliteConnection,
    tracks: &mut TrackIndex,
) -> Result<FavouritesPart, StorageError> {
    // Ordered by track, so a backup of the same data is the same file.
    let mut by_track: BTreeMap<i64, TrackFavourites> = BTreeMap::new();
    let marks: Vec<(i64, bool, i64)> = sqlx::query_as(
        "SELECT id, COALESCE(is_favorite, 0), COALESCE(rating, 0) FROM tracks
         WHERE is_favorite = 1 OR rating > 0;",
    )
    .fetch_all(&mut *conn)
    .await?;
    for (id, favorite, rating) in marks {
        let track = by_track.entry(id).or_default();
        track.favorite = favorite;
        track.rating = rating;
    }
    let resume: Vec<(i64, i64, i64)> =
        sqlx::query_as("SELECT track_id, position_ms, updated_at FROM playback_bookmarks;")
            .fetch_all(&mut *conn)
            .await?;
    for (id, position_ms, updated_at) in resume {
        by_track.entry(id).or_default().resume = Some(BackupResumePoint {
            position_ms,
            updated_at,
        });
    }
    let cues: Vec<(i64, String, i64, i64)> = sqlx::query_as(
        "SELECT track_id, name, position_ms, created_at FROM track_bookmarks ORDER BY id;",
    )
    .fetch_all(&mut *conn)
    .await?;
    for (id, name, position_ms, created_at) in cues {
        by_track
            .entry(id)
            .or_default()
            .cue_points
            .push(BackupCuePoint {
                name,
                position_ms,
                created_at,
            });
    }
    let merged_artists = load_aliases(conn)
        .await?
        .into_iter()
        .map(|alias| BackupArtistMerge {
            name: alias.alias_name,
            into: alias.target_name,
        })
        .collect();
    Ok(FavouritesPart {
        tracks: by_track
            .into_iter()
            .map(|(id, data)| OfTrack {
                track: tracks.of(id),
                data,
            })
            .collect(),
        merged_artists,
    })
}

async fn read_plays(
    conn: &mut SqliteConnection,
    tracks: &mut TrackIndex,
) -> Result<PlaysPart, StorageError> {
    let mut by_track: BTreeMap<i64, TrackPlays> = BTreeMap::new();
    let counters: Vec<(i64, i64, i64, Option<i64>)> = sqlx::query_as(
        "SELECT id, COALESCE(play_count, 0), COALESCE(total_play_time_ms, 0), last_played_at
         FROM tracks
         WHERE play_count > 0 OR total_play_time_ms > 0 OR last_played_at IS NOT NULL;",
    )
    .fetch_all(&mut *conn)
    .await?;
    for (id, play_count, total_play_time_ms, last_played_at) in counters {
        by_track.insert(
            id,
            TrackPlays {
                play_count,
                total_play_time_ms,
                last_played_at,
                events: Vec::new(),
            },
        );
    }
    let events = sqlx::query("SELECT * FROM play_events ORDER BY started_at, id;")
        .fetch_all(conn)
        .await?;
    for row in &events {
        by_track
            .entry(row.get("track_id"))
            .or_default()
            .events
            .push(sqlx::FromRow::from_row(row)?);
    }
    Ok(PlaysPart {
        tracks: by_track
            .into_iter()
            .map(|(id, data)| OfTrack {
                track: tracks.of(id),
                data,
            })
            .collect(),
    })
}

/// Describes the songs, in the order their indexes were handed out.
async fn read_tracks(
    conn: &mut SqliteConnection,
    tracks: &TrackIndex,
) -> Result<Vec<BackupTrack>, StorageError> {
    let ids = serde_json::to_string(&tracks.ids)?;
    let rows = sqlx::query(
        "SELECT t.path, t.title, t.artist, a.title AS album, t.disc_no, t.track_no,
                t.duration_ms, t.audio_md5
         FROM json_each(?1) wanted
         JOIN tracks t ON t.id = wanted.value
         LEFT JOIN albums a ON a.id = t.album_id
         ORDER BY wanted.key;",
    )
    .bind(ids)
    .fetch_all(conn)
    .await?;
    if rows.len() != tracks.ids.len() {
        return Err(StorageError::Sqlx(sqlx::Error::RowNotFound));
    }
    rows.iter()
        .map(|row| Ok(sqlx::FromRow::from_row(row)?))
        .collect()
}

impl Database {
    /// Reads the chosen parts, all as they are at one moment.
    pub async fn read_backup(
        &self,
        parts: &BTreeSet<BackupPart>,
    ) -> Result<BackupContents, StorageError> {
        // Themes are parsed by their own reader; they do not depend on the other tables.
        let themes = if parts.contains(&BackupPart::Themes) {
            Some(ThemesPart {
                active: self.get_app_setting("active_theme_id").await?,
                themes: self.list_themes().await?,
            })
        } else {
            None
        };

        let mut tx = self.pool.begin().await?;
        let mut tracks = TrackIndex::default();
        let mut contents = BackupContents {
            themes,
            ..BackupContents::default()
        };
        if parts.contains(&BackupPart::Settings) {
            contents.settings = Some(read_settings(&mut tx, BackupPart::Settings).await?);
        }
        if parts.contains(&BackupPart::Sound) {
            contents.sound = Some(read_sound(&mut tx).await?);
        }
        if parts.contains(&BackupPart::Playlists) {
            contents.playlists = Some(read_playlists(&mut tx, &mut tracks).await?);
        }
        if parts.contains(&BackupPart::Favourites) {
            contents.favourites = Some(read_favourites(&mut tx, &mut tracks).await?);
        }
        if parts.contains(&BackupPart::Plays) {
            contents.plays = Some(read_plays(&mut tx, &mut tracks).await?);
        }
        contents.tracks = read_tracks(&mut tx, &tracks).await?;
        tx.commit().await?;
        Ok(contents)
    }
}
