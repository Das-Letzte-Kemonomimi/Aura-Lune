//! Sound embeddings of library tracks: what still needs analysing, and the stored vectors.

use crate::{Database, StorageError};

/// A track whose sound has not been analysed, or has changed since.
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct PendingEmbedding {
    pub id: i64,
    pub path: String,
    pub duration_ms: i64,
    pub file_size: i64,
    pub modified_time: i64,
}

/// How far sound analysis has got.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, sqlx::FromRow)]
pub struct EmbeddingCounts {
    pub analysed: i64,
    /// Files that could not be decoded.
    pub failed: i64,
    /// Tracks in the library.
    pub total: i64,
}

fn to_blob(embedding: &[f32]) -> Vec<u8> {
    embedding.iter().flat_map(|v| v.to_le_bytes()).collect()
}

fn from_blob(blob: &[u8]) -> Vec<f32> {
    blob.as_chunks::<4>()
        .0
        .iter()
        .map(|bytes| f32::from_le_bytes(*bytes))
        .collect()
}

impl Database {
    /// Tracks with an id above `after_id` that `model` has not analysed in their current
    /// form, in id order.
    pub async fn pending_embeddings(
        &self,
        model: &str,
        after_id: i64,
        limit: i64,
    ) -> Result<Vec<PendingEmbedding>, StorageError> {
        let rows = sqlx::query_as::<_, PendingEmbedding>(
            r#"
            SELECT t.id, t.path, t.duration_ms, t.file_size, t.modified_time FROM tracks t
            WHERE t.id > ?2 AND NOT EXISTS (
                SELECT 1 FROM track_embeddings e
                WHERE e.track_id = t.id AND e.model = ?1
                  AND e.file_size = t.file_size AND e.modified_time = t.modified_time
            )
            ORDER BY t.id
            LIMIT ?3;
            "#,
        )
        .bind(model)
        .bind(after_id)
        .bind(limit)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows)
    }

    /// Stores the result of analysing `track`; `None` records that its file cannot be
    /// decoded. Does nothing if the track has left the library meanwhile.
    pub async fn save_embedding(
        &self,
        track: &PendingEmbedding,
        model: &str,
        embedding: Option<&[f32]>,
    ) -> Result<(), StorageError> {
        sqlx::query(
            r#"
            INSERT OR REPLACE INTO track_embeddings
                (track_id, model, file_size, modified_time, embedding)
            SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM tracks WHERE id = ?1);
            "#,
        )
        .bind(track.id)
        .bind(model)
        .bind(track.file_size)
        .bind(track.modified_time)
        .bind(embedding.map(to_blob))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Every embedding made by `model`, by track id.
    pub async fn list_embeddings(&self, model: &str) -> Result<Vec<(i64, Vec<f32>)>, StorageError> {
        let rows: Vec<(i64, Vec<u8>)> = sqlx::query_as(
            "SELECT track_id, embedding FROM track_embeddings
             WHERE model = ?1 AND embedding IS NOT NULL;",
        )
        .bind(model)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(id, blob)| (id, from_blob(&blob)))
            .collect())
    }

    /// The embeddings `model` made of the given tracks; tracks without one are left out.
    pub async fn embeddings_of(
        &self,
        model: &str,
        track_ids: &[i64],
    ) -> Result<Vec<(i64, Vec<f32>)>, StorageError> {
        let rows: Vec<(i64, Vec<u8>)> = sqlx::query_as(
            "SELECT track_id, embedding FROM track_embeddings
             WHERE model = ?1 AND embedding IS NOT NULL
               AND track_id IN (SELECT value FROM json_each(?2));",
        )
        .bind(model)
        .bind(serde_json::to_string(track_ids)?)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|(id, blob)| (id, from_blob(&blob)))
            .collect())
    }

    /// Counts tracks analysed and failed in their current form, and all tracks.
    pub async fn embedding_counts(&self, model: &str) -> Result<EmbeddingCounts, StorageError> {
        let counts = sqlx::query_as::<_, EmbeddingCounts>(
            r#"
            SELECT
                COUNT(e.embedding) AS analysed,
                COUNT(e.track_id) - COUNT(e.embedding) AS failed,
                COUNT(*) AS total
            FROM tracks t
            LEFT JOIN track_embeddings e
                ON e.track_id = t.id AND e.model = ?1
               AND e.file_size = t.file_size AND e.modified_time = t.modified_time;
            "#,
        )
        .bind(model)
        .fetch_one(&self.pool)
        .await?;
        Ok(counts)
    }
}
