//! LRC text into timed lines, and the clean-up every timed source shares.

use super::words::split_words;
use super::{LyricLineDto, LyricWordDto};

/// Parses the contents of an LRC file or synced lyrics into a list of lines with milliseconds.
pub fn parse_lrc_content(content: &str) -> Vec<LyricLineDto> {
    let mut lines = Vec::new();
    let mut offset_ms = 0;

    for line in content.trim_start_matches('\u{feff}').lines() {
        // Standard LRC: [mm:ss.xx] Text
        let mut rest = line.trim();
        let mut timestamps = Vec::new();

        while rest.starts_with('[') {
            let Some(close_idx) = rest.find(']') else {
                break;
            };
            let tag = &rest[1..close_idx];
            if let Some(ms) = parse_timestamp_tag(tag) {
                timestamps.push(ms);
            } else if let Some(ms) = parse_offset_tag(tag) {
                offset_ms = ms;
            }
            rest = rest[close_idx + 1..].trim_start();
        }

        // A repeated line writes its word times for the first time it is sung.
        let Some(first) = timestamps.iter().copied().min() else {
            continue;
        };
        let (text, words) = split_words(rest, first);
        for ts in timestamps {
            let shift = |ms: u64| ms.saturating_add(ts - first);
            lines.push(LyricLineDto {
                time_ms: ts,
                text: text.clone(),
                words: words
                    .iter()
                    .map(|word| LyricWordDto {
                        time_ms: shift(word.time_ms),
                        end_ms: word.end_ms.map(shift),
                        text: word.text.clone(),
                    })
                    .collect(),
                ..Default::default()
            });
        }
    }

    // The offset may be written anywhere in the file, so it is applied at the end.
    if offset_ms != 0 {
        for line in &mut lines {
            move_earlier(line, offset_ms);
        }
    }
    finish_lines(lines)
}

/// `[offset:+500]`: the lyrics are shown this many milliseconds earlier (later if negative).
fn parse_offset_tag(tag: &str) -> Option<i64> {
    let (name, value) = tag.split_once(':')?;
    if !name.trim().eq_ignore_ascii_case("offset") {
        return None;
    }
    let limit = MAX_TIMESTAMP_MS as i64;
    value
        .trim()
        .parse()
        .ok()
        .map(|ms: i64| ms.clamp(-limit, limit))
}

fn move_earlier(line: &mut LyricLineDto, offset_ms: i64) {
    let shift = |ms: u64| ms.saturating_add_signed(-offset_ms);
    line.time_ms = shift(line.time_ms);
    for word in &mut line.words {
        word.time_ms = shift(word.time_ms);
        word.end_ms = word.end_ms.map(shift);
    }
}

/// Orders timed lines and folds the ones that are not lines of their own into their neighbour:
///
/// - an empty line marks where the singing before it stops,
/// - a second text with the same time is a translation of the first.
///
/// An end that is not before the next line says nothing, so it is dropped.
pub(super) fn finish_lines(mut raw: Vec<LyricLineDto>) -> Vec<LyricLineDto> {
    raw.sort_by_key(|l| l.time_ms);
    let mut lines: Vec<LyricLineDto> = Vec::with_capacity(raw.len());
    for line in raw {
        let Some(previous) = lines.last_mut() else {
            if !line.text.trim().is_empty() {
                lines.push(line);
            }
            continue;
        };
        if line.text.trim().is_empty() {
            if line.time_ms > previous.time_ms {
                previous.end_ms.get_or_insert(line.time_ms);
            }
        } else if line.time_ms == previous.time_ms {
            add_translation(previous, &line.text);
        } else {
            lines.push(line);
        }
    }

    for i in 0..lines.len() {
        let next_ms = lines.get(i + 1).map(|next| next.time_ms);
        let line = &mut lines[i];
        line.end_ms = line
            .end_ms
            .filter(|end| *end > line.time_ms && next_ms.is_none_or(|next| *end < next));
        let line_end = line.end_ms;
        if let Some(last) = line.words.last_mut()
            && last.end_ms.is_none()
        {
            last.end_ms = line_end.filter(|end| *end > last.time_ms);
        }
    }
    lines
}

fn add_translation(line: &mut LyricLineDto, text: &str) {
    if line.text == text {
        return;
    }
    match &mut line.translation {
        Some(existing) => {
            existing.push('\n');
            existing.push_str(text);
        }
        None => line.translation = Some(text.to_string()),
    }
}

/// Roles that name the makers of a song in lines like `作词 : …`, common in uploads from
/// Chinese services.
const CREDIT_ROLES: &[&str] = &[
    "作词",
    "作詞",
    "作曲",
    "编曲",
    "編曲",
    "词",
    "詞",
    "曲",
    "制作人",
    "製作人",
    "混音",
    "母带",
    "录音",
    "lyrics by",
    "composed by",
    "arranged by",
    "produced by",
    "written by",
];

/// Removes the credits written as sung lines before the first real line.
pub(super) fn drop_leading_credits(lines: &mut Vec<LyricLineDto>) {
    let is_credit = |line: &LyricLineDto| {
        line.text.split_once([':', '：']).is_some_and(|(role, _)| {
            let role = role.trim().to_lowercase();
            CREDIT_ROLES.contains(&role.as_str())
        })
    };
    let credits = lines.iter().take_while(|line| is_credit(line)).count();
    if credits < lines.len() {
        lines.drain(..credits);
    }
}

/// No song is longer than a day, so a later time is a damaged tag.
const MAX_TIMESTAMP_MS: u64 = 24 * 60 * 60 * 1_000;

pub(super) fn parse_timestamp_tag(tag: &str) -> Option<u64> {
    // Format mm:ss.xx or mm:ss.xxx or mm:ss:xx
    let parts: Vec<&str> = tag.split(':').collect();
    if parts.len() < 2 {
        return None;
    }

    let minutes: u64 = parts[0].parse().ok()?;
    let sec_parts: Vec<&str> = parts[1].split(&['.', ':'][..]).collect();

    let seconds: u64 = sec_parts[0].parse().ok()?;
    let millis: u64 = if sec_parts.len() > 1 {
        let frac_str = sec_parts[1];
        let digits: String = frac_str.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() == 1 {
            digits.parse::<u64>().ok()? * 100
        } else if digits.len() == 2 {
            digits.parse::<u64>().ok()? * 10
        } else if digits.len() >= 3 {
            digits[..3].parse::<u64>().ok()?
        } else {
            0
        }
    } else {
        0
    };

    minutes
        .checked_mul(60_000)?
        .checked_add(seconds.checked_mul(1_000)?)?
        .checked_add(millis)
        .filter(|ms| *ms <= MAX_TIMESTAMP_MS)
}
