//! Per-output-device sound profiles.

use crate::{Database, StorageError};
use domain::SoundProfile;
use sqlx::Row;

/// The saved sound of one output device.
#[derive(Debug, Clone, PartialEq)]
pub struct DeviceSoundProfile {
    /// The sound server's stable device name.
    pub device: String,
    /// The human name the device had when it was saved, so it can be listed while unplugged.
    pub label: String,
    pub profile: SoundProfile,
}

impl Database {
    /// Saves a device's sound, replacing what it had.
    pub async fn save_device_sound_profile(
        &self,
        entry: &DeviceSoundProfile,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO device_sound_profiles (device, label, profile_json) VALUES (?1, ?2, ?3)
            ON CONFLICT(device) DO UPDATE SET
                label = excluded.label,
                profile_json = excluded.profile_json,
                updated_at = strftime('%s', 'now');
            "#,
        )
        .bind(&entry.device)
        .bind(&entry.label)
        .bind(serde_json::to_string(&entry.profile)?)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The saved sound of a device; `None` when it has none.
    pub async fn get_device_sound_profile(
        &self,
        device: &str,
    ) -> Result<Option<DeviceSoundProfile>, StorageError> {
        let row = sqlx::query(
            "SELECT device, label, profile_json FROM device_sound_profiles WHERE device = ?1;",
        )
        .bind(device)
        .fetch_optional(&self.pool)
        .await?;
        row.map(|r| {
            Ok(DeviceSoundProfile {
                device: r.get("device"),
                label: r.get("label"),
                profile: serde_json::from_str(r.get("profile_json"))?,
            })
        })
        .transpose()
    }

    /// Every device with a saved sound, as `(device, label)`, ordered by label.
    pub async fn list_device_sound_profiles(&self) -> Result<Vec<(String, String)>, StorageError> {
        let rows = sqlx::query(
            "SELECT device, label FROM device_sound_profiles ORDER BY label COLLATE NOCASE, device;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .iter()
            .map(|r| (r.get("device"), r.get("label")))
            .collect())
    }

    /// Forgets a device's sound. Returns whether there was one.
    pub async fn delete_device_sound_profile(&self, device: &str) -> Result<bool, StorageError> {
        let done = sqlx::query("DELETE FROM device_sound_profiles WHERE device = ?1;")
            .bind(device)
            .execute(&self.pool)
            .await?;
        Ok(done.rows_affected() > 0)
    }
}
