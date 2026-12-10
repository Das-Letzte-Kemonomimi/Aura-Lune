//! Saved smart playlists and the tracks their rules pick.

use crate::{Database, StorageError, TrackRecord};
use domain::smart_playlist::{SmartPlaylist, SmartRules, SmartTrack};
use domain::DomainError;
use sqlx::Row;
use tracing::warn;

impl<'a> From<&'a TrackRecord> for SmartTrack<'a> {
    fn from(track: &'a TrackRecord) -> Self {
        Self {
            id: track.id,
            title: &track.title,
            artist: &track.artist,
            genre: track.genre.as_deref(),
            format: &track.format,
            bit_depth: track.bit_depth,
            play_count: track.play_count.unwrap_or(0),
            last_played_at: track.last_played_at,
            rating: track.rating.unwrap_or(0),
            favorite: track.is_favorite.unwrap_or(false),
            bpm: track.bpm,
            key: track.initial_key.as_deref(),
            added_at: track.added_at,
        }
    }
}

impl Database {
    /// Every saved smart playlist, ordered by name. A row whose rules this version cannot read
    /// (written by a newer one) is left out.
    pub async fn list_smart_playlists(&self) -> Result<Vec<SmartPlaylist>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, name, rules_json FROM smart_playlists ORDER BY name COLLATE NOCASE;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                let name: String = row.get("name");
                match serde_json::from_str(row.get("rules_json")) {
                    Ok(rules) => Some(SmartPlaylist {
                        id: row.get("id"),
                        name,
                        rules,
                    }),
                    Err(e) => {
                        warn!("Skipping smart playlist '{name}' with unreadable rules: {e}");
                        None
                    }
                }
            })
            .collect())
    }

    /// Creates a smart playlist (`id` is `None`) or replaces an existing one. Returns its id.
    ///
    /// Fails with a validation error for an empty or taken name, invalid rules or an unknown id.
    pub async fn save_smart_playlist(
        &self,
        id: Option<i64>,
        name: &str,
        rules: &SmartRules,
    ) -> Result<i64, StorageError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(
                DomainError::Validation("A smart playlist needs a name".to_string()).into(),
            );
        }
        rules.validate()?;
        let json = serde_json::to_string(rules)?;
        let query = match id {
            None => sqlx::query_scalar(
                "INSERT INTO smart_playlists (name, rules_json) VALUES (?1, ?2) RETURNING id;",
            )
            .bind(name)
            .bind(json),
            Some(id) => sqlx::query_scalar(
                "UPDATE smart_playlists SET name = ?1, rules_json = ?2, updated_at = strftime('%s', 'now') WHERE id = ?3 RETURNING id;",
            )
            .bind(name)
            .bind(json)
            .bind(id),
        };
        let saved: Option<i64> = query.fetch_optional(&self.pool).await.map_err(|e| {
            if e.as_database_error()
                .is_some_and(|db| db.is_unique_violation())
            {
                StorageError::from(DomainError::Validation(format!(
                    "A smart playlist called '{name}' already exists"
                )))
            } else {
                StorageError::from(e)
            }
        })?;
        saved.ok_or_else(|| {
            DomainError::Validation("This smart playlist no longer exists".to_string()).into()
        })
    }

    /// Deletes a saved smart playlist. The tracks stay in the library.
    pub async fn delete_smart_playlist(&self, id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM smart_playlists WHERE id = ?1;")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// The library tracks the rules pick at `now` (Unix seconds), as ids in playlist order.
    pub async fn smart_playlist_track_ids(
        &self,
        rules: &SmartRules,
        now: i64,
    ) -> Result<Vec<i64>, StorageError> {
        rules.validate()?;
        let records = self.list_tracks().await?;
        let tracks: Vec<SmartTrack<'_>> = records.iter().map(SmartTrack::from).collect();
        Ok(rules.select(&tracks, now))
    }
}
