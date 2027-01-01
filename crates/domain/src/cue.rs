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

/// A `TRACK` whose lines are still being read.
struct OpenTrack {
    number: u32,
    title: Option<String>,
    performer: Option<String>,
    /// Where the track starts, and in which `FILE`.
    start: Option<(u64, String)>,
}

impl CueSheet {
    /// Parses the contents of a `.cue` file.
    pub fn parse(content: &str) -> Result<Self, DomainError> {
        let mut sheet = Self {
            file_path: String::new(),
            album_title: None,
            album_artist: None,
            genre: None,
            date: None,
            tracks: Vec::new(),
        };
        let mut open: Option<OpenTrack> = None;

        for line in content.lines() {
            let (command, rest) = split_first_word(line);
            match command.to_uppercase().as_str() {
                "REM" => {
                    let (kind, value) = split_first_word(rest);
                    let field = match kind.to_uppercase().as_str() {
                        "GENRE" => &mut sheet.genre,
                        "DATE" | "YEAR" => &mut sheet.date,
                        _ => continue,
                    };
                    if !value.is_empty() {
                        *field = Some(unquoted(value));
                    }
                }
                "PERFORMER" => {
                    let field = match &mut open {
                        Some(track) => &mut track.performer,
                        None => &mut sheet.album_artist,
                    };
                    *field = Some(unquoted(rest));
                }
                "TITLE" => {
                    let field = match &mut open {
                        Some(track) => &mut track.title,
                        None => &mut sheet.album_title,
                    };
                    *field = Some(unquoted(rest));
                }
                "FILE" => sheet.file_path = file_target(rest),
                "TRACK" => {
                    sheet.finish(open.take());
                    open = split_first_word(rest)
                        .0
                        .parse()
                        .ok()
                        .map(|number| OpenTrack {
                            number,
                            title: None,
                            performer: None,
                            start: None,
                        });
                }
                "INDEX" => {
                    let (index, time) = split_first_word(rest);
                    let Some(track) = &mut open else { continue };
                    // INDEX 01 is where the track starts; the gap before it (INDEX 00) can sit at
                    // the end of the previous file.
                    if (index == "01" || (index == "00" && track.start.is_none()))
                        && let Some(ms) = parse_cue_timestamp(split_first_word(time).0)
                    {
                        track.start = Some((ms, sheet.file_path.clone()));
                    }
                }
                _ => {}
            }
        }
        sheet.finish(open);

        if sheet.tracks.is_empty() {
            return Err(DomainError::Parse(
                "No valid TRACK entries found in the CUE file".to_string(),
            ));
        }

        // Some sheets name their file after the tracks.
        for track in &mut sheet.tracks {
            if track.audio_file.is_empty() {
                track.audio_file.clone_from(&sheet.file_path);
            }
        }
        // A track ends where the next one of the same file starts.
        for i in 1..sheet.tracks.len() {
            let [track, next] = &mut sheet.tracks[i - 1..=i] else {
                continue;
            };
            if next.audio_file == track.audio_file
                && let Some(duration) = next.start_offset_ms.checked_sub(track.start_offset_ms)
            {
                track.duration_ms = Some(duration);
                track.end_offset_ms = Some(next.start_offset_ms);
            }
        }
        Ok(sheet)
    }

    /// Adds a track whose lines have all been read. One without a start is dropped.
    fn finish(&mut self, track: Option<OpenTrack>) {
        let Some(OpenTrack {
            number,
            title,
            performer,
            start: Some((start_offset_ms, audio_file)),
        }) = track
        else {
            return;
        };
        self.tracks.push(CueTrack {
            number,
            title: title.unwrap_or_else(|| format!("Track {number:02}")),
            performer: performer.or_else(|| self.album_artist.clone()),
            audio_file,
            start_offset_ms,
            end_offset_ms: None,
            duration_ms: None,
        });
    }
}

/// The first word of a line and the trimmed text after it.
fn split_first_word(line: &str) -> (&str, &str) {
    let line = line.trim();
    line.split_once(char::is_whitespace)
        .map_or((line, ""), |(word, rest)| (word, rest.trim_start()))
}

fn unquoted(text: &str) -> String {
    text.strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
        .unwrap_or(text)
        .to_string()
}

/// The name in `"My Album.flac" WAVE`: the quoted part, or else the first word.
fn file_target(text: &str) -> String {
    let quoted = text
        .split_once('"')
        .and_then(|(_, rest)| rest.split_once('"'));
    quoted
        .map_or_else(|| split_first_word(text).0, |(name, _)| name)
        .to_string()
}

/// Converts a CUE MM:SS:FF timestamp to milliseconds.
/// 1 second = 75 frames (CD audio standard).
fn parse_cue_timestamp(ts: &str) -> Option<u64> {
    let parts: Vec<u32> = ts
        .split(':')
        .map(|part| part.parse().ok())
        .collect::<Option<_>>()?;
    let &[minutes, seconds, frames] = parts.as_slice() else {
        return None;
    };
    let (minutes, seconds, frames) = (u64::from(minutes), u64::from(seconds), u64::from(frames));
    Some((minutes * 60 + seconds) * 1000 + frames * 1000 / 75)
}
