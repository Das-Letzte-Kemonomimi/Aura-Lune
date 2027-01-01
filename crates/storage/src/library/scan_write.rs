//! Storing the tracks of a scan in batches.

use crate::{Database, ScannedTrack, StorageError};
use std::collections::HashMap;

/// The albums a scan has saved so far, so that a later batch does not save them again.
///
/// Holds only what was committed. Use one per scan: an album may be deleted or renamed after it.
#[derive(Debug, Default)]
pub struct ScanWriteCache {
    albums: HashMap<String, SavedAlbum>,
}

#[derive(Debug, Clone, Copy)]
struct SavedAlbum {
    id: i64,
    has_year: bool,
    has_cover: bool,
    has_mbid: bool,
}

impl SavedAlbum {
    /// Whether the track knows something about its album that no earlier track did.
    fn is_missing_details_of(&self, item: &ScannedTrack) -> bool {
        (item.year.is_some() && !self.has_year)
            || (item.cover_path.is_some() && !self.has_cover)
            || (item.release_mbid.is_some() && !self.has_mbid)
    }
}

fn album_key(item: &ScannedTrack) -> String {
    format!("{}\0{}", item.album_title, item.album_artist)
}

impl Database {
    /// Atomically saves a batch of scanned tracks along with their albums in one transaction.
    ///
    /// Returns the persisted track IDs in slice order.
    pub async fn save_scanned_tracks(
        &self,
        tracks: &[ScannedTrack],
        cache: &mut ScanWriteCache,
    ) -> Result<Vec<i64>, StorageError> {
        if tracks.is_empty() {
            return Ok(Vec::new());
        }
        match self.save_scanned_batch(tracks, cache).await {
            // An edit during the scan can delete an album that has lost its last track.
            Err(StorageError::Sqlx(sqlx::Error::Database(e)))
                if e.is_foreign_key_violation() && !cache.albums.is_empty() =>
            {
                cache.albums.clear();
                self.save_scanned_batch(tracks, cache).await
            }
            result => result,
        }
    }

    async fn save_scanned_batch(
        &self,
        tracks: &[ScannedTrack],
        cache: &mut ScanWriteCache,
    ) -> Result<Vec<i64>, StorageError> {
        let mut tx = self.begin_write().await?;
        let mut saved: HashMap<String, SavedAlbum> = HashMap::new();
        let mut ids = Vec::with_capacity(tracks.len());

        for item in tracks {
            let key = album_key(item);
            let known = saved.get(&key).or_else(|| cache.albums.get(&key)).copied();
            let album_id = match known {
                Some(album) if !album.is_missing_details_of(item) => album.id,
                _ => {
                    let id = Self::upsert_album_conn(
                        &mut tx,
                        &item.album_title,
                        &item.album_artist,
                        item.year,
                        item.cover_path.as_deref(),
                        item.release_mbid.as_deref(),
                    )
                    .await?;
                    let album = SavedAlbum {
                        id,
                        has_year: item.year.is_some() || known.is_some_and(|a| a.has_year),
                        has_cover: item.cover_path.is_some() || known.is_some_and(|a| a.has_cover),
                        has_mbid: item.release_mbid.is_some() || known.is_some_and(|a| a.has_mbid),
                    };
                    saved.insert(key, album);
                    id
                }
            };
            ids.push(Self::upsert_track_conn(&mut tx, &item.record, Some(album_id)).await?);
        }

        tx.commit().await?;
        // A rolled back transaction would leave ids of albums that do not exist.
        cache.albums.extend(saved);
        Ok(ids)
    }
}
