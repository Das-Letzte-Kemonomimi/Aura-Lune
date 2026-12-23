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
        let mut tx = self.pool.begin().await?;
        write_channels(&mut tx, project_id, channels).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Returns the channels of a stem project.
    pub async fn get_stem_project_channels(
        &self,
        project_id: i64,
    ) -> Result<Vec<domain::StemChannel>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT stem_id, name, parent_stem, file_path, color_hex,
                   quality_tier, volume, pan, mute, solo
            FROM stem_project_channels
            WHERE project_id = ?1
            ORDER BY id ASC;
            "#,
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;

        Ok(rows.iter().map(channel_from_row).collect())
    }

    /// The channels of every project in one query (instead of one query per project).
    pub(super) async fn all_stem_project_channels(
        &self,
    ) -> Result<HashMap<i64, Vec<domain::StemChannel>>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT project_id, stem_id, name, parent_stem, file_path, color_hex,
                   quality_tier, volume, pan, mute, solo
            FROM stem_project_channels
            ORDER BY project_id ASC, id ASC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        let mut by_project: HashMap<i64, Vec<domain::StemChannel>> = HashMap::new();
        for r in &rows {
            by_project
                .entry(r.get("project_id"))
                .or_default()
                .push(channel_from_row(r));
        }
        Ok(by_project)
    }

    /// Stores a parameter mix for a stem project.
    pub async fn save_stem_project_mix(
        &self,
        mix: &domain::StemProjectMix,
    ) -> Result<i64, StorageError> {
        let channels_json =
            serde_json::to_string(&mix.channels).unwrap_or_else(|_| "{}".to_string());

        let row = sqlx::query(
            r#"
            INSERT INTO stem_project_mixes (
                project_id, name, is_default, channels_json, master_volume, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            RETURNING id;
            "#,
        )
        .bind(mix.project_id)
        .bind(&mix.name)
        .bind(mix.is_default as i32)
        .bind(&channels_json)
        .bind(mix.master_volume as f64)
        .bind(&mix.updated_at)
        .fetch_one(&self.pool)
        .await?;

        let mix_id: i64 = row.get(0);
        Ok(mix_id)
    }

    /// Returns the saved mixes of a stem project.
    pub async fn get_stem_project_mixes(
        &self,
        project_id: i64,
    ) -> Result<Vec<domain::StemProjectMix>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT id, project_id, name, is_default, channels_json, master_volume, updated_at
            FROM stem_project_mixes
            WHERE project_id = ?1
            ORDER BY is_default DESC, updated_at DESC;
            "#,
        )
        .bind(project_id)
        .fetch_all(&self.pool)
        .await?;

        let mut mixes = Vec::new();
        for r in rows {
            let ch_json: String = r.get("channels_json");
            let channels = serde_json::from_str(&ch_json).unwrap_or_default();

            mixes.push(domain::StemProjectMix {
                id: Some(r.get("id")),
                project_id: r.get("project_id"),
                name: r.get("name"),
                is_default: r.get::<i32, _>("is_default") != 0,
                channels,
                master_volume: r.get::<f64, _>("master_volume") as f32,
                updated_at: r.get("updated_at"),
            });
        }

        Ok(mixes)
    }

    /// Removes a saved mix.
    pub async fn delete_stem_project_mix(&self, mix_id: i64) -> Result<(), StorageError> {
        sqlx::query("DELETE FROM stem_project_mixes WHERE id = ?1;")
            .bind(mix_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Sets the name of a stem project's active mix.
    pub async fn set_active_stem_project_mix(
        &self,
        project_id: i64,
        mix_name: &str,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            UPDATE stem_projects
            SET active_mix_name = ?1, updated_at = datetime('now')
            WHERE id = ?2;
            "#,
        )
        .bind(mix_name)
        .bind(project_id)
        .execute(&self.pool)
        .await?;
        Ok(())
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
        let quality_str = match ch.quality_tier {
            domain::StemQualityTier::HighQuality => "high_quality",
            domain::StemQualityTier::Experimental => "experimental",
            domain::StemQualityTier::DspFallback => "dsp_fallback",
            domain::StemQualityTier::Unavailable => "unavailable",
        };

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
        .bind(quality_str)
        .bind(ch.volume as f64)
        .bind(ch.pan as f64)
        .bind(ch.mute as i32)
        .bind(ch.solo as i32)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// Maps a `stem_project_channels` row to a domain channel.
fn channel_from_row(r: &SqliteRow) -> domain::StemChannel {
    let q_str: String = r.get("quality_tier");
    let quality_tier = match q_str.as_str() {
        "high_quality" => domain::StemQualityTier::HighQuality,
        "experimental" => domain::StemQualityTier::Experimental,
        "unavailable" => domain::StemQualityTier::Unavailable,
        _ => domain::StemQualityTier::DspFallback,
    };
    domain::StemChannel {
        id: r.get("stem_id"),
        name: r.get("name"),
        parent_stem: r.get("parent_stem"),
        file_path: r.get("file_path"),
        color_hex: r.get("color_hex"),
        quality_tier,
        volume: r.get::<f64, _>("volume") as f32,
        pan: r.get::<f64, _>("pan") as f32,
        mute: r.get::<i32, _>("mute") != 0,
        solo: r.get::<i32, _>("solo") != 0,
    }
}
