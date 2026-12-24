use super::*;

fn signal(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| ((i as f32) * 0.37).sin() * 0.6 + ((i * i % 97) as f32 / 97.0 - 0.5) * 0.3)
        .collect()
}

/// One bin straight from the definition of the transform.
fn dft(samples: &[f64], k: usize) -> Complex<f64> {
    let n = samples.len() as f64;
    samples
        .iter()
        .enumerate()
        .map(|(i, &s)| Complex::from_polar(s, -TAU * (k * i) as f64 / n))
        .sum()
}

#[test]
fn transforms_match_the_definition_in_both_precisions() {
    let samples = signal(256);
    let window: Vec<f32> = (0..200).map(|i| i as f32 / 200.0).collect();
    let mut expected_input = vec![0.0f64; 256];
    for (i, w) in window.iter().enumerate() {
        expected_input[i] = f64::from(samples[i] * w);
    }
    let mut single = forward_f32(256);
    let mut double = forward_f64(256);
    // The second run must not depend on what the first one left in the buffer.
    for _ in 0..2 {
        single.load_windowed(&samples, &window);
        single.run();
        double.load_windowed(&samples, &window);
        double.run();
    }
    for k in 0..256 {
        let expected = dft(&expected_input, k);
        assert!((double.buffer[k] - expected).norm() < 1e-9, "f64 bin {k}");
        let value = single.buffer[k];
        let value = Complex::new(f64::from(value.re), f64::from(value.im));
        assert!((value - expected).norm() < 1e-4, "f32 bin {k}");
    }
}

#[test]
fn two_signals_in_one_transform_keep_their_own_powers() {
    let (left, right) = (signal(256), signal(300)[44..].to_vec());
    let powers = |samples: &[f32]| {
        let mut alone = forward_f32(256);
        alone.load_windowed(samples, &[1.0; 256]);
        alone.run();
        alone
            .buffer
            .iter()
            .map(|bin| bin.norm_sqr())
            .collect::<Vec<_>>()
    };
    let expected = [powers(&left), powers(&right)];
    let mut shared = forward_f32(256);
    for ((slot, &l), &r) in shared.buffer.iter_mut().zip(&left).zip(&right) {
        *slot = Complex::new(l, r);
    }
    shared.run();
    for bin in 0..=128 {
        for (power, expected) in shared.pair_powers(bin).iter().zip(&expected) {
            assert!((power - expected[bin]).abs() < 1e-3, "bin {bin}");
        }
    }
}

#[test]
fn the_inverse_undoes_the_forward_transform_up_to_the_length() {
    let samples = signal(512);
    let mut forward = forward_f32(512);
    let mut inverse = inverse_f32(512);
    forward.load_windowed(&samples, &[1.0; 512]);
    forward.run();
    inverse.buffer.copy_from_slice(&forward.buffer);
    inverse.run();
    for (value, sample) in inverse.buffer.iter().zip(&samples) {
        assert!((value.re / 512.0 - sample).abs() < 1e-5);
    }
}

/// The recurrence that note transcription used before, one run per bin.
fn goertzel_power(samples: &[f32], k: usize) -> f64 {
    let coeff = 2.0 * (TAU * k as f64 / samples.len() as f64).cos();
    let (mut s1, mut s2) = (0.0f64, 0.0f64);
    for &sample in samples {
        (s1, s2) = (f64::from(sample) + coeff * s1 - s2, s1);
    }
    s1 * s1 + s2 * s2 - s1 * s2 * coeff
}

#[test]
fn one_transform_gives_the_same_bin_powers_as_a_goertzel_filter_per_bin() {
    let samples = signal(2048);
    let mut fft = forward_f64(2048);
    fft.load_windowed(&samples, &[1.0; 2048]);
    fft.run();
    for (k, bin) in fft.buffer.iter().enumerate().take(1024).skip(1) {
        let expected = goertzel_power(&samples, k);
        let power = bin.norm_sqr();
        assert!(
            (power - expected).abs() <= 1e-6 * expected.max(1.0),
            "bin {k}: {power} instead of {expected}"
        );
    }
}
