//! All sound embeddings of a library in one block of memory, for fast comparison.

use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap};

/// Additions done side by side, so the compiler can use vector instructions.
const LANES: usize = 8;

fn dot(a: &[f32], b: &[f32]) -> f32 {
    let (a_blocks, a_rest) = a.as_chunks::<LANES>();
    let (b_blocks, b_rest) = b.as_chunks::<LANES>();
    let mut sums = [0.0f32; LANES];
    for (a, b) in a_blocks.iter().zip(b_blocks) {
        for lane in 0..LANES {
            sums[lane] += a[lane] * b[lane];
        }
    }
    let rest: f32 = a_rest.iter().zip(b_rest).map(|(a, b)| a * b).sum();
    sums.iter().sum::<f32>() + rest
}

/// `vector` scaled to length 1. `None` when it has no direction.
fn unit(vector: &[f32]) -> Option<impl Iterator<Item = f32> + '_> {
    let length = vector
        .iter()
        .map(|v| f64::from(*v).powi(2))
        .sum::<f64>()
        .sqrt();
    (length.is_finite() && length > 0.0)
        .then(|| vector.iter().map(move |v| (f64::from(*v) / length) as f32))
}

/// Track ids with their embeddings, each of length 1, so that comparing two is one dot product.
#[derive(Debug, Clone, Default)]
pub struct SoundMatrix {
    /// Numbers per embedding, set by the first one.
    width: usize,
    ids: Vec<i64>,
    /// One row of `width` numbers per id.
    values: Vec<f32>,
    row_of: HashMap<i64, usize>,
}

impl SoundMatrix {
    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    /// Adds or replaces the embedding of a track. One of another size or without a direction
    /// cannot be compared, so the track is left out.
    pub fn set(&mut self, id: i64, embedding: &[f32]) {
        self.remove(id);
        if self.ids.is_empty() {
            self.width = embedding.len();
        }
        if embedding.len() != self.width {
            return;
        }
        let Some(values) = unit(embedding) else {
            return;
        };
        self.values.extend(values);
        self.row_of.insert(id, self.ids.len());
        self.ids.push(id);
    }

    pub fn remove(&mut self, id: i64) {
        let Some(row) = self.row_of.remove(&id) else {
            return;
        };
        // The last row fills the gap.
        let last = self.ids.len() - 1;
        self.ids.swap_remove(row);
        self.values
            .copy_within(last * self.width..(last + 1) * self.width, row * self.width);
        self.values.truncate(last * self.width);
        if let Some(moved) = self.ids.get(row) {
            self.row_of.insert(*moved, row);
        }
    }

    /// How alike `target` and every track for which `wanted` holds are, from -1 to 1, in no order.
    pub fn similarities<'a, F>(
        &'a self,
        target: &[f32],
        wanted: F,
    ) -> impl Iterator<Item = (i64, f32)> + use<'a, F>
    where
        F: Fn(i64) -> bool + 'a,
    {
        let target: Vec<f32> = if target.len() == self.width {
            unit(target).map(Iterator::collect).unwrap_or_default()
        } else {
            Vec::new()
        };
        let rows = if target.is_empty() { 0 } else { self.ids.len() };
        self.ids[..rows]
            .iter()
            .zip(self.values.chunks_exact(self.width.max(1)))
            .filter(move |(id, _)| wanted(**id))
            .map(move |(id, row)| (*id, dot(&target, row)))
    }
}

/// A candidate ordered so that the worst one is the greatest.
struct Worst((i64, f32));

impl PartialEq for Worst {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}
impl Eq for Worst {}
impl PartialOrd for Worst {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Worst {
    fn cmp(&self, other: &Self) -> Ordering {
        by_likeness(&self.0, &other.0)
    }
}

fn by_likeness(a: &(i64, f32), b: &(i64, f32)) -> Ordering {
    b.1.total_cmp(&a.1).then(a.0.cmp(&b.0))
}

/// The `count` most similar items, most similar first, without sorting the others.
pub fn most_similar(items: impl IntoIterator<Item = (i64, f32)>, count: usize) -> Vec<(i64, f32)> {
    let mut best: BinaryHeap<Worst> = BinaryHeap::new();
    for item in items {
        if best.len() < count {
            best.push(Worst(item));
        } else if let Some(mut worst) = best.peek_mut()
            && by_likeness(&item, &worst.0) == Ordering::Less
        {
            *worst = Worst(item);
        }
    }
    best.into_sorted_vec()
        .into_iter()
        .map(|Worst(item)| item)
        .collect()
}
