use super::*;

/// The old two-pass helpers (allocate per stage, scale with a separate `map`), kept as the
/// reference for the in-place filter chain.
fn reference_biquad(samples: &[f32], (b0, b1, b2, a1, a2): filters::Coeffs) -> Vec<f32> {
    let mut out = Vec::with_capacity(samples.len());
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for &s in samples {
        let x0 = s as f64;
        let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        out.push(y0.clamp(-1.0, 1.0) as f32);
        x2 = x1;
        x1 = x0;
        y2 = y1;
        y1 = y0;
    }
    out
}

fn test_signal(n: usize) -> Vec<f32> {
    let mut seed = 0x9e37_79b9u32;
    (0..n)
        .map(|i| {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let noise = (seed as f32 / u32::MAX as f32) * 2.0 - 1.0;
            let t = i as f32 / 44_100.0;
            // Loud enough to hit the [-1, 1] clamp now and then.
            (2.0 * std::f32::consts::PI * 180.0 * t).sin() * 0.9 + noise * 0.3
        })
        .collect()
}

#[test]
fn filter_chain_matches_separate_passes_and_scaling_bit_for_bit() {
    let filters = Filters {
        sample_rate: 44_100.0,
    };
    let input = test_signal(20_000);
    for (stages, gain) in [
        (vec![Lpf(110.0)], 1.0f32),
        (vec![Hpf(2500.0)], 0.4),
        (vec![Hpf(700.0), Lpf(2500.0)], 0.5),
        (vec![Hpf(1800.0), Lpf(4000.0)], 0.25),
    ] {
        let mut expected = input.clone();
        for stage in &stages {
            expected = reference_biquad(&expected, filters.coeffs(*stage));
        }
        let expected: Vec<f32> = expected.iter().map(|&s| s * gain).collect();
        assert_eq!(filters.chain(&input, &stages, gain), expected);
    }
}

#[test]
fn signals_are_combined_sample_by_sample_in_each_channel() {
    let mut target = (vec![1.0f32, 2.0], vec![3.0, 4.0]);
    combine(&mut target, &(vec![0.5, 0.25], vec![-1.0, 1.0]), |t, o| {
        t - o
    });
    assert_eq!(target, (vec![0.5, 1.75], vec![4.0, 3.0]));
}

#[test]
fn only_a_track_clearly_longer_than_the_limit_is_reported_as_cut() {
    let limit = STEM_LIMIT_MS as i64;
    assert_eq!(stem_limit_ms(limit - 1, None), None);
    assert_eq!(stem_limit_ms(limit + 200, None), None);
    assert_eq!(stem_limit_ms(limit + 5_000, None), Some(STEM_LIMIT_MS));
}

#[test]
fn a_track_of_unknown_length_is_judged_by_its_finished_stem() {
    let dir = std::env::temp_dir().join(format!("auralune-stem-limit-{}", std::process::id()));
    let write = |name: &str, seconds: u64| {
        let path = dir.join(name);
        let samples = vec![0.0; seconds as usize * 100];
        write_wav_file_stereo(&path, &samples, &samples, 100).unwrap();
        path
    };
    let full = write("full.wav", STEM_LIMIT_MS / 1000);
    let short = write("short.wav", STEM_LIMIT_MS / 1000 - 1);

    assert_eq!(stem_limit_ms(0, None), None);
    assert_eq!(stem_limit_ms(0, Some(&short)), None);
    assert_eq!(stem_limit_ms(0, Some(&full)), Some(STEM_LIMIT_MS));
    assert_eq!(stem_limit_ms(0, Some(&dir.join("missing.wav"))), None);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn stems_start_from_the_beginning_when_the_track_is_past_their_end() {
    let limit = Duration::from_millis(STEM_LIMIT_MS);
    let inside = limit - Duration::from_millis(1);
    assert_eq!(stem_start_position(inside), inside);
    assert_eq!(stem_start_position(limit), Duration::ZERO);
    assert_eq!(stem_start_position(limit * 2), Duration::ZERO);
}
