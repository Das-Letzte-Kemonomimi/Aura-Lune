//! Stem projects.

use super::*;

impl Database {
    /// Creates a new stem project and returns its ID.
    pub async fn create_stem_project(
        &self,
        project: &domain::StemProject,
    ) -> Result<i64, StorageError> {
        let mut tx = self.begin_write().await?;
        let project_id: i64 = sqlx::query_scalar(
            r#"
            INSERT INTO stem_projects (
                track_id, track_hash, title, artist, album, cover_uri,
                status, progress, model_name, disk_size_bytes, active_mix_name,
                created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            RETURNING id;
            "#,
        )
        .bind(project.track_id)
        .bind(&project.track_hash)
        .bind(&project.title)
        .bind(&project.artist)
        .bind(&project.album)
        .bind(&project.cover_uri)
        .bind(enum_text(project.status)?)
        .bind(project.progress as f64)
        .bind(&project.model_name)
        .bind(project.disk_size_bytes as i64)
        .bind(&project.active_mix_name)
        .bind(&project.created_at)
        .bind(&project.updated_at)
        .fetch_one(&mut *tx)
        .await?;

        // The project and its channels in one transaction: never a project without channels.
        write_channels(&mut tx, project_id, &project.channels).await?;
        tx.commit().await?;

        Ok(project_id)
    }

    /// Returns a stem project with its channels.
    pub async fn get_stem_project(
        &self,
        project_id: i64,
    ) -> Result<Option<domain::StemProject>, StorageError> {
        Ok(self.stem_projects("id = ?1", Some(project_id)).await?.pop())
    }

    /// Returns every stem project, newest first.
    pub async fn list_stem_projects(&self) -> Result<Vec<domain::StemProject>, StorageError> {
        self.stem_projects("?1 IS NULL", None).await
    }

    /// Returns the stem projects of one track, newest first.
    pub async fn list_stem_projects_for_track(
        &self,
        track_id: i64,
    ) -> Result<Vec<domain::StemProject>, StorageError> {
        self.stem_projects("track_id = ?1", Some(track_id)).await
    }

    /// The projects for which the SQL `condition` on `id` (`?1`) holds, newest first.
    async fn stem_projects(
        &self,
        condition: &'static str,
        id: Option<i64>,
    ) -> Result<Vec<domain::StemProject>, StorageError> {
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            "SELECT * FROM stem_projects WHERE {condition} ORDER BY updated_at DESC, id DESC;"
        )))
        .bind(id)
        .fetch_all(&self.pool)
        .await?;
        let ids: Vec<i64> = rows.iter().map(|row| row.get("id")).collect();
        let mut channels = self.stem_channels_of(&ids).await?;
        Ok(rows
            .iter()
            .zip(ids)
            .map(|(row, id)| stem_project_from_row(row, channels.remove(&id).unwrap_or_default()))
            .collect())
    }

    /// Updates a stem project's status, progress and size on disk.
    pub async fn update_stem_project_status(
        &self,
        project_id: i64,
        status: domain::StemProjectStatus,
        progress: f32,
        disk_size_bytes: u64,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            UPDATE stem_projects
            SET status = ?1, progress = ?2, disk_size_bytes = ?3, updated_at = datetime('now')
            WHERE id = ?4;
            "#,
        )
        .bind(enum_text(status)?)
        .bind(progress as f64)
        .bind(disk_size_bytes as i64)
        .bind(project_id)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Renames a stem project.
    pub async fn rename_stem_project(
        &self,
        project_id: i64,
        title: &str,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            UPDATE stem_projects
            SET title = ?1, updated_at = datetime('now')
            WHERE id = ?2;
            "#,
        )
        .bind(title)
        .bind(project_id)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Deletes a stem project (cascading to its channels and mixes).
    pub async fn delete_stem_project(&self, project_id: i64) -> Result<(), StorageError> {
        // An explicit DELETE (not only CASCADE) in one transaction also works on older
        // databases where the foreign key may have been created without the cascade.
        let mut tx = self.begin_write().await?;
        for statement in [
            "DELETE FROM stem_project_channels WHERE project_id = ?1;",
            "DELETE FROM stem_project_mixes WHERE project_id = ?1;",
            "DELETE FROM stem_projects WHERE id = ?1;",
        ] {
            sqlx::query(statement)
                .bind(project_id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;

        Ok(())
    }

    /// Marks projects whose separation was interrupted (e.g. by closing the app) as failed;
    /// otherwise they would stay "separating" forever. Returns the number of projects.
    pub async fn fail_interrupted_stem_projects(&self) -> Result<u64, StorageError> {
        let res =
            sqlx::query("UPDATE stem_projects SET status = 'failed' WHERE status = 'separating';")
                .execute(&self.pool)
                .await?;
        Ok(res.rows_affected())
    }
}

fn stem_project_from_row(
    row: &SqliteRow,
    channels: Vec<domain::StemChannel>,
) -> domain::StemProject {
    domain::StemProject {
        id: row.get("id"),
        track_id: row.get("track_id"),
        track_hash: row.get("track_hash"),
        title: row.get("title"),
        artist: row.get("artist"),
        album: row.get("album"),
        cover_uri: row.get("cover_uri"),
        status: enum_from_text(row.get("status")).unwrap_or_default(),
        progress: row.get::<f64, _>("progress") as f32,
        model_name: row.get("model_name"),
        disk_size_bytes: row.get::<i64, _>("disk_size_bytes") as u64,
        channels,
        active_mix_name: row.get("active_mix_name"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}
