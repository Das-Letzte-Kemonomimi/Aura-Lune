//! Comparing songs by sound. An embedding is a vector from the sound model: the closer two
//! vectors point, the more alike two songs (or a song and a description) are.

/// Length of one clip the sound model listens to.
pub const SOUND_CLIP_MS: u64 = 10_000;
/// Songs at least this long are heard in two places.
const TWO_CLIPS_FROM_MS: u64 = 3 * SOUND_CLIP_MS;

/// Where to take clips from a song of this length: the middle of a short one, otherwise
/// around one third and two thirds, which skips intros and fade-outs.
pub fn sound_clip_starts_ms(duration_ms: u64) -> Vec<u64> {
    if duration_ms < TWO_CLIPS_FROM_MS {
        return vec![duration_ms.saturating_sub(SOUND_CLIP_MS) / 2];
    }
    [duration_ms / 3, duration_ms / 3 * 2]
        .map(|centre| centre - SOUND_CLIP_MS / 2)
        .to_vec()
}

fn dot(a: &[f32], b: &[f32]) -> f64 {
    a.iter()
        .zip(b)
        .map(|(x, y)| f64::from(*x) * f64::from(*y))
        .sum()
}

/// The unit-length mean of several embeddings of one size. `None` when there are none or they
/// cancel out.
pub fn average<'a>(embeddings: impl IntoIterator<Item = &'a [f32]>) -> Option<Vec<f32>> {
    let mut embeddings = embeddings.into_iter();
    let mut sum = embeddings.next()?.to_vec();
    let size = sum.len();
    for embedding in embeddings.filter(|e| e.len() == size) {
        for (total, value) in sum.iter_mut().zip(embedding) {
            *total += value;
        }
    }
    let length = dot(&sum, &sum).sqrt();
    if !length.is_finite() || length == 0.0 {
        return None;
    }
    for value in &mut sum {
        *value = (f64::from(*value) / length) as f32;
    }
    Some(sum)
}
