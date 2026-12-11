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

/// Cosine similarity, from -1 to 1. 0 for vectors of different sizes or without a direction.
pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() {
        return 0.0;
    }
    let lengths = (dot(a, a) * dot(b, b)).sqrt();
    if !lengths.is_finite() || lengths == 0.0 {
        return 0.0;
    }
    (dot(a, b) / lengths) as f32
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

/// Every item with its similarity to `target`, most similar first.
pub fn rank_by_similarity<'a>(
    target: &[f32],
    items: impl IntoIterator<Item = (i64, &'a [f32])>,
) -> Vec<(i64, f32)> {
    let mut ranked: Vec<(i64, f32)> = items
        .into_iter()
        .filter(|(_, embedding)| embedding.len() == target.len())
        .map(|(id, embedding)| (id, cosine(target, embedding)))
        .collect();
    ranked.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    ranked
}
