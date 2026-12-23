//! Decoding for analysis (`DecodeSession`) and the streaming waveform.

use audio_engine::{
    SpectralWaveformAccumulator, WAVEFORM_ANALYZER_VERSION, WaveformAccumulator,
    decode_snippet_for_analysis, decode_stereo_for_stems, extract_track_waveform_spectrum,
    write_wav_file,
};
use std::time::{Duration, Instant};

fn temp_path(name: &str, ext: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("auralune_{}_{}.{}", name, std::process::id(), ext))
}

/// 1 s of silence, then 1 s of a 440 Hz tone (44.1 kHz stereo). With `inverted_right` the right channel has
/// inverted phase (checks channel separation; in a mono mix such a signal cancels out).
fn tone_wav(name: &str, inverted_right: bool) -> std::path::PathBuf {
    let sr = 44_100u32;
    let mut interleaved = vec![0.0f32; sr as usize * 2];
    for i in 0..sr as usize {
        let s = 0.8 * (i as f32 * 440.0 * std::f32::consts::TAU / sr as f32).sin();
        interleaved.extend([s, if inverted_right { -s } else { s }]);
    }
    let path = temp_path(name, "wav");
    write_wav_file(&path, &interleaved, sr, 2).expect("writing the WAV");
    path
}

#[test]
fn test_corrupt_file_fails_fast_instead_of_hanging() {
    let path = temp_path("corrupt", "flac");
    std::fs::write(&path, b"this is not an audio file, just text").unwrap();
    let start = Instant::now();
    let result = decode_snippet_for_analysis(path.to_str().unwrap(), 10.0);
    assert!(result.is_err(), "a corrupt file must return an error");
    assert!(
        start.elapsed() < Duration::from_secs(5),
        "decoding must not hang: {:?}",
        start.elapsed()
    );
    assert!(extract_track_waveform_spectrum(path.to_str().unwrap(), 32, None).is_err());
    let _ = std::fs::remove_file(path);
}

#[test]
fn test_missing_file_is_an_error() {
    let path = temp_path("does_not_exist", "wav");
    assert!(decode_stereo_for_stems(path.to_str().unwrap(), 5.0).is_err());
}

#[test]
fn test_mono_snippet_respects_requested_length() {
    let path = tone_wav("snippet_len", false);
    let samples = decode_snippet_for_analysis(path.to_str().unwrap(), 0.5).unwrap();
    assert_eq!(samples.len(), 11_025, "0.5 s at 22 050 Hz");
    let _ = std::fs::remove_file(path);
}

#[test]
fn test_stereo_decode_keeps_channels_separate() {
    let path = tone_wav("stereo_split", true);
    let (left, right, rate) = decode_stereo_for_stems(path.to_str().unwrap(), 60.0).unwrap();
    assert_eq!(rate, 44_100);
    assert_eq!(left.len(), right.len());
    assert!((left.len() as i64 - 88_200).abs() < 2_000, "{}", left.len());
    // The right channel is the inverted phase of the left in the tone part.
    let tail = left.len() - 10_000;
    let corr: f32 = left[tail..]
        .iter()
        .zip(&right[tail..])
        .map(|(l, r)| l * r)
        .sum();
    assert!(corr < 0.0, "channels swapped or mixed");
    let _ = std::fs::remove_file(path);
}

#[test]
fn test_waveform_of_real_file_shows_quiet_start_and_loud_end() {
    let path = tone_wav("waveform_real", false);
    let peaks = extract_track_waveform_spectrum(path.to_str().unwrap(), 20, None)
        .and_then(|decode| decode.waveform)
        .unwrap()
        .peaks;
    assert_eq!(peaks.len(), 20);
    assert!(peaks[..9].iter().all(|&p| p <= 0.06), "{peaks:?}");
    assert!(peaks[11..].iter().all(|&p| p > 0.9), "{peaks:?}");
    let _ = std::fs::remove_file(path);
}

#[test]
fn test_accumulator_covers_inputs_longer_than_the_old_20m_sample_cap() {
    // About 40 min at 11 025 Hz (26.5 M samples): silence, with signal in the last quarter.
    let total = 26_460_000usize;
    let mut acc = WaveformAccumulator::new();
    let quiet = vec![0.0f32; 1_000_000];
    let loud = vec![0.5f32; 1_000_000];
    let mut pushed = 0;
    while pushed < total {
        let chunk = if pushed >= total * 3 / 4 {
            &loud
        } else {
            &quiet
        };
        let n = chunk.len().min(total - pushed);
        acc.push(&chunk[..n]);
        pushed += n;
    }
    let peaks = acc.finish(8);
    assert_eq!(peaks.len(), 8);
    assert!(peaks[..5].iter().all(|&p| p <= 0.06), "{peaks:?}");
    assert_eq!(
        peaks[7], 1.0,
        "the end of the track must not be cut off: {peaks:?}"
    );
}

#[test]
fn test_waveform_follows_loudness_not_just_sample_peaks() {
    // Both halves reach the same sample peak (0.9), but the first is a sustained loud tone and the
    // second a quiet tone with sparse spikes. A peak-driven wave draws two equal blocks.
    let half = 22_050usize;
    let mut samples = Vec::with_capacity(half * 2);
    for i in 0..half {
        samples.push(0.9 * (i as f32 * 0.05).sin());
    }
    for i in 0..half {
        let spike = if i % 100 == 0 { 0.9 } else { 0.0 };
        samples.push(0.05 * (i as f32 * 0.05).sin() + spike);
    }
    let mut acc = WaveformAccumulator::new();
    acc.push(&samples);
    let peaks = acc.finish(10);
    assert_eq!(peaks.len(), 10);
    assert!(peaks[..4].iter().all(|&p| p > 0.9), "{peaks:?}");
    assert!(peaks[6..].iter().all(|&p| p < 0.5), "{peaks:?}");
}

#[test]
fn test_accumulator_with_more_buckets_than_blocks_pads_with_floor() {
    let mut acc = WaveformAccumulator::new();
    acc.push(&[0.5; 300]);
    let peaks = acc.finish(10);
    assert_eq!(peaks.len(), 10);
    assert!(peaks.iter().all(|&p| (0.05..=1.0).contains(&p)));
    assert!(peaks.contains(&1.0));
}

/// 2 s of a steady tone, as a decode that stopped there would leave it.
fn two_decoded_seconds() -> SpectralWaveformAccumulator {
    let tone: Vec<[f32; 2]> = (0..44_100).map(|i| [(i as f32 * 0.05).sin(); 2]).collect();
    let mut acc = SpectralWaveformAccumulator::new(22_050);
    acc.push(&tone);
    acc
}

#[test]
fn test_partial_waveform_fills_only_the_decoded_share() {
    let data = two_decoded_seconds()
        .finish_partial(20, Some(7), Some(Duration::from_secs(8)))
        .expect("known length");
    assert!(data.partial);
    assert_eq!((data.sample_count, data.bands.len()), (20, 20));
    assert!(data.peaks[..5].iter().all(|&p| p > 0.9), "{data:?}");
    assert_eq!(data.peaks[5..], [0.05; 15]);
}

#[test]
fn test_partial_waveform_needs_the_track_length() {
    let finish = |length| two_decoded_seconds().finish_partial(20, None, length);
    assert_eq!(finish(None), None);
    // Failing only at the very end still covers every bucket.
    let whole = finish(Some(Duration::from_millis(2_010))).expect("known length");
    assert!(!whole.partial);
}

#[test]
fn test_detail_of_a_real_file_has_one_frame_per_hop_at_the_right_time() {
    let path = tone_wav("waveform_detail", false);
    let detail = extract_track_waveform_spectrum(path.to_str().unwrap(), 20, None)
        .unwrap()
        .detail;
    let _ = std::fs::remove_file(path);

    assert_eq!(detail.frame_rate, 22_050.0 / 512.0);
    // 2 s are 44 100 samples; the resampler may add or drop a few.
    assert!(
        (85..=87).contains(&detail.frames.len()),
        "{}",
        detail.frames.len()
    );

    let centre = |i: usize| (i + 1) as f32 / detail.frame_rate;
    let first_loud = detail.frames.iter().position(|&[level, ..]| level > 100);
    let onset = centre(first_loud.expect("the tone is drawn"));
    assert!(
        (onset - 1.0).abs() < 0.03,
        "the tone starts at 1 s: {onset}"
    );
    // Whole windows inside the tone: at full height, and 440 Hz is in the mid band.
    for (i, &[level, low, mid, high]) in detail.frames.iter().enumerate() {
        if (1.05..1.95).contains(&centre(i)) {
            assert!(level > 240 && mid > 240, "frame {i}: {level} {mid}");
            assert!(low < 60 && high < 60, "frame {i}: {low} {high}");
        }
        if centre(i) < 0.95 {
            assert_eq!([level, low, mid, high], [13, 0, 0, 0], "frame {i}");
        }
    }
}

#[test]
fn test_detail_length_follows_the_sample_count() {
    let frames = |samples: usize| {
        let mut acc = SpectralWaveformAccumulator::new(22_050);
        // Uneven chunks, as a decoder delivers them.
        for chunk in vec![[0.5f32; 2]; samples].chunks(700) {
            acc.push(chunk);
        }
        acc.detail().frames.len()
    };
    assert_eq!(frames(0), 0);
    assert_eq!(frames(300), 1);
    for samples in [1_023, 1_024, 1_535, 1_536, 44_100] {
        assert_eq!(frames(samples), samples / 512, "{samples} samples");
    }
}

#[test]
fn test_detail_of_a_partial_decode_has_only_the_decoded_frames() {
    let mut acc = two_decoded_seconds();
    assert_eq!(acc.detail().frames.len(), 44_100 / 512);
    // The overview needs the track's length, the detail does not.
    assert_eq!(acc.finish_partial(20, None, None), None);
}

#[test]
fn test_reading_the_detail_leaves_the_overview_unchanged() {
    let mut acc = two_decoded_seconds();
    acc.detail();
    assert_eq!(acc.finish(20, None), two_decoded_seconds().finish(20, None));
}

#[test]
fn test_out_of_phase_sound_is_drawn_like_the_same_sound_in_phase() {
    let waveform = |right_sign: f32| {
        let mut acc = SpectralWaveformAccumulator::new(22_050);
        for loudness in [0.8, 0.2] {
            let tone: Vec<[f32; 2]> = (0..22_050)
                .map(|i| loudness * (i as f32 * 0.05).sin())
                .map(|s| [s, right_sign * s])
                .collect();
            acc.push(&tone);
        }
        acc.finish(8, None)
    };
    let (in_phase, out_of_phase) = (waveform(1.0), waveform(-1.0));
    assert_eq!(in_phase.peaks, out_of_phase.peaks);
    assert_eq!(in_phase.bands, out_of_phase.bands);
    assert!(out_of_phase.peaks[6] < 0.5 * out_of_phase.peaks[1]);
}

#[test]
fn test_a_short_track_fills_every_bucket() {
    let data = two_decoded_seconds().finish(960, None);
    assert!(data.peaks.iter().all(|&p| p > 0.9), "{:?}", data.peaks);
}

#[test]
fn test_spectral_waveform_distinguishes_bass_from_treble_and_silence() {
    let sr = 44_100u32;
    let seg_len = (sr as f32 * 0.8) as usize;
    let mut mono = vec![0.0f32; seg_len]; // 0..0.8s silence
    for i in 0..seg_len {
        let t = i as f32 / sr as f32;
        mono.push(0.7 * (t * 100.0 * std::f32::consts::TAU).sin()); // 0.8..1.6s 100 Hz bass
    }
    for i in 0..seg_len {
        let t = i as f32 / sr as f32;
        mono.push(0.7 * (t * 6000.0 * std::f32::consts::TAU).sin()); // 1.6..2.4s 6 kHz treble
    }
    let path = temp_path("spectral_bands", "wav");
    write_wav_file(&path, &mono, sr, 1).expect("writing spectral WAV");

    let data = extract_track_waveform_spectrum(path.to_str().unwrap(), 24, Some(7))
        .and_then(|decode| decode.waveform)
        .expect("spectral waveform extraction should succeed");
    let _ = std::fs::remove_file(&path);

    assert_eq!(data.track_id, Some(7));
    assert_eq!(data.sample_count, 24);
    assert_eq!(data.analyzer_version, WAVEFORM_ANALYZER_VERSION);
    assert_eq!(data.peaks.len(), 24);
    assert_eq!(data.bands.len(), 24);

    // Silence section (buckets 1..6)
    assert!(
        data.peaks[1..6].iter().all(|&p| p <= 0.06),
        "{:?}",
        data.peaks
    );
    // Bass section (buckets 10..14): low band dominates mid & high
    for &[low, mid, high] in &data.bands[10..14] {
        assert!(
            low > mid + 0.4 && low > high + 0.4,
            "expected bass dominance: low={low}, mid={mid}, high={high}"
        );
    }
    // Treble section (buckets 18..22): high band dominates low & mid
    for &[low, mid, high] in &data.bands[18..22] {
        assert!(
            high > low + 0.4 && high > mid + 0.4,
            "expected treble dominance: low={low}, mid={mid}, high={high}"
        );
    }
}
