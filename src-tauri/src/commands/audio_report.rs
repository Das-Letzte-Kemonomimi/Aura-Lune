//! The audio report of a file: what [`audio_engine::analyze_audio_file`] measures, the facts its
//! container states, and what both mean for ReplayGain.
//!
//! Reports live in a small in-memory cache only. A spectrogram takes about a megabyte, and making
//! one again is quick.

use super::analysis::resolve_analysis_source;
use super::error::CommandError;
use crate::AppState;
use crate::single_flight::SingleFlightLocks;
use audio_engine::sync::LockExt;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use domain::audio_report::{AudioMeasurements, GainSummary, TrackSpectrogram};
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, FileType, TaggedFile, TaggedFileExt};
use lofty::mp4::{Mp4Codec, Mp4File};
use lofty::prelude::ItemKey;
use lofty::probe::Probe;
use lofty::wavpack::WavPackFile;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use tauri::State;

/// Reports kept in memory.
const CACHED_REPORTS: usize = 8;

/// What the file says about itself, without decoding it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioFileFacts {
    pub codec: String,
    /// `None` when the format does not tell.
    pub lossless: Option<bool>,
    /// Only stored by lossless formats.
    pub bit_depth: Option<u8>,
    pub bitrate_kbps: Option<u32>,
    pub size_bytes: u64,
    pub duration_ms: u64,
}

/// A [`TrackSpectrogram`] with its planes as Base64: JSON arrays would be several times larger.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SpectrogramDto {
    pub columns: usize,
    pub rows: usize,
    pub column_ms: f64,
    pub min_hz: f64,
    pub max_hz: f64,
    pub floor_db: f64,
    pub all: String,
    pub front: Vec<String>,
}

impl From<TrackSpectrogram> for SpectrogramDto {
    fn from(spectrogram: TrackSpectrogram) -> Self {
        Self {
            columns: spectrogram.columns,
            rows: spectrogram.rows,
            column_ms: spectrogram.column_ms,
            min_hz: spectrogram.min_hz,
            max_hz: spectrogram.max_hz,
            floor_db: spectrogram.floor_db,
            all: BASE64.encode(&spectrogram.all),
            front: spectrogram
                .front
                .iter()
                .map(|plane| BASE64.encode(plane))
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioFileReportDto {
    pub file: AudioFileFacts,
    pub measurements: AudioMeasurements,
    pub gain: GainSummary,
    pub spectrogram: SpectrogramDto,
}

/// One version of a file: a changed file gets a new report.
#[derive(Debug, Clone, PartialEq)]
struct FileStamp {
    path: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
}

impl FileStamp {
    async fn read(path: PathBuf) -> std::io::Result<Self> {
        let metadata = tokio::fs::metadata(&path).await?;
        Ok(Self {
            path,
            size: metadata.len(),
            modified: metadata.modified().ok(),
        })
    }
}

/// The request that counts: a dialog shows one track, so asking for another one ends the work on
/// the one before.
struct Running {
    requested: String,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct AudioReportState {
    running: Mutex<Option<Running>>,
    locks: SingleFlightLocks<PathBuf>,
    reports: Mutex<VecDeque<(FileStamp, AudioFileReportDto)>>,
}

impl AudioReportState {
    /// Makes `requested` the track to report on and returns the flag that cancels it. Call it before
    /// anything slow: a track that took long to download must not cancel the one asked for after it.
    pub fn begin(&self, requested: &str) -> Arc<AtomicBool> {
        let mut running = self.running.lock_safe();
        if let Some(current) = running.as_ref() {
            if current.requested == requested {
                return current.cancel.clone();
            }
            current.cancel.store(true, Ordering::Relaxed);
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *running = Some(Running {
            requested: requested.to_string(),
            cancel: cancel.clone(),
        });
        cancel
    }

    /// Ends the work on `requested`, when nobody waits for its report any more.
    pub fn cancel(&self, requested: &str) {
        let mut running = self.running.lock_safe();
        if let Some(current) = running.take_if(|current| current.requested == requested) {
            current.cancel.store(true, Ordering::Relaxed);
        }
    }

    fn cached(&self, stamp: &FileStamp) -> Option<AudioFileReportDto> {
        let reports = self.reports.lock_safe();
        reports
            .iter()
            .find(|(cached, _)| cached == stamp)
            .map(|(_, report)| report.clone())
    }

    fn store(&self, stamp: FileStamp, report: AudioFileReportDto) {
        let mut reports = self.reports.lock_safe();
        reports.retain(|(cached, _)| cached.path != stamp.path);
        if reports.len() >= CACHED_REPORTS {
            reports.pop_front();
        }
        reports.push_back((stamp, report));
    }

    /// The report of the local file `path`, or `None` when `cancel` was set before it was ready.
    pub async fn report(
        &self,
        path: PathBuf,
        force_recompute: bool,
        cancel: Arc<AtomicBool>,
    ) -> Result<Option<AudioFileReportDto>, CommandError> {
        let lock = self.locks.get(&path);
        let _one_at_a_time = lock.lock().await;
        if cancel.load(Ordering::Relaxed) {
            return Ok(None);
        }
        let stamp = FileStamp::read(path).await?;
        if !force_recompute && let Some(report) = self.cached(&stamp) {
            return Ok(Some(report));
        }
        let (path, size) = (stamp.path.clone(), stamp.size);
        let report =
            tokio::task::spawn_blocking(move || build_report(&path, size, &cancel)).await??;
        if let Some(report) = &report {
            self.store(stamp, report.clone());
        }
        Ok(report)
    }
}

/// Measures the file behind `path` (a local file or a streaming track). `None` when a request for
/// another track came in meanwhile.
#[tauri::command]
pub async fn analyze_audio_file(
    path: String,
    force_recompute: bool,
    state: State<'_, AppState>,
) -> Result<Option<AudioFileReportDto>, CommandError> {
    let cancel = state.audio_reports.begin(&path);
    let resolved = resolve_analysis_source(&state, &path).await?;
    state
        .audio_reports
        .report(resolved, force_recompute, cancel)
        .await
}

/// The window that showed the report of `path` was closed. Not `async`, so it runs before a
/// request made after it.
#[tauri::command]
pub fn cancel_audio_report(path: String, state: State<'_, AppState>) -> Result<(), CommandError> {
    state.audio_reports.cancel(&path);
    Ok(())
}

fn build_report(
    path: &Path,
    size_bytes: u64,
    cancel: &AtomicBool,
) -> Result<Option<AudioFileReportDto>, CommandError> {
    let Some(report) = audio_engine::analyze_audio_file(&path.to_string_lossy(), Some(cancel))
        .map_err(|e| CommandError::from(e).context("Audio analysis error"))?
    else {
        return Ok(None);
    };
    let measurements = report.measurements;
    let duration_ms = measurements.frames * 1000 / u64::from(measurements.sample_rate);
    let tagged = read_tags(path);
    let tag_gain_db = tagged.as_ref().and_then(tag_gain);
    let gain = GainSummary::new(
        measurements.loudness.integrated_lufs,
        measurements.true_peak.map(|peak| peak.level),
        tag_gain_db,
    );
    Ok(Some(AudioFileReportDto {
        file: file_facts(path, tagged.as_ref(), size_bytes, duration_ms),
        measurements,
        gain,
        spectrogram: report.spectrogram.into(),
    }))
}

/// `None` for containers lofty does not know, such as WebM.
fn read_tags(path: &Path) -> Option<TaggedFile> {
    Probe::open(path)
        .ok()?
        .options(ParseOptions::new().read_cover_art(false))
        .guess_file_type()
        .ok()?
        .read()
        .ok()
}

fn file_facts(
    path: &Path,
    tagged: Option<&TaggedFile>,
    size_bytes: u64,
    duration_ms: u64,
) -> AudioFileFacts {
    let (codec, lossless) = tagged
        .and_then(|file| codec_of(path, file.file_type()))
        .unwrap_or_else(|| (extension_label(path), None));
    let properties = tagged.map(AudioFile::properties);
    let average_kbps = (size_bytes * 8)
        .checked_div(duration_ms)
        .and_then(|kbps| u32::try_from(kbps).ok());
    AudioFileFacts {
        codec,
        lossless,
        bit_depth: properties
            .and_then(lofty::properties::FileProperties::bit_depth)
            .filter(|_| lossless == Some(true)),
        bitrate_kbps: properties
            .and_then(lofty::properties::FileProperties::audio_bitrate)
            .filter(|&kbps| kbps > 0)
            .or(average_kbps),
        size_bytes,
        duration_ms,
    }
}

/// Name of the codec and whether it is lossless.
fn codec_of(path: &Path, file_type: FileType) -> Option<(String, Option<bool>)> {
    let (codec, lossless) = match file_type {
        FileType::Flac => ("FLAC", Some(true)),
        FileType::Wav => ("WAV", Some(true)),
        FileType::Aiff => ("AIFF", Some(true)),
        FileType::Ape => ("APE", Some(true)),
        FileType::Mpeg => ("MP3", Some(false)),
        FileType::Aac => ("AAC", Some(false)),
        FileType::Opus => ("Opus", Some(false)),
        FileType::Vorbis => ("Vorbis", Some(false)),
        FileType::Speex => ("Speex", Some(false)),
        FileType::Mpc => ("Musepack", Some(false)),
        FileType::WavPack => ("WavPack", wavpack_lossless(path)),
        FileType::Mp4 => mp4_codec(path)?,
        _ => return None,
    };
    Some((codec.to_string(), lossless))
}

/// An `.m4a` holds AAC or lossless ALAC.
fn mp4_codec(path: &Path) -> Option<(&'static str, Option<bool>)> {
    let mut reader = BufReader::new(File::open(path).ok()?);
    let file = Mp4File::read_from(&mut reader, ParseOptions::new().read_tags(false)).ok()?;
    match file.properties().codec()? {
        Mp4Codec::ALAC => Some(("ALAC", Some(true))),
        Mp4Codec::FLAC => Some(("FLAC", Some(true))),
        Mp4Codec::AAC => Some(("AAC", Some(false))),
        Mp4Codec::MP3 => Some(("MP3", Some(false))),
        _ => None,
    }
}

/// WavPack has a lossy mode too.
fn wavpack_lossless(path: &Path) -> Option<bool> {
    let mut reader = BufReader::new(File::open(path).ok()?);
    let file = WavPackFile::read_from(&mut reader, ParseOptions::new().read_tags(false)).ok()?;
    Some(file.properties().is_lossless())
}

fn extension_label(path: &Path) -> String {
    path.extension()
        .map_or_default(|extension| extension.to_string_lossy().to_uppercase())
}

/// The gain in the file's own tag. The library's value can come from the app's own scan instead.
fn tag_gain(file: &TaggedFile) -> Option<f64> {
    file.tags()
        .iter()
        .find_map(|tag| tag.get_string(ItemKey::ReplayGainTrackGain))
        .and_then(parse_gain)
}

/// Reads `-7.30 dB`, with or without the unit.
pub fn parse_gain(text: &str) -> Option<f64> {
    let number = text.trim().trim_end_matches(['d', 'D', 'b', 'B']).trim();
    number.parse::<f64>().ok().filter(|gain| gain.is_finite())
}
