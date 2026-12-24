//! App configuration, visual themes and DSP presets.

use crate::{Database, DspPresetRecord, StorageError};
use sqlx::Row;
use sqlx::sqlite::SqliteRow;

impl Database {
    /// Stores a DSP preset.
    pub async fn save_dsp_preset(
        &self,
        name: &str,
        engine: &str,
        pitch: f64,
        tempo: f64,
        rate: f64,
    ) -> Result<i64, StorageError> {
        let mut conn = self.pool.acquire().await?;
        Self::save_dsp_preset_conn(&mut conn, name, engine, pitch, tempo, rate).await
    }

    pub(crate) async fn save_dsp_preset_conn(
        conn: &mut sqlx::SqliteConnection,
        name: &str,
        engine: &str,
        pitch: f64,
        tempo: f64,
        rate: f64,
    ) -> Result<i64, StorageError> {
        let rec = sqlx::query(
            r#"
            INSERT INTO dsp_presets (name, engine, pitch_semitones, tempo_ratio, rate_ratio)
            VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(name) DO UPDATE SET
                engine = excluded.engine,
                pitch_semitones = excluded.pitch_semitones,
                tempo_ratio = excluded.tempo_ratio,
                rate_ratio = excluded.rate_ratio
            RETURNING id;
            "#,
        )
        .bind(name)
        .bind(engine)
        .bind(pitch)
        .bind(tempo)
        .bind(rate)
        .fetch_one(conn)
        .await?;

        Ok(rec.get::<i64, _>("id"))
    }

    /// Returns every DSP preset.
    pub async fn list_dsp_presets(&self) -> Result<Vec<DspPresetRecord>, StorageError> {
        let res = sqlx::query_as::<_, DspPresetRecord>("SELECT * FROM dsp_presets ORDER BY name;")
            .fetch_all(&self.pool)
            .await?;

        Ok(res)
    }

    /// Stores or updates a theme in the database.
    pub async fn save_theme(&self, theme: &domain::Theme) -> Result<(), StorageError> {
        let mut conn = self.pool.acquire().await?;
        Self::save_theme_conn(&mut conn, theme).await
    }

    pub(crate) async fn save_theme_conn(
        conn: &mut sqlx::SqliteConnection,
        theme: &domain::Theme,
    ) -> Result<(), StorageError> {
        theme.validate()?;
        let tokens_json = serde_json::to_string(&theme.tokens)?;

        sqlx::query(
            r#"
            INSERT INTO themes (
                id, name, schema_version, tokens_json, background_ref, overlay_opacity, blur_radius, attribution
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                schema_version = excluded.schema_version,
                tokens_json = excluded.tokens_json,
                background_ref = excluded.background_ref,
                overlay_opacity = excluded.overlay_opacity,
                blur_radius = excluded.blur_radius,
                attribution = excluded.attribution;
            "#,
        )
        .bind(&theme.id)
        .bind(&theme.name)
        .bind(theme.schema_version as i64)
        .bind(&tokens_json)
        .bind(&theme.background_ref)
        .bind(theme.overlay_opacity as f64)
        .bind(theme.blur_radius as f64)
        .bind(&theme.attribution)
        .execute(conn)
        .await?;

        Ok(())
    }

    /// Returns a theme by its ID.
    pub async fn get_theme(&self, id: &str) -> Result<Option<domain::Theme>, StorageError> {
        let row = sqlx::query(
            "SELECT id, name, schema_version, tokens_json, background_ref, overlay_opacity, blur_radius, attribution FROM themes WHERE id = ?1 LIMIT 1;"
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?;

        row.as_ref().map(theme_from_row).transpose()
    }

    /// Deletes a theme; the default theme takes over if it was the active one. Returns whether it
    /// existed.
    pub async fn delete_theme(&self, id: &str) -> Result<bool, StorageError> {
        let mut tx = self.pool.begin().await?;
        let deleted = sqlx::query("DELETE FROM themes WHERE id = ?1;")
            .bind(id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        sqlx::query(
            "UPDATE app_settings SET value = ?2 WHERE key = 'active_theme_id' AND value = ?1;",
        )
        .bind(id)
        .bind(domain::DEFAULT_THEME_ID)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(deleted > 0)
    }

    /// Returns every available theme.
    pub async fn list_themes(&self) -> Result<Vec<domain::Theme>, StorageError> {
        let rows = sqlx::query(
            "SELECT id, name, schema_version, tokens_json, background_ref, overlay_opacity, blur_radius, attribution FROM themes ORDER BY id;"
        )
        .fetch_all(&self.pool)
        .await?;

        rows.iter().map(theme_from_row).collect()
    }

    /// Stores an app setting (key-value).
    pub async fn set_app_setting(&self, key: &str, value: &str) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT INTO app_settings (key, value) VALUES (?1, ?2)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value;
            "#,
        )
        .bind(key)
        .bind(value)
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    /// Returns an app setting.
    pub async fn get_app_setting(&self, key: &str) -> Result<Option<String>, StorageError> {
        let row = sqlx::query("SELECT value FROM app_settings WHERE key = ?1 LIMIT 1;")
            .bind(key)
            .fetch_optional(&self.pool)
            .await?;

        Ok(row.map(|r| r.get("value")))
    }

    /// The settings among `keys` that are stored, in one query.
    pub async fn get_app_settings(
        &self,
        keys: &[&str],
    ) -> Result<std::collections::HashMap<String, String>, StorageError> {
        if keys.is_empty() {
            return Ok(std::collections::HashMap::new());
        }
        let mut query = sqlx::QueryBuilder::<sqlx::Sqlite>::new(
            "SELECT key, value FROM app_settings WHERE key IN (",
        );
        let mut list = query.separated(", ");
        for key in keys {
            list.push_bind(*key);
        }
        query.push(")");
        let rows: Vec<(String, String)> = query.build_query_as().fetch_all(&self.pool).await?;
        Ok(rows.into_iter().collect())
    }

    /// Every app setting in one query (e.g. at startup, instead of many reads).
    pub async fn list_app_settings(
        &self,
    ) -> Result<std::collections::HashMap<String, String>, StorageError> {
        let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, value FROM app_settings;")
            .fetch_all(&self.pool)
            .await?;
        Ok(rows.into_iter().collect())
    }
}

fn theme_from_row(row: &SqliteRow) -> Result<domain::Theme, StorageError> {
    Ok(domain::Theme {
        id: row.get("id"),
        name: row.get("name"),
        schema_version: row.get::<i64, _>("schema_version") as u32,
        tokens: serde_json::from_str(row.get("tokens_json"))?,
        background_ref: row.get("background_ref"),
        overlay_opacity: row.get::<f64, _>("overlay_opacity") as f32,
        blur_radius: row.get::<f64, _>("blur_radius") as f32,
        attribution: row.get("attribution"),
    })
}
