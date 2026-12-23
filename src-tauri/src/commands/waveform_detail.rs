//! The full-resolution waveform behind `get_track_waveform_detail`: its byte layout and the
//! in-memory cache. It is never written to disk: a 4-minute track takes about 41 KB, so a whole
//! library would add hundreds of MB to the database.

use audio_engine::WaveformDetail;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Most frame data [`WaveformDetailCache`] holds, about 400 tracks of 4 minutes.
const MAX_CACHE_BYTES: usize = 16 * 1024 * 1024;

/// Encodes `detail` for the frontend. Little-endian, without padding:
///
/// | Offset | Type | Content |
/// |---|---|---|
/// | 0 | `f32` | Frames per second (43.06640625) |
/// | 4 | `u32` | Frame count `n` |
/// | 8 + 4 `i` | 4 × `u8` | Level, low, mid and high of frame `i`, `0..=255` each |
///
/// The buffer is `8 + 4 * n` bytes long, and the centre of frame `i` lies `(i + 1) / frame rate`
/// seconds into the track.
pub(crate) fn encode_detail(detail: &WaveformDetail) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(8 + frame_bytes(detail));
    bytes.extend(detail.frame_rate.to_le_bytes());
    bytes.extend((detail.frames.len() as u32).to_le_bytes());
    bytes.extend_from_slice(detail.frames.as_flattened());
    bytes
}

fn frame_bytes(detail: &WaveformDetail) -> usize {
    detail.frames.as_flattened().len()
}

struct Entry {
    path: PathBuf,
    mtime: i64,
    detail: Arc<WaveformDetail>,
}

/// The most recently used details, one per file, up to a total size.
pub(crate) struct WaveformDetailCache {
    /// Least recently used first.
    entries: VecDeque<Entry>,
    max_bytes: usize,
}

impl Default for WaveformDetailCache {
    fn default() -> Self {
        Self::with_max_bytes(MAX_CACHE_BYTES)
    }
}

impl WaveformDetailCache {
    fn with_max_bytes(max_bytes: usize) -> Self {
        Self {
            entries: VecDeque::new(),
            max_bytes,
        }
    }

    /// The detail of this version of the file, which becomes the most recently used one.
    pub(crate) fn get(&mut self, path: &Path, mtime: i64) -> Option<Arc<WaveformDetail>> {
        let index = self
            .entries
            .iter()
            .position(|entry| entry.path == path && entry.mtime == mtime)?;
        let entry = self.entries.remove(index)?;
        let detail = Arc::clone(&entry.detail);
        self.entries.push_back(entry);
        Some(detail)
    }

    /// Replaces what is stored for the file and drops the least recently used details over the limit.
    pub(crate) fn insert(&mut self, path: PathBuf, mtime: i64, detail: Arc<WaveformDetail>) {
        self.entries.retain(|entry| entry.path != path);
        // One detail over the limit on its own would push out all the others and then itself.
        if frame_bytes(&detail) > self.max_bytes {
            return;
        }
        self.entries.push_back(Entry {
            path,
            mtime,
            detail,
        });
        let mut total = self.total_bytes();
        while total > self.max_bytes
            && let Some(oldest) = self.entries.pop_front()
        {
            total -= frame_bytes(&oldest.detail);
        }
    }

    fn total_bytes(&self) -> usize {
        self.entries
            .iter()
            .map(|entry| frame_bytes(&entry.detail))
            .sum()
    }
}

#[cfg(test)]
#[path = "waveform_detail_test.rs"]
mod tests;
