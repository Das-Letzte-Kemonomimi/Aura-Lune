//! Title/artist normalisation helpers and lightweight URL percent-encoding.

/// Cleans an album title of extra noise (brackets, remaster notes, special editions, discs),
/// so music services (Deezer, Apple Music, MusicBrainz) can find the original release precisely.
pub fn clean_album_title(title: &str) -> String {
    // 1. Remove the contents of round (), square [] and curly {} brackets
    let mut cleaned = String::new();
    let mut depth = 0_usize;
    for c in title.chars() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth = depth.saturating_sub(1),
            _ if depth == 0 => cleaned.push(c),
            _ => {}
        }
    }

    // 2. Remove common noise keywords in case they were not in brackets. Matching is by
    //    whole words (case-insensitive): "Ghost" and "Lost" do not lose "ost",
    //    and characters whose lowercase form has a different length (e.g. "İ") do not break the indexes.
    const NOISE_PATTERNS: &[&[&str]] = &[
        &["remastered"],
        &["remaster"],
        &["deluxe", "edition"],
        &["deluxe"],
        &["special", "edition"],
        &["anniversary", "edition"],
        &["expanded", "edition"],
        &["bonus", "tracks"],
        &["bonus", "track"],
        &["original", "soundtrack"],
        &["soundtrack"],
        &["ost"],
        &["disc", "1"],
        &["disc", "2"],
        &["disc", "3"],
        &["cd", "1"],
        &["cd", "2"],
        &["cd", "3"],
        &["cd1"],
        &["cd2"],
    ];

    let mut words: Vec<&str> = cleaned.split_whitespace().collect();
    let normalized = |w: &str| {
        w.trim_matches(|c: char| !c.is_alphanumeric())
            .to_lowercase()
    };
    for pat in NOISE_PATTERNS {
        let mut i = 0;
        while i + pat.len() <= words.len() {
            let matches = words[i..i + pat.len()]
                .iter()
                .zip(pat.iter())
                .all(|(w, p)| normalized(w) == *p);
            if matches {
                words.drain(i..i + pat.len());
            } else {
                i += 1;
            }
        }
    }

    words_or(&words.join(" "), title)
}

/// Cleans an artist name of brackets, full-width notes, and quoted character-voice (`"cv. ..."`) noise.
pub fn clean_artist_name(artist: &str) -> String {
    let mut cleaned = String::new();
    let mut depth = 0usize;
    let mut in_cv_quote = false;
    for (i, c) in artist.char_indices() {
        match c {
            '(' | '[' | '{' | '（' | '【' => depth += 1,
            ')' | ']' | '}' | '）' | '】' => depth = depth.saturating_sub(1),
            _ if depth > 0 => {}
            '"' | '“' | '”' if in_cv_quote => in_cv_quote = false,
            '"' | '“' | '”' => {
                let quoted = artist[i + c.len_utf8()..].trim_start().to_ascii_lowercase();
                in_cv_quote = quoted.starts_with("cv.") || quoted.starts_with("cv:");
                if !in_cv_quote {
                    cleaned.push(c);
                }
            }
            _ if in_cv_quote => {}
            _ => cleaned.push(c),
        }
    }

    // Also strip unquoted trailing `cv. ...` / `cv: ...` if present.
    let lower = cleaned.to_ascii_lowercase();
    if let Some(pos) = lower.find(" cv. ").or_else(|| lower.find(" cv: ")) {
        cleaned.truncate(pos);
    }
    words_or(&cleaned, artist)
}

/// `cleaned` with single spaces, or all of `original` when nothing is left.
fn words_or(cleaned: &str, original: &str) -> String {
    let words: Vec<&str> = cleaned.split_whitespace().collect();
    if words.is_empty() {
        original.trim().to_string()
    } else {
        words.join(" ")
    }
}

// Simple URL encoding without extra heavy dependencies
pub mod urlencoding {
    pub use domain::percent::encode;
}
