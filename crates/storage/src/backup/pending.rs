//! Restored data of songs, given to a track at once or kept until a scan finds the song.

use super::*;
use crate::sql_helpers::unix_now_secs;
use crate::{Database, StorageError};
use sqlx::SqliteConnection;
use tracing::{info, warn};

/// What one part of a backup holds for one song.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum TrackPayload {
    Playlists(Vec<PlaylistSlot>),
    Favourites(TrackFavourites),
    Plays(TrackPlays),
}

/// A place in a playlist of this library.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct PlaylistSlot {
    pub playlist_id: i64,
    pub position: i64,
    /// Leave the playlist alone if it already has the song somewhere.
    pub only_if_missing: bool,
}

impl TrackPayload {
    fn part(&self) -> BackupPart {
        match self {
            Self::Playlists(_) => BackupPart::Playlists,
            Self::Favourites(_) => BackupPart::Favourites,
            Self::Plays(_) => BackupPart::Plays,
        }
    }

    /// Adds this to a track. Nothing the track has is lost, and doing it twice changes nothing.
    pub(super) async fn give_to(
        &self,
        conn: &mut SqliteConnection,
        track_id: i64,
    ) -> Result<(), StorageError> {
        match self {
            Self::Playlists(slots) => give_slots(conn, track_id, slots).await,
            Self::Favourites(data) => give_favourites(conn, track_id, data).await,
            Self::Plays(data) => give_plays(conn, track_id, data).await,
        }
    }

    /// Keeps this until a scan finds the song.
    pub(super) async fn keep_for(
        &self,
        conn: &mut SqliteConnection,
        track: &BackupTrack,
    ) -> Result<(), StorageError> {
        let identity = serde_json::to_string(track)?;
        let part = self.part().as_str();
        let waiting: Option<String> = sqlx::query_scalar(
            "SELECT payload_json FROM pending_restores WHERE part = ?1 AND identity_json = ?2;",
        )
        .bind(part)
        .bind(&identity)
        .fetch_optional(&mut *conn)
        .await?;
        let payload = match (self, waiting.map(|json| serde_json::from_str(&json))) {
            // An earlier restore already gave the song its place in some of the playlists.
            (Self::Playlists(new), Some(Ok(Self::Playlists(mut slots)))) => {
                let taken: Vec<i64> = slots.iter().map(|slot| slot.playlist_id).collect();
                slots.extend(
                    new.iter()
                        .filter(|slot| !taken.contains(&slot.playlist_id))
                        .cloned(),
                );
                Self::Playlists(slots)
            }
            _ => self.clone(),
        };
        sqlx::query(
            "INSERT OR REPLACE INTO pending_restores (part, identity_json, payload_json, created_at)
             VALUES (?1, ?2, ?3, ?4);",
        )
        .bind(part)
        .bind(identity)
        .bind(serde_json::to_string(&payload)?)
        .bind(unix_now_secs())
        .execute(conn)
        .await?;
        Ok(())
    }
}

async fn give_slots(
    conn: &mut SqliteConnection,
    track_id: i64,
    slots: &[PlaylistSlot],
) -> Result<(), StorageError> {
    for slot in slots {
        // The playlist may have been deleted while the song was waiting.
        sqlx::query(
            "INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, position)
             SELECT ?1, ?2, ?3
             WHERE EXISTS (SELECT 1 FROM playlists WHERE id = ?1)
               AND NOT (?4 AND EXISTS (
                   SELECT 1 FROM playlist_tracks WHERE playlist_id = ?1 AND track_id = ?2));",
        )
        .bind(slot.playlist_id)
        .bind(track_id)
        .bind(slot.position)
        .bind(slot.only_if_missing)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

async fn give_favourites(
    conn: &mut SqliteConnection,
    track_id: i64,
    data: &TrackFavourites,
) -> Result<(), StorageError> {
    sqlx::query(
        "UPDATE tracks SET
             is_favorite = MAX(COALESCE(is_favorite, 0), ?2),
             rating = CASE WHEN COALESCE(rating, 0) = 0 THEN ?3 ELSE rating END
         WHERE id = ?1;",
    )
    .bind(track_id)
    .bind(data.favorite)
    .bind(data.rating.clamp(0, 5))
    .execute(&mut *conn)
    .await?;
    if let Some(resume) = &data.resume {
        sqlx::query(
            "INSERT OR IGNORE INTO playback_bookmarks (track_id, position_ms, updated_at)
             VALUES (?1, ?2, ?3);",
        )
        .bind(track_id)
        .bind(resume.position_ms.max(0))
        .bind(resume.updated_at)
        .execute(&mut *conn)
        .await?;
    }
    for cue in &data.cue_points {
        sqlx::query(
            "INSERT INTO track_bookmarks (track_id, name, position_ms, created_at)
             SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (
                 SELECT 1 FROM track_bookmarks
                 WHERE track_id = ?1 AND name = ?2 AND position_ms = ?3);",
        )
        .bind(track_id)
        .bind(&cue.name)
        .bind(cue.position_ms.max(0))
        .bind(cue.created_at)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

async fn give_plays(
    conn: &mut SqliteConnection,
    track_id: i64,
    data: &TrackPlays,
) -> Result<(), StorageError> {
    sqlx::query(
        "UPDATE tracks SET
             play_count = MAX(COALESCE(play_count, 0), ?2),
             total_play_time_ms = MAX(COALESCE(total_play_time_ms, 0), ?3),
             last_played_at = CASE
                 WHEN ?4 IS NULL THEN last_played_at
                 ELSE MAX(COALESCE(last_played_at, 0), ?4) END
         WHERE id = ?1;",
    )
    .bind(track_id)
    .bind(data.play_count.max(0))
    .bind(data.total_play_time_ms.max(0))
    .bind(data.last_played_at)
    .execute(&mut *conn)
    .await?;
    for event in &data.events {
        give_play_event(conn, track_id, event).await?;
    }
    Ok(())
}

/// Plays copied from the old history are keyed `legacy-<row number>`, which another computer used
/// for another play. Such a key is told apart by the time of the play.
async fn free_play_key(
    conn: &mut SqliteConnection,
    event: &BackupPlayEvent,
) -> Result<String, StorageError> {
    if !event.play_key.starts_with("legacy-") {
        return Ok(event.play_key.clone());
    }
    let started_at: Option<i64> =
        sqlx::query_scalar("SELECT started_at FROM play_events WHERE play_key = ?1;")
            .bind(&event.play_key)
            .fetch_optional(conn)
            .await?;
    Ok(match started_at {
        Some(other) if other != event.started_at => {
            format!("{}-{}", event.play_key, event.started_at)
        }
        _ => event.play_key.clone(),
    })
}

async fn give_play_event(
    conn: &mut SqliteConnection,
    track_id: i64,
    event: &BackupPlayEvent,
) -> Result<(), StorageError> {
    if event.play_key.is_empty() {
        return Ok(());
    }
    let play_key = free_play_key(conn, event).await?;
    sqlx::query(
        "INSERT OR IGNORE INTO play_events (
             play_key, track_id, started_at, ended_at, utc_offset_min, listened_ms,
             track_duration_ms, end_position_ms, end_reason, counted, seek_count, pause_count,
             shuffle, loop_mode, dsp_engine, tempo_ratio, pitch_semitones, eq_enabled,
             stems_active, source_kind, source_id
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                   ?18, ?19, ?20, ?21);",
    )
    .bind(play_key)
    .bind(track_id)
    .bind(event.started_at)
    .bind(event.ended_at)
    .bind(event.utc_offset_min)
    .bind(event.listened_ms.max(0))
    .bind(event.track_duration_ms.max(0))
    .bind(event.end_position_ms)
    .bind(&event.end_reason)
    .bind(event.counted)
    .bind(event.seek_count.max(0))
    .bind(event.pause_count.max(0))
    .bind(event.shuffle)
    .bind(&event.loop_mode)
    .bind(&event.dsp_engine)
    .bind(event.tempo_ratio)
    .bind(event.pitch_semitones)
    .bind(event.eq_enabled)
    .bind(event.stems_active)
    .bind(&event.source_kind)
    .bind(&event.source_id)
    .execute(conn)
    .await?;
    Ok(())
}

impl Database {
    /// How many songs of a restored backup are not in the library yet.
    pub async fn count_pending_restores(&self) -> Result<i64, StorageError> {
        Ok(
            sqlx::query_scalar("SELECT COUNT(DISTINCT identity_json) FROM pending_restores;")
                .fetch_one(&self.pool)
                .await?,
        )
    }

    /// Gives up on the songs that are still waiting.
    pub async fn discard_pending_restores(&self) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM pending_restores;")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Gives songs that a scan has found since what a restored backup holds for them. Returns how
    /// many songs got something.
    pub async fn resolve_pending_restores(&self) -> Result<usize, StorageError> {
        let rows: Vec<(String, String, String)> =
            sqlx::query_as("SELECT part, identity_json, payload_json FROM pending_restores;")
                .fetch_all(&self.pool)
                .await?;
        if rows.is_empty() {
            return Ok(0);
        }
        let mut waiting: Vec<(String, String, TrackPayload)> = Vec::with_capacity(rows.len());
        let mut songs: Vec<(String, BackupTrack)> = Vec::new();
        let mut song_index: BTreeMap<String, usize> = BTreeMap::new();
        for (part, identity, payload) in rows {
            let parsed = serde_json::from_str(&identity)
                .and_then(|track| Ok((track, serde_json::from_str(&payload)?)));
            let (track, payload): (BackupTrack, TrackPayload) = match parsed {
                Ok(parsed) => parsed,
                Err(e) => {
                    warn!("Skipped an unreadable waiting restore: {e}");
                    continue;
                }
            };
            song_index.entry(identity.clone()).or_insert_with(|| {
                songs.push((identity.clone(), track));
                songs.len() - 1
            });
            waiting.push((part, identity, payload));
        }
        let tracks: Vec<BackupTrack> = songs.iter().map(|(_, track)| track.clone()).collect();
        let found = self.match_backup_tracks(&tracks).await?;
        let resolved = found.iter().flatten().count();
        if resolved == 0 {
            return Ok(0);
        }

        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        for (part, identity, payload) in &waiting {
            let Some(track_id) = song_index.get(identity).and_then(|&i| found[i]) else {
                continue;
            };
            // A reset may have dropped the row since it was read.
            let taken =
                sqlx::query("DELETE FROM pending_restores WHERE part = ?1 AND identity_json = ?2;")
                    .bind(part)
                    .bind(identity)
                    .execute(&mut *tx)
                    .await?;
            if taken.rows_affected() > 0 {
                payload.give_to(&mut tx, track_id).await?;
            }
        }
        tx.commit().await?;
        info!("Restored the data of {resolved} songs that were waiting for a scan");
        Ok(resolved)
    }
}
