//! Migration v13: per-output-device sound profiles (`device_sound_profiles`).

use crate::{Database, StorageError};

impl Database {
    /// Migration v13: one remembered sound (equalizers, crossfeed, ReplayGain) per output device,
    /// keyed by the sound server's device name.
    pub(crate) async fn migrate_v13(&self) -> Result<(), StorageError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS device_sound_profiles (
                device TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                profile_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
            );
            "#,
        )
        .execute(&mut *tx)
        .await?;
        sqlx::query("PRAGMA user_version = 13;")
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
