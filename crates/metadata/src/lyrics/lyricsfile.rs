//! Lyricsfile: the YAML document LRCLIB stores for each song, the only place with its word times.
//! Format: <https://lrclib.net/lyricsfile>.

use super::lrc::finish_lines;
use super::{LyricLineDto, LyricWordDto};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Document {
    #[serde(default)]
    metadata: Metadata,
    #[serde(default)]
    lines: Option<Vec<Line>>,
}

#[derive(Debug, Default, Deserialize)]
struct Metadata {
    #[serde(default)]
    language: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Line {
    #[serde(default)]
    text: Option<String>,
    start_ms: Option<u64>,
    end_ms: Option<u64>,
    #[serde(default)]
    words: Option<Vec<Word>>,
}

#[derive(Debug, Deserialize)]
struct Word {
    text: String,
    start_ms: u64,
    end_ms: Option<u64>,
}

pub(super) struct Lyricsfile {
    pub language: Option<String>,
    /// Empty when the lyrics are not timed.
    pub lines: Vec<LyricLineDto>,
}

/// Reads a Lyricsfile. `None` when it is not valid.
pub(super) fn parse_lyricsfile(yaml: &str) -> Option<Lyricsfile> {
    let document: Document = serde_saphyr::from_str(yaml)
        .inspect_err(|_| tracing::debug!("Unreadable Lyricsfile"))
        .ok()?;
    let lines: Option<Vec<LyricLineDto>> = document
        .lines
        .unwrap_or_default()
        .into_iter()
        .map(|line| {
            let time_ms = line.start_ms?;
            let text = line.text.unwrap_or_default().trim().to_string();
            Some(LyricLineDto {
                time_ms,
                end_ms: line.end_ms,
                words: timed_words(&text, time_ms, line.words.unwrap_or_default()),
                text,
                translation: None,
            })
        })
        .collect();
    Some(Lyricsfile {
        language: document.metadata.language.filter(|code| is_language(code)),
        // One line without a time means the others cannot be followed either.
        lines: finish_lines(lines.unwrap_or_default()),
    })
}

fn is_language(code: &str) -> bool {
    (2..=12).contains(&code.len())
        && code
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

/// The words as slices of `text`, so that joined together they give exactly the line. None when
/// they do not match it, run backwards, or are one word that only repeats the line's own time.
fn timed_words(text: &str, line_ms: u64, words: Vec<Word>) -> Vec<LyricWordDto> {
    let words: Vec<Word> = words
        .into_iter()
        .filter(|word| !word.text.trim().is_empty())
        .collect();
    if matches!(words.as_slice(), [only] if only.start_ms == line_ms) {
        return Vec::new();
    }
    if !words.is_sorted_by_key(|word| word.start_ms) {
        return Vec::new();
    }

    let mut starts = Vec::with_capacity(words.len() + 1);
    let mut cursor = 0;
    for word in &words {
        let rest = &text[cursor..];
        let start = cursor + (rest.len() - rest.trim_start().len());
        let spelling = word.text.trim();
        if !text[start..].starts_with(spelling) {
            return Vec::new();
        }
        starts.push(start);
        cursor = start + spelling.len();
    }
    if !text[cursor..].trim().is_empty() {
        return Vec::new();
    }
    starts.push(text.len());

    words
        .iter()
        .zip(starts.windows(2))
        .map(|(word, span)| LyricWordDto {
            time_ms: word.start_ms,
            end_ms: word.end_ms.filter(|end| *end > word.start_ms),
            text: text[span[0]..span[1]].to_string(),
        })
        .collect()
}
