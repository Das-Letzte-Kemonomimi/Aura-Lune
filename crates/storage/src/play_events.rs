//! Play-event persistence: idempotent upserts of the snapshots produced by the listening tracker.

use crate::{Database, PlayEventOutcome, PlayEventUpsert, StorageError};
use sqlx::Row;

impl Database {
    /// Writes one play-event snapshot, keyed by `play_key`.
    ///
    /// Safe to repeat and to reorder: the listened time only grows, the end fields are filled in
    /// once, and the track counters change by the *difference* from what is already stored. The
    /// event, `tracks.total_play_time_ms` and (on the single 0 → 1 transition of `counted`)
    /// `play_count` move together in one transaction.
    pub async fn upsert_play_event(
        &self,
        event: &PlayEventUpsert,
    ) -> Result<PlayEventOutcome, StorageError> {
        // The snapshots are written from concurrent background tasks and this transaction reads
        // before it writes. A deferred transaction that has to upgrade to a write after another
        // connection committed fails at once with SQLITE_BUSY_SNAPSHOT (the busy timeout does not
        // apply), which would drop the snapshot. Taking the write lock up front waits instead.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;

        let before: Option<(i64, bool)> =
            sqlx::query_as("SELECT listened_ms, counted FROM play_events WHERE play_key = ?1;")
                .bind(&event.play_key)
                .fetch_optional(&mut *tx)
                .await?;
        let (old_listened, old_counted) = before.unwrap_or((0, false));

        let row = sqlx::query(
            r#"
            INSERT INTO play_events (
                play_key, track_id, started_at, ended_at, utc_offset_min, listened_ms,
                track_duration_ms, end_position_ms, end_reason, counted, seek_count, pause_count,
                shuffle, loop_mode, dsp_engine, tempo_ratio, pitch_semitones, eq_enabled,
                stems_active
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
            ON CONFLICT(play_key) DO UPDATE SET
                ended_at = COALESCE(play_events.ended_at, excluded.ended_at),
                end_position_ms = COALESCE(play_events.end_position_ms, excluded.end_position_ms),
                end_reason = COALESCE(play_events.end_reason, excluded.end_reason),
                track_duration_ms = MAX(play_events.track_duration_ms, excluded.track_duration_ms),
                counted = MAX(play_events.counted, excluded.counted),
                seek_count = MAX(play_events.seek_count, excluded.seek_count),
                pause_count = MAX(play_events.pause_count, excluded.pause_count),
                shuffle = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.shuffle ELSE play_events.shuffle END,
                loop_mode = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.loop_mode ELSE play_events.loop_mode END,
                dsp_engine = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.dsp_engine ELSE play_events.dsp_engine END,
                tempo_ratio = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.tempo_ratio ELSE play_events.tempo_ratio END,
                pitch_semitones = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.pitch_semitones ELSE play_events.pitch_semitones END,
                eq_enabled = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.eq_enabled ELSE play_events.eq_enabled END,
                stems_active = CASE WHEN excluded.listened_ms >= play_events.listened_ms THEN excluded.stems_active ELSE play_events.stems_active END,
                listened_ms = MAX(play_events.listened_ms, excluded.listened_ms)
            RETURNING listened_ms, counted;
            "#,
        )
        .bind(&event.play_key)
        .bind(event.track_id)
        .bind(event.started_at)
        .bind(event.ended_at)
        .bind(event.utc_offset_min)
        .bind(event.listened_ms)
        .bind(event.track_duration_ms)
        .bind(event.end_position_ms)
        .bind(&event.end_reason)
        .bind(event.counted)
        .bind(event.seek_count)
        .bind(event.pause_count)
        .bind(event.shuffle)
        .bind(&event.loop_mode)
        .bind(&event.dsp_engine)
        .bind(event.tempo_ratio)
        .bind(event.pitch_semitones)
        .bind(event.eq_enabled)
        .bind(event.stems_active)
        .fetch_one(&mut *tx)
        .await?;
        let new_listened: i64 = row.get("listened_ms");
        let new_counted: bool = row.get("counted");

        let delta = new_listened - old_listened;
        let newly_counted = new_counted && !old_counted;
        if delta > 0 || newly_counted {
            sqlx::query(
                r#"
                UPDATE tracks SET
                    total_play_time_ms = COALESCE(total_play_time_ms, 0) + ?1,
                    play_count = COALESCE(play_count, 0) + ?2,
                    last_played_at = CAST(strftime('%s', 'now') AS INTEGER)
                WHERE id = ?3;
                "#,
            )
            .bind(delta.max(0))
            .bind(i64::from(newly_counted))
            .bind(event.track_id)
            .execute(&mut *tx)
            .await?;
        }

        let track: Option<(Option<i64>, Option<i64>)> =
            sqlx::query_as("SELECT play_count, last_played_at FROM tracks WHERE id = ?1;")
                .bind(event.track_id)
                .fetch_optional(&mut *tx)
                .await?;
        tx.commit().await?;

        let (play_count, last_played_at) = track.unwrap_or((None, None));
        Ok(PlayEventOutcome {
            track_id: event.track_id,
            newly_counted,
            play_count: play_count.unwrap_or(0),
            last_played_at,
        })
    }

    /// Deletes every recorded play (`play_events` and the legacy `listening_history`).
    ///
    /// The per-track lifetime counters (`play_count`, `total_play_time_ms`) are left alone: they
    /// belong to the library, not to the history.
    pub async fn clear_listening_history(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM play_events;")
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM listening_history;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
