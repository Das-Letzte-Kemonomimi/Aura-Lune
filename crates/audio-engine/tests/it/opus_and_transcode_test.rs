use crate::common::run_until;
use audio_engine::uri::media_uri;
use audio_engine::{AudioEngine, AudioEngineError, Transcoder, WhenTaken};
use domain::transcode::{DspExportSettings, ExportFormat, TimeRange};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread::sleep;
use std::time::Duration;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

struct TempTestDir(PathBuf);

impl TempTestDir {
    fn new(prefix: &str) -> Self {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune_{prefix}_{}_{}", std::process::id(), seq));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("Creating temp test directory");
        Self(dir)
    }

    fn child(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}

impl Drop for TempTestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn fixture_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures")
        .join(name)
}

fn file_uri(path: &Path) -> String {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    media_uri(&canonical.to_string_lossy())
}

/// Exports `input` the way the app does, keeping any file that has the name already.
fn export(
    input: &Path,
    output: &Path,
    format: ExportFormat,
    dsp: Option<&DspExportSettings>,
    range: Option<&TimeRange>,
) -> Result<PathBuf, AudioEngineError> {
    Transcoder::transcode_with_dsp_and_progress(
        input,
        output,
        format,
        dsp,
        range,
        || WhenTaken::AddNumber,
        None::<fn(f64, u64, u64)>,
    )
}

#[test]
fn test_transcoding_preserves_source_file_and_creates_valid_target() {
    let temp = TempTestDir::new("transcode");
    let input_wav = fixture_path("test_sine_440hz.wav");
    let output_transcoded_opus = temp.child("test_converted_output.opus");
    let output_transcoded_flac = temp.child("test_converted_output.flac");

    let input_size_before = fs::metadata(&input_wav)
        .expect("The source WAV file must exist")
        .len();

    // 1. Convert WAV -> Opus (192 kbps)
    export(
        &input_wav,
        &output_transcoded_opus,
        ExportFormat::Opus { bitrate_kbps: 192 },
        None,
        None,
    )
    .expect("Transcoding WAV -> Opus should succeed");

    // 2. Convert WAV -> FLAC
    export(
        &input_wav,
        &output_transcoded_flac,
        ExportFormat::Flac {
            compression_level: 5,
        },
        None,
        None,
    )
    .expect("Transcoding WAV -> FLAC should succeed");

    // 3. CHECK THE SAFETY RULE:
    // The source file still exists and its size has not changed
    assert!(input_wav.exists(), "The source WAV file MUST exist!");
    let input_size_after = fs::metadata(&input_wav).unwrap().len();
    assert_eq!(
        input_size_before, input_size_after,
        "The source file must not be modified!"
    );

    // 4. Check the output files
    assert!(
        output_transcoded_opus.exists(),
        "The Opus file must be created"
    );
    assert!(output_transcoded_opus.metadata().unwrap().len() > 1000);

    assert!(
        output_transcoded_flac.exists(),
        "The FLAC file must be created"
    );
    assert!(output_transcoded_flac.metadata().unwrap().len() > 1000);

    // 5. Check that the generated Opus file can be played by AudioEngine
    let engine = AudioEngine::new().unwrap();
    let uri = file_uri(&output_transcoded_opus);
    engine
        .load_uri(&uri)
        .expect("Loading the generated Opus should succeed");
    engine
        .play()
        .expect("Playing the generated Opus should succeed");
    sleep(Duration::from_millis(150));
    engine.stop().unwrap();
}

#[test]
fn test_transcode_range_with_dsp_nightcore() {
    let temp = TempTestDir::new("range_dsp");
    let input_wav = fixture_path("test_sine_440hz.wav");
    let output_range_opus = temp.child("test_range_dsp_ab.opus");

    let dsp_settings = DspExportSettings {
        pitch_semitones: 4.0,
        tempo_ratio: 1.3,
        rate_ratio: 1.0,
        engine: Some("RubberBand".into()),
        reverb_level: 0.1,
        eq_bands: Some(vec![3.0, 2.0, 0.0, 0.0, 1.0, 2.0, 3.0, 2.0, 1.0, 0.0]),
    };
    let range = TimeRange {
        start_ms: 200,
        end_ms: Some(1200),
    };

    export(
        &input_wav,
        &output_range_opus,
        ExportFormat::Opus { bitrate_kbps: 192 },
        Some(&dsp_settings),
        Some(&range),
    )
    .expect("Transcoding the slice with DSP should succeed");

    assert!(
        output_range_opus.exists(),
        "The slice file with DSP must exist"
    );
    let size = fs::metadata(&output_range_opus).unwrap().len();
    assert!(size > 100, "The slice file with DSP must not be empty");

    let engine = AudioEngine::new().unwrap();
    let uri = file_uri(&output_range_opus);
    engine.load_uri(&uri).expect("Loading the slice with DSP");
    engine.play().expect("Playing the slice with DSP");
    // A busy machine can take longer than any fixed pause to open the file.
    run_until(&engine, |e| e.duration().is_some_and(|d| !d.is_zero()));
    let dur = engine.duration();
    println!("test_transcode_range_with_dsp_nightcore duration: {dur:?}");
    assert!(
        dur.is_some_and(|d| d.as_millis() >= 700 && d.as_millis() <= 850),
        "A 1000ms slice sped up 1.3x should last ~769ms, but lasted: {dur:?}"
    );
    engine.stop().unwrap();
}

#[test]
fn test_transcode_range_invalid_order_rejected() {
    let temp = TempTestDir::new("invalid_range");
    let input_wav = fixture_path("test_sine_440hz.wav");
    let output_wav = temp.child("test_invalid_range.wav");

    let invalid_range = TimeRange {
        start_ms: 1500,
        end_ms: Some(500),
    };

    let result = export(
        &input_wav,
        &output_wav,
        ExportFormat::Wav,
        None,
        Some(&invalid_range),
    );

    assert!(
        result.is_err(),
        "The transcoder must reject an invalid time range"
    );
}

#[test]
fn test_transcode_range_with_file_uri_prefix() {
    let temp = TempTestDir::new("uri_range");
    let input_wav = fixture_path("test_sine_440hz.wav");
    let output_wav = temp.child("test_uri_range.wav");

    let uri_string = file_uri(&input_wav);
    let range = TimeRange {
        start_ms: 300,
        end_ms: Some(900),
    };

    export(
        Path::new(&uri_string),
        &output_wav,
        ExportFormat::Wav,
        None,
        Some(&range),
    )
    .expect("Transcoding from a file:// path should succeed");

    assert!(fs::metadata(&output_wav).unwrap().len() > 1000);
}

/// Exports `range` of the 440 Hz fixture as WAV with the given DSP tempo/rate and returns the
/// duration of the written file in milliseconds (WAV: 44-byte header, then PCM data).
fn export_wav_with_tempo(range: &TimeRange, tempo: f64, rate: f64, name: &str) -> f64 {
    let temp = TempTestDir::new(name);
    let input_wav = fixture_path("test_sine_440hz.wav");
    let output = temp.child("out.wav");
    let dsp = DspExportSettings {
        pitch_semitones: 0.0,
        tempo_ratio: tempo,
        rate_ratio: rate,
        engine: Some("RubberBand".into()),
        reverb_level: 0.0,
        eq_bands: None,
    };
    export(
        &input_wav,
        &output,
        ExportFormat::Wav,
        Some(&dsp),
        Some(range),
    )
    .expect("Transcoding should succeed");
    wav_duration_ms(&output)
}

/// Minimal WAV duration reader: parses the `fmt ` chunk for byte rate and the `data` chunk size.
fn wav_duration_ms(path: &Path) -> f64 {
    let bytes = fs::read(path).expect("Reading the exported WAV");
    let mut pos = 12;
    let mut byte_rate = 0u32;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        if id == b"fmt " {
            byte_rate = u32::from_le_bytes(bytes[pos + 16..pos + 20].try_into().unwrap());
        } else if id == b"data" {
            let len = size.min(bytes.len() - pos - 8);
            return len as f64 * 1000.0 / byte_rate as f64;
        }
        pos += 8 + size + (size & 1);
    }
    panic!("No data chunk in the exported WAV");
}

#[test]
fn test_range_export_with_slow_tempo_keeps_whole_source_range() {
    let range = TimeRange {
        start_ms: 500,
        end_ms: Some(1500),
    };
    let ms = export_wav_with_tempo(&range, 0.5, 1.0, "range_slow");
    assert!(
        (1850.0..=2150.0).contains(&ms),
        "A 1000 ms range at tempo 0.5x must last ~2000 ms, got {ms:.0} ms"
    );
}

#[test]
fn test_range_export_with_fast_tempo_and_rate_scales_duration() {
    let range = TimeRange {
        start_ms: 500,
        end_ms: Some(2500),
    };
    let ms = export_wav_with_tempo(&range, 1.25, 1.2, "range_fast");
    let expected = 2000.0 / (1.25 * 1.2);
    assert!(
        (expected - 150.0..=expected + 150.0).contains(&ms),
        "A 2000 ms range at 1.25x tempo * 1.2x rate must last ~{expected:.0} ms, got {ms:.0} ms"
    );
}

#[test]
fn test_transcode_rejects_same_input_and_output_path() {
    let temp = TempTestDir::new("self_overwrite");
    let input = fixture_path("test_sine_440hz.wav");
    let copy_path = temp.child("track.wav");
    fs::copy(&input, &copy_path).unwrap();
    let original_bytes = fs::read(&copy_path).unwrap();

    let err = export(&copy_path, &copy_path, ExportFormat::Wav, None, None)
        .expect_err("transcoding into the input path itself must be rejected");
    assert!(
        matches!(err, AudioEngineError::Validation(_)),
        "expected validation error, got: {err:?}"
    );
    assert_eq!(fs::read(&copy_path).unwrap(), original_bytes);
}

#[test]
fn test_an_existing_file_is_kept_and_the_conversion_gets_a_free_name() {
    let temp = TempTestDir::new("keeps_existing");
    let input = fixture_path("test_sine_440hz.wav");
    let wanted = temp.child("song.wav");
    fs::write(&wanted, b"another recording").unwrap();

    let second = export(&input, &wanted, ExportFormat::Wav, None, None).expect("first export");
    let third = export(&input, &wanted, ExportFormat::Wav, None, None).expect("second export");

    assert_eq!(fs::read(&wanted).unwrap(), b"another recording");
    assert_eq!(second, temp.child("song (2).wav"));
    assert_eq!(third, temp.child("song (3).wav"));
    assert!(fs::metadata(&second).unwrap().len() > 44);
    assert!(fs::metadata(&third).unwrap().len() > 44);
    assert_eq!(
        fs::read_dir(wanted.parent().unwrap()).unwrap().count(),
        3,
        "no temporary file is left"
    );
}

#[test]
fn test_a_free_name_is_used_as_it_is() {
    let temp = TempTestDir::new("free_name");
    let input = fixture_path("test_sine_440hz.wav");
    let wanted = temp.child("song.wav");

    let written = export(&input, &wanted, ExportFormat::Wav, None, None).expect("export");

    assert_eq!(written, wanted);
}

#[test]
fn test_a_failed_conversion_leaves_no_file_behind() {
    let temp = TempTestDir::new("failed_export");
    let input = temp.child("broken.wav");
    fs::write(&input, b"not audio").unwrap();
    let wanted = temp.child("song.opus");

    export(
        &input,
        &wanted,
        ExportFormat::Opus { bitrate_kbps: 128 },
        None,
        None,
    )
    .expect_err("a broken source cannot be converted");

    assert_eq!(fs::read_dir(input.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn test_a_file_with_the_temporary_name_is_kept() {
    let temp = TempTestDir::new("keeps_partial");
    let wanted = temp.child("song.wav");
    let other = temp.child("song.wav.partial");
    fs::write(&other, b"unfinished download").unwrap();
    let input = fixture_path("test_sine_440hz.wav");

    let reversed = TimeRange {
        start_ms: 500,
        end_ms: Some(200),
    };
    export(&input, &wanted, ExportFormat::Wav, None, Some(&reversed))
        .expect_err("the range ends before it starts");
    assert_eq!(fs::read(&other).unwrap(), b"unfinished download");

    let written = export(&input, &wanted, ExportFormat::Wav, None, None).expect("export");
    assert_eq!(written, wanted);
    assert_eq!(fs::read(&other).unwrap(), b"unfinished download");
    assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 2);
}

/// Linux file names are bytes: one that is not valid UTF-8 can be exported too.
#[cfg(target_os = "linux")]
#[test]
fn test_a_file_name_that_is_not_utf8_can_be_exported() {
    use std::os::unix::ffi::OsStrExt;

    let temp = TempTestDir::new("raw_name");
    let input = temp.0.join(std::ffi::OsStr::from_bytes(b"caf\xe9.wav"));
    fs::copy(fixture_path("test_sine_440hz.wav"), &input).unwrap();

    let written = export(
        &input,
        &temp.child("out.wav"),
        ExportFormat::Wav,
        None,
        None,
    )
    .expect("exporting a file with a Latin-1 name");

    assert!(fs::metadata(written).unwrap().len() > 1000);
}
