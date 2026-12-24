//! Sound embeddings of library tracks: what still needs analysing, and the stored vectors.

use crate::{Database, StorageError};
use domain::sound_matrix::SoundMatrix;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, PoisonError, RwLock, Weak};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

/// How long the embeddings stay in memory after their last use (about 100 MB for 50,000 tracks).
const KEEP_LOADED: Duration = Duration::from_secs(5 * 60);
/// Embeddings read from the database at a time.
const LOAD_BATCH: i64 = 1000;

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

/// The embeddings of one model, in memory while they are in use.
#[derive(Default)]
pub(crate) struct SoundCache {
    loaded: Mutex<Option<LoadedSounds>>,
    /// Whether [`Self::clear_when_idle`] is waiting. Changes only while `loaded` is locked.
    is_watched: AtomicBool,
}

struct LoadedSounds {
    model: String,
    matrix: Arc<RwLock<SoundMatrix>>,
    /// How many embeddings the database should hold. A different count means that tracks were
    /// deleted meanwhile.
    stored: i64,
    last_used: Instant,
}

impl SoundCache {
    pub(crate) async fn clear(&self) {
        *self.loaded.lock().await = None;
    }

    /// Frees the embeddings once nothing has used them for [`KEEP_LOADED`].
    async fn clear_when_idle(cache: Weak<Self>) {
        let mut wait = KEEP_LOADED;
        loop {
            tokio::time::sleep(wait).await;
            let Some(cache) = cache.upgrade() else {
                return;
            };
            let mut loaded = cache.loaded.lock().await;
            wait = loaded.as_ref().map_or(Duration::ZERO, |sounds| {
                KEEP_LOADED.saturating_sub(sounds.last_used.elapsed())
            });
            if wait.is_zero() {
                *loaded = None;
                cache.is_watched.store(false, Ordering::Relaxed);
                return;
            }
        }
    }

    /// Takes over a new result, if the embeddings are in memory.
    async fn update(&self, model: &str, track_id: i64, embedding: Option<&[f32]>) {
        let mut loaded = self.loaded.lock().await;
        let Some(sounds) = loaded.as_mut().filter(|sounds| sounds.model == model) else {
            return;
        };
        let mut matrix = sounds
            .matrix
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        let before = matrix.len() as i64;
        match embedding {
            Some(embedding) => matrix.set(track_id, embedding),
            None => matrix.remove(track_id),
        }
        sounds.stored += matrix.len() as i64 - before;
    }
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
        let saved = sqlx::query(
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
        if saved.rows_affected() > 0 {
            self.sounds.update(model, track.id, embedding).await;
        }
        Ok(())
    }

    /// Every embedding made by `model`, ready to compare. Kept in memory for a while and updated
    /// by [`Self::save_embedding`], so only the first use reads them all.
    pub async fn sound_matrix(
        &self,
        model: &str,
    ) -> Result<Arc<RwLock<SoundMatrix>>, StorageError> {
        let mut loaded = self.sounds.loaded.lock().await;
        let stored: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM track_embeddings WHERE model = ?1 AND embedding IS NOT NULL;",
        )
        .bind(model)
        .fetch_one(&self.pool)
        .await?;
        let matrix = match loaded.as_ref() {
            Some(sounds) if sounds.model == model && sounds.stored == stored => {
                sounds.matrix.clone()
            }
            _ => {
                *loaded = None;
                Arc::new(RwLock::new(self.load_sound_matrix(model).await?))
            }
        };
        *loaded = Some(LoadedSounds {
            model: model.to_string(),
            matrix: matrix.clone(),
            stored,
            last_used: Instant::now(),
        });
        if !self.sounds.is_watched.swap(true, Ordering::Relaxed) {
            tokio::spawn(SoundCache::clear_when_idle(Arc::downgrade(&self.sounds)));
        }
        Ok(matrix)
    }

    async fn load_sound_matrix(&self, model: &str) -> Result<SoundMatrix, StorageError> {
        let mut matrix = SoundMatrix::default();
        let mut after_id = 0;
        loop {
            let rows: Vec<(i64, Vec<u8>)> = sqlx::query_as(
                "SELECT track_id, embedding FROM track_embeddings
                 WHERE model = ?1 AND embedding IS NOT NULL AND track_id > ?2
                 ORDER BY track_id LIMIT ?3;",
            )
            .bind(model)
            .bind(after_id)
            .bind(LOAD_BATCH)
            .fetch_all(&self.pool)
            .await?;
            let Some((last_id, _)) = rows.last() else {
                return Ok(matrix);
            };
            after_id = *last_id;
            for (track_id, blob) in &rows {
                matrix.set(*track_id, &from_blob(blob));
            }
        }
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
