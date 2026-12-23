use auralune_desktop::commands::audio_report::{AudioFileReportDto, AudioReportState, parse_gain};
use base64::Engine;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures")
        .join(name)
}

async fn report(state: &AudioReportState, path: PathBuf, force: bool) -> AudioFileReportDto {
    state
        .report(path, force, Arc::new(AtomicBool::new(false)))
        .await
        .expect("a report")
        .expect("not cancelled")
}

#[tokio::test]
async fn a_lossless_file_reports_its_facts_and_measurements() {
    let state = AudioReportState::default();
    let report = report(&state, fixture("test_sine_440hz.wav"), false).await;

    assert_eq!(report.file.codec, "WAV");
    assert_eq!(report.file.lossless, Some(true));
    assert_eq!(report.file.bit_depth, Some(16));
    assert!(report.file.duration_ms > 0);
    let lufs = report.measurements.loudness.integrated_lufs.expect("loud");
    assert_eq!(report.gain.suggested_gain_db, Some(-18.0 - lufs));

    let image = &report.spectrogram;
    let plane = base64::engine::general_purpose::STANDARD
        .decode(&image.all)
        .expect("Base64");
    assert_eq!(plane.len(), image.columns * image.rows);
}

#[tokio::test]
async fn a_lossy_file_has_no_bit_depth() {
    let state = AudioReportState::default();
    let report = report(&state, fixture("test_sine_440hz.opus"), false).await;
    assert_eq!(report.file.codec, "Opus");
    assert_eq!(report.file.lossless, Some(false));
    assert_eq!(report.file.bit_depth, None);
    assert!(report.file.bitrate_kbps.is_some_and(|kbps| kbps > 0));
}

#[tokio::test]
async fn a_changed_file_is_measured_again() {
    let name = format!("auralune-audio-report-{}.wav", std::process::id());
    let path = std::env::temp_dir().join(name);
    std::fs::copy(fixture("test_sine_440hz.wav"), &path).expect("copy");
    let state = AudioReportState::default();
    let first = report(&state, path.clone(), false).await;

    // Twice the length, same name.
    let source = std::fs::read(&path).expect("read");
    let (header, samples) = source.split_at(44);
    let mut longer = [header, samples, samples].concat();
    longer[40..44].copy_from_slice(&(samples.len() as u32 * 2).to_le_bytes());
    let riff_size = longer.len() as u32 - 8;
    longer[4..8].copy_from_slice(&riff_size.to_le_bytes());
    std::fs::write(&path, longer).expect("write");

    let second = report(&state, path.clone(), false).await;
    let _ = std::fs::remove_file(path);
    assert!(second.file.duration_ms > first.file.duration_ms);
}

#[tokio::test]
async fn a_cancelled_request_gives_no_report() {
    let state = AudioReportState::default();
    let cancelled = Arc::new(AtomicBool::new(true));
    let report = state
        .report(fixture("test_sine_440hz.wav"), false, cancelled)
        .await
        .expect("no error");
    assert!(report.is_none());
}

#[test]
fn asking_for_another_track_cancels_the_one_before() {
    let state = AudioReportState::default();
    let first = state.begin("a.flac");
    let same = state.begin("a.flac");
    assert!(!first.load(Ordering::Relaxed));
    assert!(Arc::ptr_eq(&first, &same), "the same track goes on");

    let second = state.begin("b.flac");
    assert!(first.load(Ordering::Relaxed));
    assert!(!second.load(Ordering::Relaxed));

    let back = state.begin("a.flac");
    assert!(!back.load(Ordering::Relaxed), "going back starts afresh");
}

#[test]
fn reads_gain_tags_with_and_without_a_unit() {
    assert_eq!(parse_gain("-7.30 dB"), Some(-7.3));
    assert_eq!(parse_gain("+1.5dB"), Some(1.5));
    assert_eq!(parse_gain(" 0.00 "), Some(0.0));
    assert_eq!(parse_gain("loud"), None);
    assert_eq!(parse_gain("NaN dB"), None);
}

#[test]
fn closing_the_report_ends_its_work_only() {
    let state = AudioReportState::default();
    let flag = state.begin("song.flac");

    state.cancel("another.flac");
    assert!(!flag.load(Ordering::Relaxed));

    state.cancel("song.flac");
    assert!(flag.load(Ordering::Relaxed));
    // Opened again: a fresh request, not the cancelled one.
    assert!(!state.begin("song.flac").load(Ordering::Relaxed));
}
