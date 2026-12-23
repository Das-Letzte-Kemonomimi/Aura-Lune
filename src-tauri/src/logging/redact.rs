//! Removes secrets and home directory names from text that leaves the machine.

const SECRET_KEYS: &[&str] = &[
    "access_token",
    "refresh_token",
    "session_key",
    "client_secret",
    "api_key",
    "apikey",
    "password",
    "passwd",
    "secret",
    "token",
];

const HEADER_SECRET_NAMES: &[&str] = &["authorization", "set-cookie", "cookie"];

/// Redacts common secret values, auth/cookie headers, and OS home directory usernames.
pub fn sanitize_log_text(input: &str) -> String {
    let mut text = mask_actual_home_dir(input);
    text = mask_generic_home_paths(&text);
    text = redact_bearer_tokens(&text);
    text = redact_header_values(&text);
    redact_secret_kv_pairs(&text)
}

fn mask_actual_home_dir(input: &str) -> String {
    let Some(home) = crate::platform::paths::home_dir() else {
        return input.to_string();
    };
    let home_str = home.to_string_lossy();
    let trimmed = home_str.trim_end_matches(['/', '\\']);
    if trimmed.is_empty() {
        return input.to_string();
    }
    let mut out = input.to_string();
    if trimmed.contains('\\') || (trimmed.len() >= 3 && trimmed.as_bytes()[1] == b':') {
        let drive = &trimmed[..2];
        let win_replacement = format!(r"{drive}\Users\<USER>");
        let slash_home = trimmed.replace('\\', "/");
        let slash_replacement = format!("{drive}/Users/<USER>");
        out = replace_ascii_case_insensitive(&out, trimmed, &win_replacement);
        out = replace_ascii_case_insensitive(&out, &slash_home, &slash_replacement);
    } else if trimmed.starts_with("/Users/") {
        out = out.replace(trimmed, "/Users/<USER>");
    } else {
        out = out.replace(trimmed, "/home/<USER>");
    }
    out
}

fn mask_generic_home_paths(input: &str) -> String {
    let mut out = input.to_string();
    for (prefix, end_chars) in [
        (
            "/home/",
            &[
                '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
        (
            "/Users/",
            &[
                '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
        (
            r":\Users\",
            &[
                '\\', '/', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
        (
            ":/Users/",
            &[
                '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
            ][..],
        ),
    ] {
        out = mask_path_segment_after(&out, prefix, end_chars, "<USER>");
    }
    out
}

fn mask_path_segment_after(
    input: &str,
    prefix: &str,
    terminators: &[char],
    replacement: &str,
) -> String {
    let lower = input.to_ascii_lowercase();
    let lower_prefix = prefix.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while let Some(rel) = lower[cursor..].find(&lower_prefix) {
        let start = cursor + rel;
        let seg_start = start + prefix.len();
        out.push_str(&input[cursor..seg_start]);
        let seg_end = input[seg_start..]
            .find(|c: char| terminators.contains(&c))
            .map(|rel_end| seg_start + rel_end)
            .unwrap_or(input.len());
        let segment = &input[seg_start..seg_end];
        if !segment.is_empty() && segment != replacement {
            out.push_str(replacement);
        } else {
            out.push_str(segment);
        }
        cursor = seg_end;
    }
    out.push_str(&input[cursor..]);
    out
}

fn replace_ascii_case_insensitive(input: &str, needle: &str, replacement: &str) -> String {
    if needle.is_empty() {
        return input.to_string();
    }
    let lower_input = input.to_ascii_lowercase();
    let lower_needle = needle.to_ascii_lowercase();
    if lower_input.len() != input.len() {
        return input.replace(needle, replacement);
    }
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;
    while let Some(rel) = lower_input[cursor..].find(&lower_needle) {
        let start = cursor + rel;
        out.push_str(&input[cursor..start]);
        out.push_str(replacement);
        cursor = start + lower_needle.len();
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_bearer_tokens(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    if lower.len() != input.len() {
        return input.to_string();
    }
    let needle = "bearer ";
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while let Some(rel) = lower[cursor..].find(needle) {
        let start = cursor + rel;
        let val_start = start + needle.len();
        let prev_ok = start == 0 || !input.as_bytes()[start - 1].is_ascii_alphanumeric();
        if !prev_ok {
            out.push_str(&input[cursor..val_start]);
            cursor = val_start;
            continue;
        }
        out.push_str(&input[cursor..val_start]);
        let val_end = input[val_start..]
            .find([' ', '\t', '\n', '\r', '"', '\'', ',', ';', '}'])
            .map(|r| val_start + r)
            .unwrap_or(input.len());
        if val_end > val_start {
            out.push_str("[REDACTED]");
        }
        cursor = val_end;
    }
    out.push_str(&input[cursor..]);
    out
}

fn redact_header_values(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut first = true;
    for line in input.split('\n') {
        if !first {
            out.push('\n');
        }
        first = false;
        let mut redacted_line = line.to_string();
        for header in HEADER_SECRET_NAMES {
            redacted_line = redact_header_on_line(&redacted_line, header);
        }
        out.push_str(&redacted_line);
    }
    out
}

fn redact_header_on_line(line: &str, header_name: &str) -> String {
    let lower = line.to_ascii_lowercase();
    if lower.len() != line.len() {
        return line.to_string();
    }
    let needle = format!("{header_name}:");
    let mut out = String::with_capacity(line.len());
    let mut cursor = 0usize;

    while let Some(rel) = lower[cursor..].find(&needle) {
        let start = cursor + rel;
        let prev_ok = start == 0
            || !matches!(line.as_bytes()[start - 1], b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_');
        let colon_end = start + needle.len();
        if !prev_ok {
            out.push_str(&line[cursor..colon_end]);
            cursor = colon_end;
            continue;
        }
        out.push_str(&line[cursor..colon_end]);
        let mut val_start = colon_end;
        while val_start < line.len() && line.as_bytes()[val_start] == b' ' {
            out.push(' ');
            val_start += 1;
        }
        let val_end = line[val_start..]
            .find(['\r', '\n'])
            .map(|r| val_start + r)
            .unwrap_or(line.len());
        if val_end > val_start {
            out.push_str("[REDACTED]");
        }
        cursor = val_end;
    }
    out.push_str(&line[cursor..]);
    out
}

fn redact_secret_kv_pairs(input: &str) -> String {
    let bytes = input.as_bytes();
    let lower = input.to_ascii_lowercase();
    if lower.len() != input.len() {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;

    while cursor < input.len() {
        let mut matched: Option<(usize, usize)> = None;
        for key in SECRET_KEYS {
            if let Some(rel) = lower[cursor..].find(key) {
                let start = cursor + rel;
                let end = start + key.len();
                let prev_ok = start == 0
                    || !matches!(bytes[start - 1], b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'_');
                let mut pos = end;
                if prev_ok && pos < bytes.len() && matches!(bytes[pos], b'"' | b'\'') {
                    pos += 1;
                }
                while pos < bytes.len() && bytes[pos] == b' ' {
                    pos += 1;
                }
                if prev_ok && pos < bytes.len() && matches!(bytes[pos], b'=' | b':') {
                    let candidate = (start, pos + 1);
                    if matched.is_none_or(|best| candidate.0 < best.0) {
                        matched = Some(candidate);
                    }
                }
            }
        }

        let Some((_key_start, sep_end)) = matched else {
            out.push_str(&input[cursor..]);
            break;
        };

        out.push_str(&input[cursor..sep_end]);
        let mut val_start = sep_end;
        while val_start < bytes.len() && bytes[val_start] == b' ' {
            out.push(' ');
            val_start += 1;
        }
        let quote = if val_start < bytes.len() && matches!(bytes[val_start], b'"' | b'\'') {
            let q = bytes[val_start] as char;
            out.push(q);
            val_start += 1;
            Some(q)
        } else {
            None
        };
        let val_end = if let Some(q) = quote {
            input[val_start..]
                .find(q)
                .map(|r| val_start + r)
                .unwrap_or(input.len())
        } else {
            input[val_start..]
                .find([' ', '\t', '\n', '\r', '&', ',', '}', ']', ';', ')'])
                .map(|r| val_start + r)
                .unwrap_or(input.len())
        };
        if val_end > val_start {
            out.push_str("[REDACTED]");
        }
        cursor = val_end;
        if let Some(q) = quote
            && cursor < bytes.len()
            && bytes[cursor] as char == q
        {
            out.push(q);
            cursor += 1;
        }
    }

    out
}
