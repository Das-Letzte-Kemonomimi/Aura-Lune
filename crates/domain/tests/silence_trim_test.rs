use domain::silence::{
    LEADING_PREROLL_MS, Overlap, SilenceBounds, SilenceScanner, TrimAction, trim_action,
};

fn find_silence_bounds(samples: &[f32], rate: u32, threshold_db: f64) -> Option<SilenceBounds> {
    let mut scanner = SilenceScanner::new(rate, threshold_db);
    scanner.push(samples);
    scanner.finish()
}

const SR: u32 = 8_000;

/// `lead_ms` of silence, `tone_ms` of a sine with amplitude 0.5, `tail_ms` of silence.
fn signal(lead_ms: u64, tone_ms: u64, tail_ms: u64) -> Vec<f32> {
    let n = |ms: u64| (ms * SR as u64 / 1000) as usize;
    let mut s = vec![0.0f32; n(lead_ms)];
    s.extend(
        (0..n(tone_ms)).map(|i| 0.5 * (i as f32 * 440.0 * std::f32::consts::TAU / SR as f32).sin()),
    );
    s.extend(vec![0.0f32; n(tail_ms)]);
    s
}

#[test]
fn test_detects_leading_and_trailing_silence() {
    let b = find_silence_bounds(&signal(2_000, 3_000, 2_000), SR, -50.0).unwrap();
    assert!((1_950..=2_000).contains(&b.start_ms), "{b:?}");
    let end = b.end_ms.unwrap();
    assert!((5_000..=5_050).contains(&end), "{b:?}");
}

#[test]
fn test_quiet_noise_below_threshold_counts_as_silence() {
    let mut s = signal(0, 1_000, 0);
    s.splice(0..0, vec![0.001f32; 8_000]); // -60 dBFS for 1 s
    let b = find_silence_bounds(&s, SR, -50.0).unwrap();
    assert!(b.start_ms >= 950, "{b:?}");
}

#[test]
fn test_all_silence_and_empty_input_return_none() {
    assert_eq!(find_silence_bounds(&vec![0.0; 16_000], SR, -50.0), None);
    assert_eq!(find_silence_bounds(&[], SR, -50.0), None);
}

#[test]
fn test_trim_action_skips_leading_silence_once_at_start() {
    let b = SilenceBounds {
        start_ms: 2_000,
        end_ms: Some(5_000),
    };
    assert_eq!(
        trim_action(0, 7_000, &b, false, Overlap::None),
        Some(TrimAction::SeekTo(2_000 - LEADING_PREROLL_MS))
    );
    assert_eq!(
        trim_action(0, 7_000, &b, true, Overlap::None),
        None,
        "only once per track"
    );
    assert_eq!(
        trim_action(1_500, 7_000, &b, false, Overlap::None),
        None,
        "a manual seek into silence is not corrected"
    );
}

#[test]
fn test_trim_action_waits_for_a_crossfade_before_skipping_leading_silence() {
    let b = SilenceBounds {
        start_ms: 4_000,
        end_ms: None,
    };
    // Seeking now would cut off the track that is still fading out.
    assert_eq!(trim_action(0, 9_000, &b, false, Overlap::Active), None);
    // Once it is gone, what is left of the silence is skipped, however late that is.
    assert_eq!(
        trim_action(1_800, 9_000, &b, false, Overlap::Over),
        Some(TrimAction::SeekTo(4_000 - LEADING_PREROLL_MS))
    );
    // The crossfade covered all of it.
    assert_eq!(trim_action(4_200, 9_000, &b, false, Overlap::Over), None);
}

#[test]
fn test_trim_action_ignores_short_leading_silence() {
    let b = SilenceBounds {
        start_ms: 300,
        end_ms: None,
    };
    assert_eq!(trim_action(0, 7_000, &b, false, Overlap::None), None);
}

#[test]
fn test_trim_action_finishes_track_at_trailing_silence() {
    let b = SilenceBounds {
        start_ms: 0,
        end_ms: Some(5_000),
    };
    assert_eq!(trim_action(4_900, 7_000, &b, true, Overlap::None), None);
    assert_eq!(
        trim_action(5_000, 7_000, &b, true, Overlap::None),
        Some(TrimAction::FinishTrack)
    );
}

#[test]
fn test_trim_action_keeps_short_or_unknown_trailing_silence() {
    let short = SilenceBounds {
        start_ms: 0,
        end_ms: Some(6_500),
    };
    assert_eq!(trim_action(6_600, 7_000, &short, true, Overlap::None), None);
    let unknown = SilenceBounds {
        start_ms: 0,
        end_ms: None,
    };
    assert_eq!(
        trim_action(6_900, 7_000, &unknown, true, Overlap::None),
        None
    );
}

#[test]
fn streaming_scanner_matches_whole_buffer_analysis_for_any_chunking() {
    let rate = 22_050;
    let mut samples = vec![0.0f32; rate as usize]; // 1 s of silence
    samples.extend((0..rate as usize * 2).map(|i| (i as f32 * 0.05).sin() * 0.5)); // 2 s tonu
    samples.extend(vec![0.0f32; rate as usize / 2 + 123]); // silence with an incomplete window
    let expected = find_silence_bounds(&samples, rate, -50.0);
    assert!(expected.is_some());

    for chunk in [1usize, 7, 441, 4096, samples.len()] {
        let mut scanner = SilenceScanner::new(rate, -50.0);
        for part in samples.chunks(chunk) {
            scanner.push(part);
        }
        assert_eq!(scanner.finish(), expected, "chunks of {chunk} samples");
    }
}
