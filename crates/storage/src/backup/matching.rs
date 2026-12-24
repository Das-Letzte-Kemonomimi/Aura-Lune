//! Finding the songs of a backup in this library.

use super::BackupTrack;
use crate::library_merge::song_facts;
use crate::{Database, StorageError};
use domain::library_dedupe::{DedupeFacts, pick_same_song};
use std::collections::HashMap;

impl BackupTrack {
    fn facts(&self) -> DedupeFacts {
        DedupeFacts {
            audio_md5: self.audio_md5.clone(),
            ..song_facts(
                &self.path,
                &self.title,
                &self.artist,
                self.album.as_deref(),
                (self.disc_no, self.track_no),
                self.duration_ms,
            )
        }
    }
}

impl Database {
    /// The library track that is each of `tracks`: the one at the same path, else the one with the
    /// same audio or the same tags. `None` when there is none or it is not certain.
    pub async fn match_backup_tracks(
        &self,
        tracks: &[BackupTrack],
    ) -> Result<Vec<Option<i64>>, StorageError> {
        let paths: Vec<String> = tracks.iter().map(|t| t.path.clone()).collect();
        let by_path = self.find_track_ids_by_paths_or_uris(&paths).await?;
        let mut found: Vec<Option<i64>> = tracks
            .iter()
            .map(|t| by_path.get(&t.path).copied())
            .collect();
        if found.iter().all(Option::is_some) {
            return Ok(found);
        }

        let rows = self.list_refresh_rows().await?;
        let wanted: Vec<(usize, BackupTrack)> = tracks
            .iter()
            .enumerate()
            .filter(|(i, _)| found[*i].is_none())
            .map(|(i, track)| (i, track.clone()))
            .collect();
        let matched = tokio::task::spawn_blocking(move || {
            let library: Vec<(i64, DedupeFacts)> = rows
                .iter()
                .map(|row| (row.id, row.dedupe_facts()))
                .collect();
            let mut by_audio: HashMap<String, Vec<usize>> = HashMap::new();
            let mut by_tags: HashMap<(&str, &str), Vec<usize>> = HashMap::new();
            for (i, (_, facts)) in library.iter().enumerate() {
                if let Some(md5) = &facts.audio_md5 {
                    by_audio
                        .entry(md5.to_ascii_lowercase())
                        .or_default()
                        .push(i);
                }
                by_tags
                    .entry((&facts.title_key, &facts.primary_artist_key))
                    .or_default()
                    .push(i);
            }
            wanted
                .iter()
                .filter_map(|(index, track)| {
                    let facts = track.facts();
                    let same_audio = facts
                        .audio_md5
                        .as_ref()
                        .and_then(|md5| by_audio.get(&md5.to_ascii_lowercase()));
                    let same_tags =
                        by_tags.get(&(facts.title_key.as_str(), facts.primary_artist_key.as_str()));
                    let candidates: Vec<(i64, &DedupeFacts)> = same_audio
                        .into_iter()
                        .chain(same_tags)
                        .flatten()
                        .map(|&i| (library[i].0, &library[i].1))
                        .collect();
                    pick_same_song(&facts, &candidates).map(|id| (*index, id))
                })
                .collect::<Vec<_>>()
        })
        .await
        .map_err(|e| StorageError::Task(e.to_string()))?;
        for (index, id) in matched {
            found[index] = Some(id);
        }
        Ok(found)
    }
}
