use crate::DomainError;
use serde::{Deserialize, Serialize};

/// A single track in a CUE sheet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CueTrack {
    pub number: u32,
    pub title: String,
    pub performer: Option<String>,
    /// The `FILE` this track plays from, as the sheet names it.
    pub audio_file: String,
    /// Offsets count from the start of `audio_file`.
    pub start_offset_ms: u64,
    pub end_offset_ms: Option<u64>,
    pub duration_ms: Option<u64>,
}

/// A whole CUE sheet (.cue).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CueSheet {
    /// The last `FILE` of the sheet. Sheets with several files name one on each track.
    pub file_path: String,
    pub album_title: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub date: Option<String>,
    pub tracks: Vec<CueTrack>,
}

impl CueSheet {
    /// Parses the contents of a `.cue` file.
    pub fn parse(content: &str) -> Result<Self, DomainError> {
        let mut album_title = None;
        let mut album_artist = None;
        let mut genre = None;
        let mut date = None;
        let mut audio_file = String::new();

        let mut tracks: Vec<CueTrack> = Vec::new();
        let mut current_track_num: Option<u32> = None;
        let mut current_title: Option<String> = None;
        let mut current_performer: Option<String> = None;
        let mut current_start_ms: Option<u64> = None;
        let mut current_file = String::new();

        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }

            let parts: Vec<&str> = trimmed.split_whitespace().collect();
            if parts.is_empty() {
                continue;
            }

            let cmd = parts[0].to_uppercase();

            if cmd == "REM" && parts.len() >= 3 {
                let rem_type = parts[1].to_uppercase();
                let after_rem = rest_after_first_token(trimmed);
                let rem_val = clean_quotes(rest_after_first_token(after_rem));
                if rem_type == "GENRE" {
                    genre = Some(rem_val);
                } else if rem_type == "DATE" || rem_type == "YEAR" {
                    date = Some(rem_val);
                }
            } else if cmd == "PERFORMER" {
                let val = extract_quoted_or_rest(trimmed);
                if current_track_num.is_some() {
                    current_performer = Some(val);
                } else {
                    album_artist = Some(val);
                }
            } else if cmd == "TITLE" {
                let val = extract_quoted_or_rest(trimmed);
                if current_track_num.is_some() {
                    current_title = Some(val);
                } else {
                    album_title = Some(val);
                }
            } else if cmd == "FILE" {
                audio_file = extract_file_target(trimmed);
            } else if cmd == "TRACK" && parts.len() >= 2 {
                // Store the previous track, if any
                if let (Some(num), Some(start_ms)) = (current_track_num, current_start_ms) {
                    tracks.push(CueTrack {
                        number: num,
                        title: current_title
                            .take()
                            .unwrap_or_else(|| format!("Track {num:02}")),
                        performer: current_performer.take().or_else(|| album_artist.clone()),
                        audio_file: std::mem::take(&mut current_file),
                        start_offset_ms: start_ms,
                        end_offset_ms: None,
                        duration_ms: None,
                    });
                }

                current_track_num = parts[1].parse::<u32>().ok();
                current_title = None;
                current_performer = None;
                current_start_ms = None;
            } else if cmd == "INDEX" && parts.len() >= 3 {
                let index_num = parts[1];
                let time_str = parts[2];
                // We want INDEX 01 as the track's start point
                if (index_num == "01" || (index_num == "00" && current_start_ms.is_none()))
                    && let Some(ms) = parse_cue_timestamp(time_str)
                {
                    current_start_ms = Some(ms);
                    // The gap (INDEX 00) can sit at the end of the previous file.
                    current_file.clone_from(&audio_file);
                }
            }
        }

        // Add the last track
        if let (Some(num), Some(start_ms)) = (current_track_num, current_start_ms) {
            tracks.push(CueTrack {
                number: num,
                title: current_title
                    .take()
                    .unwrap_or_else(|| format!("Track {num:02}")),
                performer: current_performer.take().or_else(|| album_artist.clone()),
                audio_file: current_file,
                start_offset_ms: start_ms,
                end_offset_ms: None,
                duration_ms: None,
            });
        }

        if tracks.is_empty() {
            return Err(DomainError::Parse(
                "No valid TRACK entries found in the CUE file".to_string(),
            ));
        }

        // Some sheets name their file after the tracks
        for track in &mut tracks {
            if track.audio_file.is_empty() {
                track.audio_file.clone_from(&audio_file);
            }
        }

        // Compute the duration of the inner tracks (next track's start in the same file minus the current start)
        for i in 0..tracks.len() {
            if i + 1 < tracks.len() && tracks[i + 1].audio_file == tracks[i].audio_file {
                let next_start = tracks[i + 1].start_offset_ms;
                let cur_start = tracks[i].start_offset_ms;
                if next_start >= cur_start {
                    let dur = next_start - cur_start;
                    tracks[i].duration_ms = Some(dur);
                    tracks[i].end_offset_ms = Some(next_start);
                }
            }
        }

        Ok(CueSheet {
            file_path: audio_file,
            album_title,
            album_artist,
            genre,
            date,
            tracks,
        })
    }
}

fn clean_quotes(s: &str) -> String {
    let t = s.trim();
    if t.starts_with('"') && t.ends_with('"') && t.len() >= 2 {
        t[1..t.len() - 1].to_string()
    } else {
        t.to_string()
    }
}

fn rest_after_first_token(line: &str) -> &str {
    let trimmed = line.trim_start();
    match trimmed.find(char::is_whitespace) {
        Some(idx) => trimmed[idx..].trim(),
        None => "",
    }
}

fn extract_quoted_or_rest(line: &str) -> String {
    clean_quotes(rest_after_first_token(line))
}

fn extract_file_target(line: &str) -> String {
    let after = rest_after_first_token(line);
    if let Some(start_idx) = after.find('"')
        && let Some(end_idx) = after[start_idx + 1..].find('"')
    {
        return after[start_idx + 1..start_idx + 1 + end_idx].to_string();
    }
    // Fallback: the first word
    after.split_whitespace().next().unwrap_or("").to_string()
}

/// Converts a CUE MM:SS:FF timestamp to milliseconds.
/// 1 second = 75 frames (CD audio standard).
fn parse_cue_timestamp(ts: &str) -> Option<u64> {
    let parts: Vec<&str> = ts.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let minutes: u64 = parts[0].parse().ok()?;
    let seconds: u64 = parts[1].parse().ok()?;
    let frames: u64 = parts[2].parse().ok()?;

    let total_ms = (minutes * 60 + seconds) * 1000 + (frames * 1000) / 75;
    Some(total_ms)
}
