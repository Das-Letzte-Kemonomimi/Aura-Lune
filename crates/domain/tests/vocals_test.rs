use domain::vocals::{VocalScanner, VocalStretch};

const RATE: u32 = 8_000;

/// Tones of the given level (linear) and length (ms), one after another.
fn scan(parts: &[(f32, u64)]) -> Vec<VocalStretch> {
    let mut scanner = VocalScanner::new(RATE);
    for &(level, ms) in parts {
        let samples: Vec<f32> = (0..ms * u64::from(RATE) / 1000)
            .map(|i| level * (i as f32 * 0.7).sin())
            .collect();
        // Uneven chunks, as from a decoder.
        for chunk in samples.chunks(333) {
            scanner.push(chunk);
        }
    }
    scanner.finish()
}

fn stretch(start_ms: u64, end_ms: u64) -> VocalStretch {
    VocalStretch { start_ms, end_ms }
}

#[test]
fn stretches_are_split_at_pauses_but_not_at_consonants() {
    let found = scan(&[
        (0.0, 5_000),
        (0.5, 2_000),
        (0.0, 150),
        (0.3, 1_000),
        (0.0, 8_000),
        (0.5, 3_000),
        (0.0, 2_000),
    ]);
    assert_eq!(found, [stretch(5_000, 8_150), stretch(16_150, 19_150)]);
}

#[test]
fn leaked_instruments_are_not_singing() {
    let found = scan(&[(0.04, 6_000), (0.5, 4_000), (0.04, 6_000)]);
    assert_eq!(found, [stretch(6_000, 10_000)]);
}

#[test]
fn a_drum_hit_is_not_singing() {
    let found = scan(&[
        (0.0, 2_000),
        (0.5, 100),
        (0.0, 3_000),
        (0.5, 4_000),
        (0.0, 1_000),
    ]);
    assert_eq!(found, [stretch(5_100, 9_100)]);
}

#[test]
fn a_track_that_says_nothing_about_the_singing_gives_nothing() {
    assert_eq!(scan(&[]), []);
    assert_eq!(scan(&[(0.0, 10_000)]), []);
    assert_eq!(scan(&[(0.001, 10_000)]), []);
    // Equally loud all the way through.
    assert_eq!(scan(&[(0.4, 10_000)]), []);
}
