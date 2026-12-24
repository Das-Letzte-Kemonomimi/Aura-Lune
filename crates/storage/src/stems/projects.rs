//! Stem projects.

use super::*;

impl Database {
    /// Creates a new stem project and returns its ID.
    pub async fn create_stem_project(
        &self,
        project: &domain::StemProject,
    ) -> Result<i64, StorageError> {
        let status_str = match project.status {
            domain::StemProjectStatus::Queued => "queued",
            domain::StemProjectStatus::Separating => "separating",
            domain::StemProjectStatus::Ready => "ready",
            domain::StemProjectStatus::Failed => "failed",
        };

        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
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
        .bind(status_str)
        .bind(project.progress as f64)
        .bind(&project.model_name)
        .bind(project.disk_size_bytes as i64)
        .bind(&project.active_mix_name)
        .bind(&project.created_at)
        .bind(&project.updated_at)
        .fetch_one(&mut *tx)
        .await?;

        let project_id: i64 = row.get(0);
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
        let row_opt = sqlx::query(
            r#"
            SELECT id, track_id, track_hash, title, artist, album, cover_uri,
                   status, progress, model_name, disk_size_bytes, active_mix_name,
                   created_at, updated_at
            FROM stem_projects
            WHERE id = ?1;
            "#,
        )
        .bind(project_id)
        .fetch_optional(&self.pool)
        .await?;

        let row = match row_opt {
            Some(r) => r,
            None => return Ok(None),
        };

        let channels = self.get_stem_project_channels(project_id).await?;
        Ok(Some(stem_project_from_row(&row, channels)))
    }

    /// Returns every stem project, newest first.
    pub async fn list_stem_projects(&self) -> Result<Vec<domain::StemProject>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT id, track_id, track_hash, title, artist, album, cover_uri,
                   status, progress, model_name, disk_size_bytes, active_mix_name,
                   created_at, updated_at
            FROM stem_projects
            ORDER BY updated_at DESC, id DESC;
            "#,
        )
        .fetch_all(&self.pool)
        .await?;

        let mut channels_by_project = self.all_stem_project_channels().await?;
        let mut projects = Vec::new();
        for row in rows {
            let pid: i64 = row.get("id");
            let channels = channels_by_project.remove(&pid).unwrap_or_default();
            projects.push(stem_project_from_row(&row, channels));
        }

        Ok(projects)
    }

    /// Returns the stem projects of one track, newest first.
    pub async fn list_stem_projects_for_track(
        &self,
        track_id: i64,
    ) -> Result<Vec<domain::StemProject>, StorageError> {
        let rows = sqlx::query(
            r#"
            SELECT id, track_id, track_hash, title, artist, album, cover_uri,
                   status, progress, model_name, disk_size_bytes, active_mix_name,
                   created_at, updated_at
            FROM stem_projects
            WHERE track_id = ?1
            ORDER BY updated_at DESC, id DESC;
            "#,
        )
        .bind(track_id)
        .fetch_all(&self.pool)
        .await?;

        let mut projects = Vec::with_capacity(rows.len());
        for row in rows {
            let channels = self.get_stem_project_channels(row.get("id")).await?;
            projects.push(stem_project_from_row(&row, channels));
        }
        Ok(projects)
    }

    /// Updates a stem project's status, progress and size on disk.
    pub async fn update_stem_project_status(
        &self,
        project_id: i64,
        status: domain::StemProjectStatus,
        progress: f32,
        disk_size_bytes: u64,
    ) -> Result<(), StorageError> {
        let status_str = match status {
            domain::StemProjectStatus::Queued => "queued",
            domain::StemProjectStatus::Separating => "separating",
            domain::StemProjectStatus::Ready => "ready",
            domain::StemProjectStatus::Failed => "failed",
        };

        sqlx::query(
            r#"
            UPDATE stem_projects
            SET status = ?1, progress = ?2, disk_size_bytes = ?3, updated_at = datetime('now')
            WHERE id = ?4;
            "#,
        )
        .bind(status_str)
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
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM stem_project_channels WHERE project_id = ?1;")
            .bind(project_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM stem_project_mixes WHERE project_id = ?1;")
            .bind(project_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM stem_projects WHERE id = ?1;")
            .bind(project_id)
            .execute(&mut *tx)
            .await?;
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
    let status = match row.get::<&str, _>("status") {
        "separating" => domain::StemProjectStatus::Separating,
        "ready" => domain::StemProjectStatus::Ready,
        "failed" => domain::StemProjectStatus::Failed,
        _ => domain::StemProjectStatus::Queued,
    };
    domain::StemProject {
        id: row.get("id"),
        track_id: row.get("track_id"),
        track_hash: row.get("track_hash"),
        title: row.get("title"),
        artist: row.get("artist"),
        album: row.get("album"),
        cover_uri: row.get("cover_uri"),
        status,
        progress: row.get::<f64, _>("progress") as f32,
        model_name: row.get("model_name"),
        disk_size_bytes: row.get::<i64, _>("disk_size_bytes") as u64,
        channels,
        active_mix_name: row.get("active_mix_name"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    }
}
