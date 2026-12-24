//! Finds where a spectrum ends. Lossy encoders and resamplers cut the highs off with a steep
//! filter; music on its own fades out slowly.

use domain::audio_report::SpectralCutoff;

/// Width of the bands the spectrum is compared in.
const BAND_HZ: f64 = 100.0;
/// Bands on each side of a possible edge, and the bands between them where the filter falls.
const SIDE_BANDS: usize = 5;
const MIN_BANDS_ABOVE: usize = 2;
const EDGE_BANDS: usize = 3;
/// A smaller drop over the edge is the music's own slope.
const MIN_DROP_DB: f64 = 15.0;
/// Share of the whole fall, down to the median of everything above, that the edge must cover. Sparse
/// music has steep slopes too, but the spectrum keeps falling after them.
const MIN_DROP_SHARE: f64 = 0.5;
/// Quieter bands count as empty; how empty says nothing about the edge.
const EMPTY_DB: f64 = -150.0;

/// The middle level; of an even number, the louder one of the middle two.
fn median(levels: &[f64], scratch: &mut Vec<f64>) -> f64 {
    scratch.clear();
    scratch.extend_from_slice(levels);
    *scratch
        .select_nth_unstable_by(levels.len() / 2, f64::total_cmp)
        .1
}

/// `average` is the power of every FFT bin over the track. `None` when it is silent.
pub(super) fn find_cutoff(average: &[f64], hz_per_bin: f64) -> Option<SpectralCutoff> {
    if average.iter().skip(1).all(|&power| power <= 0.0) {
        return None;
    }
    let bands = band_levels(average, hz_per_bin);
    let edges = SIDE_BANDS + EDGE_BANDS..=bands.len().saturating_sub(MIN_BANDS_ABOVE);
    let mut scratch = Vec::with_capacity(bands.len());
    let mut median = |levels: &[f64]| median(levels, &mut scratch);
    for edge in edges.rev() {
        let start = edge - EDGE_BANDS - SIDE_BANDS;
        // Medians, so that a single tone (a 15.7 kHz TV whine) does not look like an edge.
        let below = median(&bands[start..edge - EDGE_BANDS]);
        let above = median(&bands[edge..bands.len().min(edge + SIDE_BANDS)]);
        let rest = median(&bands[edge..]);
        let drop = below - above.max(rest);
        if drop < MIN_DROP_DB || drop < (below - rest) * MIN_DROP_SHARE {
            continue;
        }
        let halfway = (below + above) / 2.0;
        let last = (start..edge).rev().find(|&band| bands[band] >= halfway)?;
        return Some(SpectralCutoff::At {
            hz: (last + 1) as f64 * BAND_HZ,
        });
    }
    Some(SpectralCutoff::FullBand)
}

fn band_levels(average: &[f64], hz_per_bin: f64) -> Vec<f64> {
    let nyquist = (average.len() - 1) as f64 * hz_per_bin;
    (0..(nyquist / BAND_HZ) as usize)
        .map(|band| {
            let from = (band as f64 * BAND_HZ / hz_per_bin).ceil() as usize;
            let to = ((band + 1) as f64 * BAND_HZ / hz_per_bin).ceil() as usize;
            let bins = &average[from.min(average.len())..to.min(average.len())];
            let mean = bins.iter().sum::<f64>() / bins.len().max(1) as f64;
            (10.0 * mean.log10()).max(EMPTY_DB)
        })
        .collect()
}
