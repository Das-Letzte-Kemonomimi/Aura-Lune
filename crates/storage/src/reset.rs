//! Emptying one part of the listener's data. The songs in the library stay.

use crate::backup::BackupPart;
use crate::{Database, StorageError};
use sqlx::SqliteConnection;

/// Removes everything a part holds, also what still waits for a scan.
pub(crate) async fn reset_part_conn(
    conn: &mut SqliteConnection,
    part: BackupPart,
) -> Result<(), StorageError> {
    let statements: &[&'static str] = match part {
        BackupPart::Settings => &[],
        BackupPart::Sound => &[
            "DELETE FROM dsp_presets;",
            "DELETE FROM device_sound_profiles;",
            "DELETE FROM app_settings WHERE key = 'sound_profile_device';",
        ],
        BackupPart::Themes => &["DELETE FROM themes;"],
        BackupPart::Playlists => &["DELETE FROM playlists;", "DELETE FROM smart_playlists;"],
        BackupPart::Favourites => &[
            "UPDATE tracks SET is_favorite = 0, rating = 0 WHERE is_favorite = 1 OR rating > 0;",
            "DELETE FROM playback_bookmarks;",
            "DELETE FROM track_bookmarks;",
            "DELETE FROM artist_aliases;",
        ],
        BackupPart::Plays => &[
            "DELETE FROM play_events;",
            "UPDATE tracks SET play_count = 0, total_play_time_ms = 0, last_played_at = NULL
             WHERE play_count > 0 OR total_play_time_ms > 0 OR last_played_at IS NOT NULL;",
        ],
    };
    for statement in statements {
        sqlx::query(*statement).execute(&mut *conn).await?;
    }
    sqlx::query("DELETE FROM app_settings WHERE key IN (SELECT value FROM json_each(?1));")
        .bind(serde_json::to_string(crate::backup::settings_of_part(
            part,
        ))?)
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM pending_restores WHERE part = ?1;")
        .bind(part.as_str())
        .execute(&mut *conn)
        .await?;
    if part == BackupPart::Themes {
        for theme in domain::default_themes() {
            Database::save_theme_conn(conn, &theme).await?;
        }
        sqlx::query(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('active_theme_id', ?1);",
        )
        .bind(domain::DEFAULT_THEME_ID)
        .execute(conn)
        .await?;
    }
    Ok(())
}
