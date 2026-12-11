//! Word timing in "enhanced" LRC: `<mm:ss.xx>` tags inside a line, each starting the word after it.
//!
//! `[00:12.00] <00:12.00> When <00:12.50> the <00:13.00> night <00:14.00>`
//!
//! A tag with no word after it ends the word before it.

use crate::lyrics::{parse_timestamp_tag, LyricWordDto};

/// The line without its word tags, plus the timed words (none for an ordinary line).
///
/// The words' texts joined together give exactly the returned line. `line_ms` times any text
/// written before the first tag.
pub(crate) fn split_words(raw: &str, line_ms: u64) -> (String, Vec<LyricWordDto>) {
    // The text between tags, each with the time of the tag that precedes it.
    let mut pieces: Vec<(Option<u64>, String)> = Vec::new();
    let mut time = None;
    let mut piece = String::new();
    let mut rest = raw;
    while let Some(open) = rest.find('<') {
        let after = &rest[open + 1..];
        let tag = after
            .find('>')
            .and_then(|close| Some((parse_timestamp_tag(&after[..close])?, close)));
        match tag {
            Some((ms, close)) => {
                piece.push_str(&rest[..open]);
                pieces.push((time, std::mem::take(&mut piece)));
                time = Some(ms);
                rest = &after[close + 1..];
            }
            // An ordinary "<", as in "<3".
            None => {
                piece.push_str(&rest[..=open]);
                rest = after;
            }
        }
    }
    if time.is_none() {
        return (raw.to_string(), Vec::new());
    }
    piece.push_str(rest);
    pieces.push((time, piece));

    let mut words: Vec<LyricWordDto> = Vec::new();
    let mut space_pending = false;
    for (time, piece) in pieces {
        if let (Some(ms), Some(previous)) = (time, words.last_mut()) {
            previous.end_ms.get_or_insert(ms);
        }
        let text = piece.trim();
        if text.is_empty() {
            space_pending |= !piece.is_empty();
            continue;
        }
        // Syllables of one word are written without a space between them.
        if let Some(previous) = words.last_mut() {
            if space_pending || piece.starts_with(char::is_whitespace) {
                previous.text.push(' ');
            }
        }
        space_pending = piece.ends_with(char::is_whitespace);
        words.push(LyricWordDto {
            time_ms: time.unwrap_or(line_ms),
            end_ms: None,
            text: text.to_string(),
        });
    }

    let line = words.iter().map(|word| word.text.as_str()).collect();
    (line, words)
}
