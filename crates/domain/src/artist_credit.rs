//! Artist credit parsing and spelling-insensitive artist identity.
//!
//! A raw `ARTIST` tag such as `Yuko Amamiya "cv. Yumiko Nakajima"` or `A feat. B` holds several
//! people in different roles. [`parse_artist_credits`] splits it into [`Credit`]s, and
//! [`artist_match_key`] gives every spelling of one name (case, swapped Japanese name order,
//! romaji long vowels, macrons) the same key, so the library can group and count by person.
//! What depends on the whole library (known names, merged artists) is in
//! [`crate::artist_directory`].

use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// The role a person plays in a track's artist credit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CreditRole {
    /// The performing act (`TENMON & Eiichiro Yanagi`, the character in `X (cv: Y)`).
    Primary,
    /// A guest (`feat.`, `ft.`, `featuring`, `×`).
    Featured,
    /// A voice actor (`cv: Y`).
    Voice,
}

impl CreditRole {
    /// The value stored in `track_artists.role`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Primary => "primary",
            Self::Featured => "featured",
            Self::Voice => "voice",
        }
    }
}

/// One person (or act) credited on a track.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Credit {
    pub name: String,
    pub role: CreditRole,
}

impl Credit {
    fn new(name: &str, role: CreditRole) -> Self {
        Self {
            name: name.trim().to_string(),
            role,
        }
    }
}

/// Infix markers that start a featured-artist part (matched case-insensitively). After a dot the
/// space is optional: `A feat.B`.
const FEATURED_INFIXES: &[&str] = &[" featuring ", " feat.", " feat ", " ft.", " × "];

/// Separators between independent credits. `&` and `,` are deliberately absent: they usually
/// belong to one act's name (`Simon & Garfunkel`, `TENMON & Eiichiro Yanagi`).
const CREDIT_SEPARATORS: &[&str] = &[";", " / ", "、"];

/// What a bracketed or quoted block inside an artist string means.
enum BlockKind {
    Voice(String),
    Featured(String),
}

/// Classifies the inside of a `(...)`, `[...]` or `"..."` block.
fn classify_block(inner: &str) -> Option<BlockKind> {
    let trimmed = inner.trim();
    let lower = trimmed.to_lowercase();
    if let Some(rest) = lower.strip_prefix("cv") {
        // `cv: X`, `cv. X`, `CV.X`, `cv X`, but not a word that merely starts with "cv".
        let sep_len = rest.len() - rest.trim_start_matches([':', '.', ' ']).len();
        if sep_len > 0 {
            return Some(BlockKind::Voice(trimmed[2 + sep_len..].trim().to_string()));
        }
        return None;
    }
    for prefix in ["featuring ", "feat.", "feat ", "ft."] {
        if lower.starts_with(prefix) {
            return Some(BlockKind::Featured(
                trimmed[prefix.len()..].trim().to_string(),
            ));
        }
    }
    None
}

/// Removes voice and featured blocks from `s` and returns the remaining (primary) text.
fn extract_blocks(s: &str, voices: &mut Vec<String>, featured: &mut Vec<String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some((open_idx, open)) = rest.char_indices().find(|(_, c)| "([\"“".contains(*c)) {
        let close = match open {
            '(' => ')',
            '[' => ']',
            '“' => '”',
            _ => '"',
        };
        let after_open = open_idx + open.len_utf8();
        let Some(close_rel) = rest[after_open..].find(close) else {
            break;
        };
        let inner = &rest[after_open..after_open + close_rel];
        let block_end = after_open + close_rel + close.len_utf8();
        match classify_block(inner) {
            Some(BlockKind::Voice(name)) => {
                out.push_str(&rest[..open_idx]);
                voices.push(name);
            }
            Some(BlockKind::Featured(name)) => {
                out.push_str(&rest[..open_idx]);
                featured.push(name);
            }
            None => out.push_str(&rest[..block_end]),
        }
        rest = &rest[block_end..];
    }
    out.push_str(rest);
    out
}

/// Splits `s` at the first featured infix (`A feat. B` → `("A", Some("B"))`).
fn split_featured_infix(s: &str) -> (String, Option<String>) {
    let lower = s.to_lowercase();
    // Lowercasing can change byte lengths outside ASCII; only trust positions when it did not.
    if lower.len() != s.len() {
        return (s.to_string(), None);
    }
    let hit = FEATURED_INFIXES
        .iter()
        .filter_map(|m| lower.find(m).map(|idx| (idx, m.len())))
        .min_by_key(|(idx, _)| *idx);
    match hit {
        Some((idx, len)) => (s[..idx].to_string(), Some(s[idx + len..].to_string())),
        None => (s.to_string(), None),
    }
}

/// Splits a part into independent credits on [`CREDIT_SEPARATORS`].
fn split_credits(s: &str) -> Vec<String> {
    let mut parts = vec![s.to_string()];
    for sep in CREDIT_SEPARATORS {
        parts = parts
            .iter()
            .flat_map(|p| p.split(sep).map(str::to_string).collect::<Vec<_>>())
            .collect();
    }
    parts
        .into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect()
}

fn push_split(credits: &mut Vec<Credit>, part: &str, role: CreditRole) {
    credits.extend(split_credits(part).iter().map(|n| Credit::new(n, role)));
}

/// Parses a raw artist tag into primary, featured and voice credits.
///
/// Credits are returned primaries first, then featured guests, then voice actors, each in the
/// order they appear. Credits with the same role and [`artist_match_key`] appear once.
pub fn parse_artist_credits(raw: &str) -> Vec<Credit> {
    // `／` would become a bare `/` under NFKC, which must not split `AC/DC`-style names.
    let prepared = raw.replace('／', " / ");
    let normalized: String = prepared.nfkc().collect();
    let normalized = normalized.trim();
    if normalized.is_empty() {
        return Vec::new();
    }

    let mut voices = Vec::new();
    let mut featured_blocks = Vec::new();
    let remainder = extract_blocks(normalized, &mut voices, &mut featured_blocks);
    let (primary_part, featured_infix) = split_featured_infix(remainder.trim());

    let mut credits: Vec<Credit> = Vec::new();
    // `Miyako & Kei & Chihiro "cv. Hiroko T. & Junko O. & Natsumi Y."`: one voice per character.
    let paired = match voices.as_slice() {
        [voice] => {
            let names: Vec<&str> = primary_part.split(" & ").map(str::trim).collect();
            let vas: Vec<&str> = voice.split(" & ").map(str::trim).collect();
            (names.len() > 1 && names.len() == vas.len()).then_some((names, vas))
        }
        _ => None,
    };

    match paired {
        Some((names, vas)) => {
            credits.extend(names.iter().map(|n| Credit::new(n, CreditRole::Primary)));
            for part in featured_blocks.iter().chain(featured_infix.iter()) {
                push_split(&mut credits, part, CreditRole::Featured);
            }
            credits.extend(vas.iter().map(|n| Credit::new(n, CreditRole::Voice)));
        }
        None => {
            push_split(&mut credits, &primary_part, CreditRole::Primary);
            for part in featured_infix.iter().chain(featured_blocks.iter()) {
                push_split(&mut credits, part, CreditRole::Featured);
            }
            for voice in &voices {
                push_split(&mut credits, voice, CreditRole::Voice);
            }
        }
    }

    let mut seen = std::collections::HashSet::new();
    credits.retain(|c| {
        let key = artist_match_key(&c.name);
        !key.is_empty() && seen.insert((key, c.role))
    });
    credits
}

/// The first primary credit of a raw artist tag, or the trimmed tag itself when it has none.
pub fn primary_artist_name(raw: &str) -> String {
    parse_artist_credits(raw)
        .into_iter()
        .find(|c| c.role == CreditRole::Primary)
        .map(|c| c.name)
        .unwrap_or_else(|| raw.trim().to_string())
}

fn is_vowel(c: char) -> bool {
    matches!(c, 'a' | 'e' | 'i' | 'o' | 'u')
}

/// Consonants that can start a romaji syllable.
const ROMAJI_ONSETS: &[&str] = &[
    "k", "s", "t", "n", "h", "f", "m", "y", "r", "w", "g", "z", "j", "d", "b", "p", "sh", "ch",
    "ts", "ky", "sy", "ty", "ny", "hy", "my", "ry", "gy", "zy", "jy", "by", "py",
];

/// Whether a word can be romaji: syllables of an optional consonant and a vowel, or a lone `n`
/// (`m` before `b` and `p`), with doubled consonants (`kk`, `tch`). `shindou` is, `good` is not.
fn is_romaji(token: &str) -> bool {
    let mut rest = token;
    while !rest.is_empty() {
        let onset_len = rest.find(is_vowel).unwrap_or(rest.len());
        let (onset, tail) = rest.split_at(onset_len);
        // The word ends in a consonant, which only `n` can do.
        if tail.is_empty() {
            return onset == "n";
        }
        let starts_syllable = |onset: &str| onset.is_empty() || ROMAJI_ONSETS.contains(&onset);
        let doubled = |onset: &str| {
            let mut chars = onset.chars();
            let first = chars.next();
            onset == "tch"
                || (first == chars.next() && first.is_some() && starts_syllable(&onset[1..]))
        };
        let after_nasal = onset
            .strip_prefix('n')
            .or_else(|| onset.strip_prefix('m').filter(|o| matches!(*o, "b" | "p")));
        if !starts_syllable(onset) && !doubled(onset) && !after_nasal.is_some_and(starts_syllable) {
            return false;
        }
        rest = &tail[1..];
    }
    true
}

/// Collapses romaji long vowels (`ou`, `oo` → `o`, `uu` → `u`) when the next letter is not a
/// vowel, so `Eiichirou` → `eiichiro` and `Shindou` → `shindo`. Words that cannot be romaji
/// (`Good`, `Louis`) stay intact.
fn collapse_long_vowels(token: &str) -> String {
    if !token.is_ascii() || !is_romaji(token) {
        return token.to_string();
    }
    let chars: Vec<char> = token.chars().collect();
    let mut out = String::with_capacity(token.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        let long = matches!((c, next), ('o', Some('u' | 'o')) | ('u', Some('u')));
        let after_is_vowel = chars.get(i + 2).copied().is_some_and(is_vowel);
        out.push(c);
        i += if long && !after_is_vowel { 2 } else { 1 };
    }
    out
}

/// The dakuten and handakuten of kana: part of the letter (`ド` is not `ト`), unlike accents.
fn is_voicing_mark(c: char) -> bool {
    matches!(c, '\u{3099}' | '\u{309A}')
}

/// Kana and kanji, which are written without spaces between words.
fn is_japanese_letter(c: char) -> bool {
    matches!(c,
        '々' | '\u{3041}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}'
        | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3134F}')
}

/// The vowel and tone signs of the Indic and Southeast Asian scripts. Unlike accents, they make
/// another word.
fn is_vowel_sign(c: char) -> bool {
    matches!(c, '\u{0900}'..='\u{109F}' | '\u{1780}'..='\u{17FF}') && is_combining_mark(c)
}

/// A name without what spelling varies in: NFKC and lowercase, diacritics and macrons stripped,
/// punctuation turned into spaces, and no spaces in a text of Japanese letters only.
fn fold_for_match(text: &str) -> String {
    fold_keeping(text, |_| false)
}

/// [`fold_for_match`] for a title, which also keeps the vowel signs. Artist keys are stored, so
/// theirs stays as it is.
pub(crate) fn fold_title_for_match(text: &str) -> String {
    fold_keeping(text, is_vowel_sign)
}

fn fold_keeping(text: &str, is_sign: fn(char) -> bool) -> String {
    let folded: String = text.nfkc().collect::<String>().to_lowercase();
    let plain: String = folded
        .nfd()
        .filter(|c| is_voicing_mark(*c) || is_sign(*c) || !is_combining_mark(*c))
        .nfc()
        .collect();
    let japanese = plain
        .chars()
        .filter(|c| c.is_alphanumeric())
        .all(is_japanese_letter);
    plain
        .chars()
        .filter(|c| !(japanese && c.is_whitespace()))
        .map(|c| {
            if c.is_alphanumeric() || is_sign(c) {
                c
            } else {
                ' '
            }
        })
        .collect()
}

/// A spelling-insensitive identity key for one artist name.
///
/// NFKC + casefold, diacritics and macrons stripped, punctuation turned into spaces, romaji long
/// vowels collapsed and the tokens sorted, so `Shindou Chihiro` ≡ `Chihiro Shindou` and
/// `Tenmon & Eiichirou Yanagi` ≡ `TENMON & Eiichiro Yanagi`. Spaces inside a Japanese name do not
/// count (`岡部 啓一` ≡ `岡部啓一`). A name of symbols only (`!!!`) is its own key.
pub fn artist_match_key(name: &str) -> String {
    let separated = fold_for_match(name);
    let mut tokens: Vec<String> = separated
        .split_whitespace()
        .map(collapse_long_vowels)
        .collect();
    if tokens.is_empty() {
        let folded: String = name.nfkc().collect::<String>().to_lowercase();
        return folded.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    tokens.sort_unstable();
    tokens.join(" ")
}

/// Picks the display spelling among `(variant, occurrences)` pairs: the most frequent one, then
/// the one with more uppercase letters, then the lexicographically smallest. Repeated variants
/// are summed. Returns `""` for no variants.
pub fn pick_display_name<'a>(variants: impl Iterator<Item = (&'a str, usize)>) -> &'a str {
    let mut totals: Vec<(&'a str, usize)> = Vec::new();
    for (name, count) in variants {
        match totals.iter_mut().find(|(n, _)| *n == name) {
            Some(entry) => entry.1 += count,
            None => totals.push((name, count)),
        }
    }
    let uppercase = |s: &str| s.chars().filter(|c| c.is_uppercase()).count();
    totals
        .into_iter()
        .max_by(|(a, ca), (b, cb)| {
            ca.cmp(cb)
                .then_with(|| uppercase(a).cmp(&uppercase(b)))
                .then_with(|| b.cmp(a))
        })
        .map(|(name, _)| name)
        .unwrap_or("")
}
