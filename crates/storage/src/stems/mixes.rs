//! The channels of a stem project and its saved mixes.

use super::*;

impl Database {
    /// Stores the channel list of a stem project (replacing the existing one).
    pub async fn save_stem_project_channels(
        &self,
        project_id: i64,
        channels: &[domain::StemChannel],
    ) -> Result<(), StorageError> {
        // One transaction: a failure halfway does not leave the project without channels.
        let mut tx = self.begin_write().await?;
        write_channels(&mut tx, project_id, channels).await?;
        tx.commit().await?;
        Ok(())
    }

    /// The channels of these projects, by project.
    pub(super) async fn stem_channels_of(
        &self,
        project_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<domain::StemChannel>>, StorageError> {
        let rows = sqlx::query(
            "SELECT * FROM stem_project_channels
             WHERE project_id IN (SELECT value FROM json_each(?1)) ORDER BY id;",
        )
        .bind(serde_json::to_string(project_ids)?)
        .fetch_all(&self.pool)
        .await?;
        let mut by_project: HashMap<i64, Vec<domain::StemChannel>> = HashMap::new();
        for row in &rows {
            let channels = by_project.entry(row.get("project_id")).or_default();
            channels.push(channel_from_row(row));
        }
        Ok(by_project)
    }

    /// Stores a parameter mix for a stem project, in place of the one of the same name: the mixes
    /// are picked by name.
    pub async fn save_stem_project_mix(
        &self,
        mix: &domain::StemProjectMix,
    ) -> Result<i64, StorageError> {
        let mut tx = self.begin_write().await?;
        sqlx::query("DELETE FROM stem_project_mixes WHERE project_id = ?1 AND name = ?2;")
            .bind(mix.project_id)
            .bind(&mix.name)
            .execute(&mut *tx)
            .await?;
        let id = sqlx::query_scalar(
            r#"
            INSERT INTO stem_project_mixes (
                project_id, name, is_default, channels_json, master_volume, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            RETURNING id;
            "#,
        )
        .bind(mix.project_id)
        .bind(&mix.name)
        .bind(mix.is_default)
        .bind(serde_json::to_string(&mix.channels)?)
        .bind(mix.master_volume as f64)
        .bind(&mix.updated_at)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(id)
    }

    /// Returns the saved mixes of a stem project.
    pub async fn get_stem_project_mixes(
        &self,
        project_id: i64,
    ) -> Result<Vec<domain::StemProjectMix>, StorageError> {
        let rows = sqlx::query(
            "SELECT * FROM stem_project_mixes
             WHERE project_id = ?1 ORDER BY is_default DESC, updated_at DESC;",
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows
            .iter()
            .map(|r| domain::StemProjectMix {
                id: Some(r.get("id")),
                project_id: r.get("project_id"),
                name: r.get("name"),
                is_default: r.get("is_default"),
                channels: serde_json::from_str(r.get("channels_json")).unwrap_or_default(),
                master_volume: r.get::<f64, _>("master_volume") as f32,
                updated_at: r.get("updated_at"),
            })
            .collect())
    }
}

/// Replaces a project's channels inside the given transaction.
pub(super) async fn write_channels(
    conn: &mut SqliteConnection,
    project_id: i64,
    channels: &[domain::StemChannel],
) -> Result<(), StorageError> {
    sqlx::query("DELETE FROM stem_project_channels WHERE project_id = ?1;")
        .bind(project_id)
        .execute(&mut *conn)
        .await?;

    for ch in channels {
        sqlx::query(
            r#"
            INSERT INTO stem_project_channels (
                project_id, stem_id, name, parent_stem, file_path,
                color_hex, quality_tier, volume, pan, mute, solo
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11);
            "#,
        )
        .bind(project_id)
        .bind(&ch.id)
        .bind(&ch.name)
        .bind(&ch.parent_stem)
        .bind(&ch.file_path)
        .bind(&ch.color_hex)
        .bind(enum_text(ch.quality_tier)?)
        .bind(ch.volume as f64)
        .bind(ch.pan as f64)
        .bind(ch.mute)
        .bind(ch.solo)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Maps a `stem_project_channels` row to a domain channel.
fn channel_from_row(r: &SqliteRow) -> domain::StemChannel {
    domain::StemChannel {
        id: r.get("stem_id"),
        name: r.get("name"),
        parent_stem: r.get("parent_stem"),
        file_path: r.get("file_path"),
        color_hex: r.get("color_hex"),
        quality_tier: enum_from_text(r.get("quality_tier"))
            .unwrap_or(domain::StemQualityTier::DspFallback),
        volume: r.get::<f64, _>("volume") as f32,
        pan: r.get::<f64, _>("pan") as f32,
        mute: r.get("mute"),
        solo: r.get("solo"),
    }
}
