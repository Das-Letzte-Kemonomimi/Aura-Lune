//! Title/artist normalisation helpers and lightweight URL percent-encoding.

/// Cleans an album title of extra noise (brackets, remaster notes, special editions, discs),
/// so music services (Deezer, Apple Music, MusicBrainz) can find the original release precisely.
pub fn clean_album_title(title: &str) -> String {
    // 1. Remove the contents of round (), square [] and curly {} brackets
    let mut cleaned = String::new();
    let mut depth = 0;
    for c in title.chars() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                if depth > 0 {
                    depth -= 1;
                }
            }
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

    let final_str = words.join(" ");

    if final_str.is_empty() {
        title.trim().to_string()
    } else {
        final_str
    }
}

/// Cleans an artist name of brackets, full-width notes, and quoted character-voice (`"cv. ..."`) noise.
pub fn clean_artist_name(artist: &str) -> String {
    let mut cleaned = String::new();
    let mut depth = 0usize;
    let mut in_cv_quote = false;
    let chars: Vec<char> = artist.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '(' | '[' | '{' | '（' | '【' => depth += 1,
            ')' | ']' | '}' | '）' | '】' => {
                depth = depth.saturating_sub(1);
            }
            '"' | '“' | '”' if depth == 0 => {
                if !in_cv_quote {
                    let rest: String = chars[i + 1..].iter().collect();
                    let lower = rest.trim_start().to_ascii_lowercase();
                    if lower.starts_with("cv.") || lower.starts_with("cv:") {
                        in_cv_quote = true;
                        i += 1;
                        continue;
                    }
                } else {
                    in_cv_quote = false;
                    i += 1;
                    continue;
                }
                cleaned.push(c);
            }
            _ if depth == 0 && !in_cv_quote => cleaned.push(c),
            _ => {}
        }
        i += 1;
    }

    // Also strip unquoted trailing `cv. ...` / `cv: ...` if present.
    let lower = cleaned.to_ascii_lowercase();
    for marker in [" cv. ", " cv: "] {
        if let Some(pos) = lower.find(marker) {
            cleaned.truncate(pos);
            break;
        }
    }

    let words: Vec<&str> = cleaned.split_whitespace().collect();
    let final_str = words.join(" ");
    if final_str.is_empty() {
        artist.trim().to_string()
    } else {
        final_str
    }
}

// Simple URL encoding without extra heavy dependencies
pub mod urlencoding {
    pub fn encode(s: &str) -> String {
        let mut encoded = String::with_capacity(s.len() * 2);
        for byte in s.bytes() {
            match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    encoded.push(byte as char);
                }
                b' ' => encoded.push_str("%20"),
                _ => {
                    encoded.push_str(&format!("%{:02X}", byte));
                }
            }
        }
        encoded
    }
}
