//! Removes secrets and home directory names from text that leaves the machine.

const REDACTED: &str = "[REDACTED]";

/// The bare value of this key runs to the end of the line, because cookies contain `; `.
const COOKIE_KEY: &str = "cookie";

const SECRET_KEYS: &[&str] = &[
    "access_token",
    "refresh_token",
    "session_key",
    "session-key",
    "sessionkey",
    "client_secret",
    "api_key",
    "api-key",
    "apikey",
    "password",
    "passwd",
    "secret",
    "token",
    COOKIE_KEY,
];

/// The end of a folder name in a path.
const PATH_ENDS: &[char] = &[
    '/', '\\', ' ', '\t', '\n', '\r', '"', '\'', ',', ';', ')', ']',
];

const BEARER_ENDS: &[char] = &[' ', '\t', '\n', '\r', '"', '\'', ',', ';', '}'];

/// Redacts common secret values, auth/cookie headers, and OS home directory usernames.
pub fn sanitize_log_text(input: &str) -> String {
    let mut text = mask_actual_home_dir(input);
    for folder in ["/home/", "/users/", r":\users\"] {
        text = replace_after(&text, folder, |_| true, PATH_ENDS, "<USER>");
    }
    let starts_word = |before: u8| !before.is_ascii_alphanumeric();
    text = replace_after(&text, "bearer ", starts_word, BEARER_ENDS, REDACTED);
    // `-` and `_` belong to the name of a header.
    let starts_name = |before: u8| starts_word(before) && !matches!(before, b'-' | b'_');
    for header in ["authorization:", "set-cookie:", "cookie:"] {
        text = replace_after(&text, header, starts_name, &['\r', '\n'], REDACTED);
    }
    redact_secret_kv_pairs(&text)
}

/// Replaces what follows each `needle` up to one of `ends`. The needle is in lower case and
/// matches any case, when `may_follow` accepts the byte before it.
fn replace_after(
    input: &str,
    needle: &str,
    may_follow: impl Fn(u8) -> bool,
    ends: &[char],
    replacement: &str,
) -> String {
    let lower = input.to_ascii_lowercase();
    let mut out = String::with_capacity(input.len());
    let mut cursor = 0;
    while let Some(found) = lower[cursor..].find(needle) {
        let start = cursor + found;
        let after_needle = start + needle.len();
        if start > 0 && !may_follow(input.as_bytes()[start - 1]) {
            out.push_str(&input[cursor..after_needle]);
            cursor = after_needle;
            continue;
        }
        let end = input[after_needle..]
            .find(ends)
            .map_or(input.len(), |length| after_needle + length);
        let value = skip_blanks(input.as_bytes(), after_needle).min(end);
        out.push_str(&input[cursor..value]);
        cursor = end;
        if cursor > value {
            out.push_str(replacement);
        }
    }
    out.push_str(&input[cursor..]);
    out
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
    if trimmed.contains('\\') || (trimmed.len() >= 3 && trimmed.as_bytes()[1] == b':') {
        let drive = &trimmed[..2];
        let win_replacement = format!(r"{drive}\Users\<USER>");
        let slash_home = trimmed.replace('\\', "/");
        let slash_replacement = format!("{drive}/Users/<USER>");
        let out = replace_ascii_case_insensitive(input, trimmed, &win_replacement);
        return replace_ascii_case_insensitive(&out, &slash_home, &slash_replacement);
    }
    input.replace(trimmed, "/home/<USER>")
}

fn replace_ascii_case_insensitive(input: &str, needle: &str, replacement: &str) -> String {
    let lower_input = input.to_ascii_lowercase();
    let lower_needle = needle.to_ascii_lowercase();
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

fn redact_secret_kv_pairs(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut keys: Vec<(usize, &str)> = SECRET_KEYS
        .iter()
        .flat_map(|key| lower.match_indices(key))
        .collect();
    keys.sort_unstable();

    let mut out = String::with_capacity(input.len());
    let mut cursor = 0usize;
    for (start, key) in keys {
        // A key inside a value that is already redacted.
        if start < cursor || !is_key_start(input.as_bytes(), start) {
            continue;
        }
        let Some(after_separator) = skip_separator(input, start, start + key.len()) else {
            continue;
        };
        let (val_start, val_end) = value_range(input, after_separator, key == COOKIE_KEY);
        out.push_str(&input[cursor..val_start]);
        if val_end > val_start {
            out.push_str(REDACTED);
        }
        cursor = val_end;
    }
    out.push_str(&input[cursor..]);
    out
}

/// Whether a word starts at `start`: at the start of the text, after anything but a letter or a
/// digit (`lastfm_token`, `X-Emby-Token`), or at a capital inside camel case (`accessToken`,
/// `APIToken`).
fn is_key_start(bytes: &[u8], start: usize) -> bool {
    let Some(previous) = start.checked_sub(1).map(|i| bytes[i]) else {
        return true;
    };
    if !previous.is_ascii_alphanumeric() {
        return true;
    }
    bytes[start].is_ascii_uppercase()
        && (!previous.is_ascii_uppercase()
            || bytes.get(start + 1).is_some_and(u8::is_ascii_lowercase))
}

/// Position after the separator that follows a key: `key=`, `key: `, `"key":`, or the comma of a
/// quoted pair (`("key", "value")`, `["X-Api-Key", "value"]`). `None` when the key has no value, also for a `key::` path.
fn skip_separator(input: &str, key_start: usize, key_end: usize) -> Option<usize> {
    let bytes = input.as_bytes();
    let quote = bytes
        .get(key_end)
        .copied()
        .filter(|b| matches!(b, b'"' | b'\''));
    let separator = skip_blanks(bytes, key_end + usize::from(quote.is_some()));
    let after = separator + 1;
    match bytes.get(separator)? {
        b'=' => Some(after),
        b':' if bytes.get(after) != Some(&b':') => Some(after),
        // Only two quoted words, the first right after a bracket. In a `[` it must also be written
        // like a header and nothing may follow the second: a list of words stays readable.
        b',' => {
            let quote = quote?;
            let before_word = input[..key_start]
                .trim_end_matches(|c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
            let bracket = before_word.strip_suffix(quote as char)?.trim_end();
            let value = skip_white_space(bytes, after);
            if bytes.get(value) != Some(&quote) {
                return None;
            }
            let more_follow = || {
                input[value + 1..]
                    .find(quote as char)
                    .map(|length| skip_white_space(bytes, value + 1 + length + 1))
                    .is_some_and(|next| bytes.get(next) == Some(&b','))
            };
            let word = &input[before_word.len()..key_end];
            let is_header = word.contains('-') || word.eq_ignore_ascii_case(COOKIE_KEY);
            let is_pair =
                bracket.ends_with('(') || bracket.ends_with('[') && is_header && !more_follow();
            is_pair.then_some(after)
        }
        _ => None,
    }
}

/// Range of the value after a separator, without its quotes and without a `Some(` or `(string)`
/// in front of it. Empty when there is no value.
fn value_range(input: &str, after_separator: usize, to_line_end: bool) -> (usize, usize) {
    let bytes = input.as_bytes();
    let mut start = skip_to_value(input, after_separator);
    for wrapper in ["Some(", "(string)"] {
        if input[start..].starts_with(wrapper) {
            start = skip_to_value(input, start + wrapper.len());
        }
    }
    let end_of = |from: usize, terminators: &[char]| {
        input[from..]
            .find(terminators)
            .map_or(input.len(), |rel| from + rel)
    };

    if let Some(quote) = bytes.get(start).filter(|b| matches!(b, b'"' | b'\'')) {
        return (start + 1, end_of(start + 1, &[*quote as char]));
    }
    if to_line_end {
        return (start, end_of(start, &['\r', '\n']));
    }
    // The `]` of an earlier redaction does not end the value.
    let search_from = if input[start..].starts_with(REDACTED) {
        start + REDACTED.len()
    } else {
        start
    };
    let terminators = [' ', '\t', '\n', '\r', '&', ',', '}', ']', ';', ')'];
    (start, end_of(search_from, &terminators))
}

/// Start of the value after `from`. On a later line only a quoted value or a `Some(` counts, as
/// `{:#?}` prints them. Anything else there, such as `password: x` after an empty `token:`, is
/// left to be looked at on its own.
fn skip_to_value(input: &str, from: usize) -> usize {
    let bytes = input.as_bytes();
    let same_line = skip_blanks(bytes, from);
    let next = skip_white_space(bytes, from);
    if next == same_line || input[next..].starts_with("Some(") {
        return next;
    }
    let Some(quote) = bytes.get(next).filter(|b| matches!(b, b'"' | b'\'')) else {
        return same_line;
    };
    // `"password": "x"` starts with a quoted key, not with a value.
    let is_key = input[next + 1..]
        .find(*quote as char)
        .is_some_and(|length| {
            let after_word = skip_blanks(bytes, next + 1 + length + 1);
            matches!(bytes.get(after_word), Some(b':' | b'='))
        });
    if is_key { same_line } else { next }
}

/// Skips spaces and tabs, but no line breaks.
fn skip_blanks(bytes: &[u8], from: usize) -> usize {
    from + bytes[from.min(bytes.len())..]
        .iter()
        .take_while(|b| matches!(b, b' ' | b'\t'))
        .count()
}

fn skip_white_space(bytes: &[u8], from: usize) -> usize {
    from + bytes[from.min(bytes.len())..]
        .iter()
        .take_while(|b| b.is_ascii_whitespace())
        .count()
}
