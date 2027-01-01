//! Note transcription and export to MIDI.

use super::chroma::midi_to_hz;
use super::*;
use crate::AnalysisError;
use crate::fft::forward_f64;
use std::collections::BTreeMap;

/// Transcription algorithm version. Changing it invalidates stored results (the cache is versioned).
pub const TRANSCRIPTION_ANALYZER_VERSION: &str = "1.2.0-salience-f64";

const WINDOW_SIZE: usize = 2048;
const HOP_SIZE: usize = 1024;
/// E1 to C7.
const MIDI_RANGE: std::ops::RangeInclusive<u8> = 28..=96;
/// A quieter frame ends every note.
const MIN_RMS: f64 = 0.005;

/// Start time (ms) of the frame with the given index, computed in `f64` (no accumulated truncated step).
fn frame_to_ms(frame: u64, hop_ms: f64) -> u64 {
    (frame as f64 * hop_ms).round() as u64
}

/// Converts a MIDI note number (0 .. 127) to a readable pitch name (e.g. 60 -> "C4", 69 -> "A4").
pub fn midi_pitch_to_name(pitch: u8) -> String {
    let note = CHROMATIC_NOTES[(pitch % 12) as usize];
    let octave = (pitch / 12) as i32 - 1;
    format!("{note}{octave}")
}

/// A note that still sounds.
struct ActiveNote {
    pitch: u8,
    start_frame: u64,
    last_frame: u64,
    max_energy: f64,
}

impl ActiveNote {
    /// `None` for a note of a single frame, which is taken for noise.
    fn finish(self, hop_ms: f64, stem: Option<&str>) -> Option<DetectedNote> {
        let frames = self.last_frame - self.start_frame;
        (frames > 0).then(|| DetectedNote {
            onset_ms: frame_to_ms(self.start_frame, hop_ms),
            duration_ms: frame_to_ms(frames + 1, hop_ms).max(50),
            midi_pitch: self.pitch,
            pitch_name: midi_pitch_to_name(self.pitch),
            cents_offset: 0,
            velocity: (self.max_energy.sqrt() * 100.0).clamp(40.0, 127.0) as u8,
            stem: stem.map(str::to_string),
        })
    }
}

/// Detects notes in a PCM sample buffer (spectral peak tracking with pitch salience).
pub fn detect_notes_from_samples(
    samples: &[f32],
    sample_rate: f64,
    stem_name: Option<&str>,
) -> Vec<DetectedNote> {
    if sample_rate < 8000.0 {
        return Vec::new();
    }
    // Fractional frame step (ms): truncating to an integer (46.44 → 46) moved notes ~1% earlier.
    let hop_ms = HOP_SIZE as f64 / sample_rate * 1000.0;
    let num_frames = samples.len().saturating_sub(WINDOW_SIZE) / HOP_SIZE;

    // The FFT bin of every pitch (≈10.8 Hz bins at 22.05 kHz, so low notes share some).
    let pitch_bins: Vec<Option<usize>> = MIDI_RANGE
        .map(|pitch| {
            let bin = (WINDOW_SIZE as f64 * midi_to_hz(f64::from(pitch)) / sample_rate).round();
            (bin >= 1.0 && bin < (WINDOW_SIZE / 2) as f64).then_some(bin as usize)
        })
        .collect();

    let mut active: Vec<ActiveNote> = Vec::new();
    let mut finished: Vec<DetectedNote> = Vec::new();
    let mut fft = forward_f64(WINDOW_SIZE);
    // No window function: the energies are those of the plain frame.
    let rectangle = vec![1.0f32; WINDOW_SIZE];
    let mut energies = vec![0.0f64; pitch_bins.len()];

    let frames = samples.windows(WINDOW_SIZE).step_by(HOP_SIZE);
    for (frame, samples) in (0..num_frames as u64).zip(frames) {
        let power: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
        if (power / WINDOW_SIZE as f64).sqrt() < MIN_RMS {
            finished.extend(active.drain(..).filter_map(|n| n.finish(hop_ms, stem_name)));
            continue;
        }

        fft.load_windowed(samples, &rectangle);
        fft.run();
        for (energy, bin) in energies.iter_mut().zip(&pitch_bins) {
            *energy = bin.map_or(0.0, |b| fft.buffer[b].norm_sqr());
        }
        let threshold = (energies.iter().copied().fold(0.0, f64::max) * 0.25).max(1e-4);

        for (i, (pitch, &energy)) in MIDI_RANGE.zip(&energies).enumerate() {
            let is_peak = energy >= threshold
                && (i == 0 || energy >= energies[i - 1])
                && energies.get(i + 1).is_none_or(|&next| energy >= next);
            if !is_peak {
                continue;
            }
            if let Some(note) = active.iter_mut().find(|n| n.pitch == pitch) {
                note.last_frame = frame;
                note.max_energy = note.max_energy.max(energy);
            } else {
                active.push(ActiveNote {
                    pitch,
                    start_frame: frame,
                    last_frame: frame,
                    max_energy: energy,
                });
            }
        }
        let ended = active.extract_if(.., |n| n.last_frame != frame);
        finished.extend(ended.filter_map(|n| n.finish(hop_ms, stem_name)));
    }

    finished.extend(
        active
            .into_iter()
            .filter_map(|n| n.finish(hop_ms, stem_name)),
    );
    finished.sort_by_key(|n| n.onset_ms);
    finished
}

/// Ticks per quarter note of the exported MIDI files.
const TICKS_PER_QUARTER: u16 = 480;

/// Exports the detected notes to a standard MIDI file (.mid, SMF Type 0/1), one track per stem.
pub fn export_transcription_to_midi(notes: &[DetectedNote], bpm: f64) -> Vec<u8> {
    let bpm = if (20.0..=400.0).contains(&bpm) {
        bpm
    } else {
        120.0
    };

    let mut stems: BTreeMap<&str, Vec<&DetectedNote>> = BTreeMap::new();
    for note in notes {
        let stem = note.stem.as_deref().unwrap_or("main");
        stems.entry(stem).or_default().push(note);
    }
    let mut tracks: Vec<Vec<u8>> = stems
        .iter()
        .map(|(stem, notes)| midi_track(stem, notes, bpm))
        .collect();
    if tracks.is_empty() {
        tracks.push(END_OF_TRACK.to_vec());
    }

    let format = u16::from(tracks.len() > 1);
    let header = [format, tracks.len() as u16, TICKS_PER_QUARTER].map(u16::to_be_bytes);
    let mut file = Vec::new();
    write_midi_chunk(*b"MThd", header.as_flattened(), &mut file);
    for track in &tracks {
        write_midi_chunk(*b"MTrk", track, &mut file);
    }
    file
}

fn write_midi_chunk(kind: [u8; 4], data: &[u8], out: &mut Vec<u8>) {
    out.extend(kind);
    out.extend((data.len() as u32).to_be_bytes());
    out.extend(data);
}

/// Delta time 0 and the End of Track meta event.
const END_OF_TRACK: [u8; 4] = [0x00, 0xFF, 0x2F, 0x00];

fn midi_track(name: &str, notes: &[&DetectedNote], bpm: f64) -> Vec<u8> {
    let ticks = |ms: u64| (ms as f64 * bpm * f64::from(TICKS_PER_QUARTER) / 60000.0).round();
    let mut events: Vec<(u32, [u8; 3])> = Vec::with_capacity(notes.len() * 2);
    for note in notes {
        let on = ticks(note.onset_ms) as u32;
        let off = on.saturating_add(ticks(note.duration_ms).max(1.0) as u32);
        events.push((on, [0x90, note.midi_pitch, note.velocity.clamp(1, 127)]));
        events.push((off, [0x80, note.midi_pitch, 0]));
    }
    // At the same tick a note ends (0x80) before the next one starts (0x90).
    events.sort_by_key(|&(tick, [status, ..])| (tick, status));

    let mut track = vec![0x00, 0xFF, 0x03];
    write_midi_vlq(name.len() as u32, &mut track);
    track.extend(name.as_bytes());
    // Tempo in microseconds per quarter note, three bytes.
    let tempo = (60_000_000.0 / bpm).round() as u32;
    track.extend([0x00, 0xFF, 0x51, 0x03]);
    track.extend(&tempo.to_be_bytes()[1..]);

    let mut last_tick = 0u32;
    for (tick, event) in events {
        write_midi_vlq(tick - last_tick, &mut track);
        track.extend(event);
        last_tick = tick;
    }
    track.extend(END_OF_TRACK);
    track
}

/// Writes a variable-length quantity: seven bits per byte, the high bit set on all but the last.
fn write_midi_vlq(value: u32, out: &mut Vec<u8>) {
    for shift in [28, 21, 14, 7] {
        if value >> shift != 0 {
            out.push((value >> shift) as u8 & 0x7F | 0x80);
        }
    }
    out.push(value as u8 & 0x7F);
}

/// Runs a full note transcription of the given track.
pub fn analyze_track_transcription(
    uri_or_path: &str,
    track_id: i64,
) -> Result<TrackTranscriptionData, AnalysisError> {
    // The result is cached, so running out of time is an error, not a shorter transcription.
    let samples = decode_complete_for_analysis(uri_or_path, 300.0)?;
    let sample_rate = f64::from(ANALYSIS_SAMPLE_RATE);
    Ok(TrackTranscriptionData {
        track_id,
        file_hash: file_hash(uri_or_path, track_id),
        notes: detect_notes_from_samples(&samples, sample_rate, None),
        bpm: detect_bpm_from_samples(&samples, sample_rate),
        analyzer_version: TRANSCRIPTION_ANALYZER_VERSION.to_string(),
    })
}
