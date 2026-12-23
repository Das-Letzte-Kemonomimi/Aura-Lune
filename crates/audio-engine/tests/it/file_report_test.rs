//! The file report, measured on generated files with known answers.

use audio_engine::{FileReport, analyze_audio_file, write_wav_file};
use domain::audio_report::{SilentGap, SpectralCutoff};
use std::f32::consts::TAU;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

const RATE: u32 = 44_100;

/// A generated file, removed at the end of the test.
struct TestFile(PathBuf);

impl TestFile {
    fn new(name: &str, samples: &[f32], rate: u32, channels: u16) -> Self {
        let file = format!("auralune_report_{name}_{}.wav", std::process::id());
        let path = std::env::temp_dir().join(file);
        write_wav_file(&path, samples, rate, channels).expect("writing the WAV");
        Self(path)
    }

    fn report(&self) -> FileReport {
        analyze_audio_file(self.0.to_str().unwrap(), None)
            .expect("analysis")
            .expect("not cancelled")
    }
}

impl Drop for TestFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn report(name: &str, samples: &[f32], rate: u32, channels: u16) -> FileReport {
    TestFile::new(name, samples, rate, channels).report()
}

fn sine(hz: f32, amplitude: f32, secs: f32, rate: u32) -> Vec<f32> {
    (0..(secs * rate as f32) as usize)
        .map(|i| {
            amplitude * ((i as f64 * f64::from(hz) / f64::from(rate)).fract() as f32 * TAU).sin()
        })
        .collect()
}

fn stereo(samples: &[f32], left: f32, right: f32) -> Vec<f32> {
    samples
        .iter()
        .flat_map(|&s| [s * left, s * right])
        .collect()
}

/// White noise from a fixed seed.
fn noise(amplitude: f32, secs: f32, rate: u32) -> Vec<f32> {
    let mut state = 0x2545_F491_4F6C_DD1Du64;
    (0..(secs * rate as f32) as usize)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            amplitude * ((state >> 40) as f32 / (1u32 << 23) as f32 - 1.0)
        })
        .collect()
}

/// Steep windowed-sinc low-pass filter.
fn low_pass(samples: &[f32], cutoff_hz: f32, rate: u32) -> Vec<f32> {
    const HALF: isize = 200;
    let fc = cutoff_hz / rate as f32;
    let taps: Vec<f32> = (-HALF..=HALF)
        .map(|n| {
            let x = n as f32;
            let sinc = if n == 0 {
                2.0 * fc
            } else {
                (TAU * fc * x).sin() / (x * TAU / 2.0)
            };
            let phase = (n + HALF) as f32 / (2 * HALF) as f32 * TAU;
            sinc * (0.42 - 0.5 * phase.cos() + 0.08 * (2.0 * phase).cos())
        })
        .collect();
    samples
        .windows(taps.len())
        .map(|part| part.iter().zip(&taps).map(|(s, t)| s * t).sum())
        .collect()
}

#[track_caller]
fn close(value: Option<f64>, expected: f64, tolerance: f64) {
    let value = value.expect("a value");
    assert!(
        (value - expected).abs() <= tolerance,
        "{value} is not {expected}"
    );
}

/// Row with the most energy in the middle column of the "All" picture, and its byte.
fn strongest_row(report: &FileReport) -> (usize, u8) {
    let picture = &report.spectrogram;
    let start = picture.columns / 2 * picture.rows;
    let column = &picture.all[start..start + picture.rows];
    let row = (0..picture.rows).max_by_key(|&row| column[row]).unwrap();
    (row, column[row])
}

fn row_of(report: &FileReport, hz: f64) -> usize {
    let picture = &report.spectrogram;
    let position = (hz / picture.min_hz).ln() / (picture.max_hz / picture.min_hz).ln();
    (position * picture.rows as f64) as usize
}

#[test]
fn a_sine_has_the_expected_levels_and_picture() {
    let report = report(
        "sine",
        &stereo(&sine(1_000.0, 0.5, 10.0, RATE), 1.0, 1.0),
        RATE,
        2,
    );
    let m = &report.measurements;
    assert_eq!((m.sample_rate, m.channels, m.frames), (RATE, 2, 441_000));
    assert_eq!(
        m.decoded_format.map(|f| (f.bits, f.is_float)),
        Some((16, false))
    );
    close(m.peak.map(|p| p.level), -6.02, 0.01);
    close(m.rms_db, -9.03, 0.01);
    close(m.per_channel[0].crest_db, 3.01, 0.01);
    assert_eq!(m.dynamic_range, Some(0));
    close(m.tone.mid_db, 0.0, 0.01);
    assert!(m.tone.bass_db.unwrap() < -60.0);
    assert!(m.tone.subsonic_db.unwrap() < -60.0);
    assert_eq!(m.clipping.events, 0);

    let picture = &report.spectrogram;
    assert_eq!(picture.all.len(), picture.columns * picture.rows);
    assert_eq!(picture.front.len(), 2);
    let (row, byte) = strongest_row(&report);
    assert!(row.abs_diff(row_of(&report, 1_000.0)) <= 1, "row {row}");
    // -6 dB on a scale of 120 dB; a tone between two bins reads up to 1.4 dB low.
    assert!((239..=243).contains(&byte), "{byte}");
}

#[test]
fn opposite_channels_do_not_cancel_out() {
    let report = report(
        "inverted",
        &stereo(&sine(440.0, 0.5, 4.0, RATE), 1.0, -1.0),
        RATE,
        2,
    );
    let image = report.measurements.stereo.expect("stereo");
    close(image.correlation, -1.0, 1e-3);
    close(image.balance_db, 0.0, 0.01);
    assert!(strongest_row(&report).1 > 230);
}

#[test]
fn balance_and_correlation_of_uneven_channels() {
    let report = report(
        "uneven",
        &stereo(&sine(440.0, 0.5, 4.0, RATE), 1.0, 0.5),
        RATE,
        2,
    );
    let image = report.measurements.stereo.expect("stereo");
    close(image.correlation, 1.0, 1e-3);
    close(image.balance_db, 6.02, 0.01);
}

#[test]
fn reports_constant_offset() {
    let samples: Vec<f32> = sine(440.0, 0.3, 2.0, RATE)
        .iter()
        .map(|s| s + 0.05)
        .collect();
    let report = report("offset", &samples, RATE, 1);
    assert!((report.measurements.dc_offset_percent - 5.0).abs() < 0.05);
}

#[test]
fn only_three_or_more_full_scale_samples_are_clipping() {
    let mut samples = sine(440.0, 0.3, 4.0, RATE);
    samples[RATE as usize..RATE as usize + 2].fill(1.0);
    samples[2 * RATE as usize..2 * RATE as usize + 3].fill(1.0);
    samples[3 * RATE as usize..3 * RATE as usize + 10].fill(-1.0);
    let clipping = report("clipping", &samples, RATE, 1).measurements.clipping;
    assert_eq!((clipping.events, clipping.samples), (2, 13));
    assert_eq!(clipping.first_at_ms, Some(2_000));
    assert_eq!(clipping.longest_at_ms, Some(3_000));
}

#[test]
fn finds_silence_at_the_ends_and_inside() {
    let tone = sine(440.0, 0.5, 2.0, RATE);
    let pause = |secs: f32| vec![0.0f32; (secs * RATE as f32) as usize];
    let samples = [
        pause(1.0),
        tone.clone(),
        pause(0.2), // too short to report
        tone.clone(),
        pause(1.5),
        tone,
        pause(3.0),
    ]
    .concat();
    let silence = report("silence", &samples, RATE, 1).measurements.silence;
    assert!(silence.leading_ms.abs_diff(1_000) <= 20, "{silence:?}");
    assert!(silence.trailing_ms.abs_diff(3_000) <= 20, "{silence:?}");
    let [SilentGap { start_ms, end_ms }] = silence.gaps[..] else {
        panic!("one gap expected: {silence:?}");
    };
    assert!(start_ms.abs_diff(5_200) <= 20 && end_ms.abs_diff(6_700) <= 20);
}

#[test]
fn finds_the_edge_of_a_low_pass_filter() {
    let filtered = low_pass(&noise(0.5, 6.0, RATE), 16_000.0, RATE);
    match report("lowpass", &filtered, RATE, 1).measurements.cutoff {
        Some(SpectralCutoff::At { hz }) => assert!((hz - 16_000.0).abs() <= 300.0, "{hz}"),
        other => panic!("{other:?}"),
    }
}

#[test]
fn unfiltered_noise_is_full_band() {
    let report = report("noise", &noise(0.5, 6.0, RATE), RATE, 1);
    assert_eq!(report.measurements.cutoff, Some(SpectralCutoff::FullBand));
}

/// Sparse music has steep slopes of its own, far above the noise floor.
#[test]
fn a_drop_inside_the_music_is_not_a_cutoff() {
    let mut samples = low_pass(&noise(0.5, 6.0, RATE), 1_000.0, RATE);
    for (sample, quiet) in samples
        .iter_mut()
        .zip(low_pass(&noise(0.02, 6.0, RATE), 5_000.0, RATE))
    {
        *sample += quiet;
    }
    match report("sparse", &samples, RATE, 1).measurements.cutoff {
        Some(SpectralCutoff::At { hz }) => assert!((hz - 5_000.0).abs() <= 300.0, "{hz}"),
        other => panic!("{other:?}"),
    }
}

#[test]
fn high_sample_rates_are_not_resampled() {
    let report = report("hires", &sine(30_000.0, 0.5, 3.0, 96_000), 96_000, 1);
    assert_eq!(report.measurements.sample_rate, 96_000);
    assert_eq!(report.spectrogram.max_hz, 48_000.0);
    let row = strongest_row(&report).0;
    assert!(row.abs_diff(row_of(&report, 30_000.0)) <= 1, "row {row}");
}

#[test]
fn loudest_moments_are_timed() {
    let mut samples = sine(1_000.0, 0.05, 20.0, RATE);
    let loud = sine(1_000.0, 0.8, 4.0, RATE);
    let start = 10 * RATE as usize;
    samples[start..start + loud.len()].copy_from_slice(&loud);
    let loudness = report("moments", &samples, RATE, 1).measurements.loudness;
    let momentary = loudness.max_momentary.expect("momentary").at_ms;
    let short_term = loudness.max_short_term.expect("short-term").at_ms;
    assert!((9_900..=13_700).contains(&momentary), "{momentary}");
    assert!((9_900..=11_100).contains(&short_term), "{short_term}");
}

#[test]
fn a_mono_file_has_no_stereo_values() {
    let report = report("mono", &sine(440.0, 0.5, 2.0, RATE), RATE, 1);
    assert_eq!(report.measurements.stereo, None);
    assert_eq!(report.measurements.per_channel.len(), 1);
    assert!(report.spectrogram.front.is_empty());
}

#[test]
fn a_surround_file_lists_every_channel() {
    let samples: Vec<f32> = sine(440.0, 0.5, 2.0, RATE)
        .iter()
        .flat_map(|&s| [s, s, s, 0.0, s * 0.5, s * 0.5])
        .collect();
    let report = report("surround", &samples, RATE, 6);
    let m = &report.measurements;
    assert_eq!((m.channels, m.per_channel.len()), (6, 6));
    assert_eq!(m.per_channel[3].peak_db, None);
    assert_eq!(m.stereo, None);
    assert_eq!(report.spectrogram.front.len(), 2);
}

#[test]
fn a_silent_file_has_no_levels() {
    let report = report("silent", &vec![0.0; 4 * RATE as usize], RATE, 1);
    let m = &report.measurements;
    assert_eq!((m.peak, m.true_peak, m.rms_db), (None, None, None));
    assert_eq!((m.dynamic_range, m.cutoff), (None, None));
    assert_eq!(m.loudness.integrated_lufs, None);
    assert_eq!((m.silence.leading_ms, m.silence.trailing_ms), (4_000, 0));
    assert!(report.spectrogram.all.iter().all(|&byte| byte == 0));
}

#[test]
fn a_very_short_file_still_has_a_report() {
    let report = report("short", &sine(1_000.0, 0.5, 0.05, RATE), RATE, 1);
    close(report.measurements.peak.map(|p| p.level), -6.02, 0.05);
    assert_eq!(report.spectrogram.columns, 1);
    assert_eq!(report.measurements.loudness.max_momentary, None);
}

#[test]
fn long_files_keep_a_bounded_picture() {
    let report = report("long", &sine(1_000.0, 0.5, 700.0, 8_000), 8_000, 1);
    let picture = &report.spectrogram;
    assert!(
        (512..=1024).contains(&picture.columns),
        "{}",
        picture.columns
    );
    let length_ms = picture.columns as f64 * picture.column_ms;
    assert!(
        (length_ms - 700_000.0).abs() < 2.0 * picture.column_ms,
        "{length_ms}"
    );
}

#[test]
fn a_cancelled_analysis_returns_nothing() {
    let file = TestFile::new("cancel", &sine(440.0, 0.5, 2.0, RATE), RATE, 1);
    let cancel = AtomicBool::new(true);
    let result = analyze_audio_file(file.0.to_str().unwrap(), Some(&cancel));
    assert_eq!(result.expect("no error"), None);
}

#[test]
fn a_file_without_sound_is_an_error() {
    let path = std::env::temp_dir().join(format!("auralune_report_bad_{}.wav", std::process::id()));
    std::fs::write(&path, b"not a sound file at all").unwrap();
    let result = analyze_audio_file(path.to_str().unwrap(), None);
    let _ = std::fs::remove_file(&path);
    assert!(result.is_err());
}

/// Checked against `ffmpeg -af ebur128=peak=true` on the same file.
#[test]
fn a_real_recording_matches_ffmpeg() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures")
        .join("Skrzydła Białe.flac");
    let report = analyze_audio_file(path.to_str().unwrap(), None)
        .expect("analysis")
        .expect("not cancelled");
    let m = &report.measurements;
    close(m.loudness.integrated_lufs, -14.3, 0.1);
    close(m.loudness.range_lu, 5.2, 0.2);
    close(m.true_peak.map(|p| p.level), -0.1, 0.1);
}
