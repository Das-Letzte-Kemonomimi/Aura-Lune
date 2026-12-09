//! AutoEq headphone profiles: the upstream index and its 10-band `FixedBandEQ.txt` files.
//!
//! Everything here is pure (no I/O) and treats its input as untrusted: the index and the profile
//! files come from the network. A profile is accepted only when it has a preamp and exactly the
//! ten peak filters at 31 Hz ... 16 kHz (the same ten bands as the graphic equalizer); gains are
//! clamped to the engine range.

use crate::equalizer::{MAX_BAND_GAIN_DB, MIN_BAND_GAIN_DB};
use crate::DomainError;
use serde::{Deserialize, Serialize};

/// Centre frequencies of the ten `FixedBandEQ` filters in Hz.
pub const FIXED_BAND_FREQS_HZ: [u32; 10] = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
/// Q of every `FixedBandEQ` peak filter.
const FIXED_BAND_Q: f64 = 1.41;
const Q_TOLERANCE: f64 = 0.01;
/// Longest accepted name of a path segment (source, rig, model).
pub const MAX_SEGMENT_LEN: usize = 200;
/// Largest page `search_index` returns.
pub const MAX_PAGE_SIZE: usize = 200;

/// Kind of headphone a profile was measured on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AutoEqForm {
    OverEar,
    InEar,
    Earbud,
}

impl AutoEqForm {
    pub const ALL: [Self; 3] = [Self::OverEar, Self::InEar, Self::Earbud];

    /// The name used in the upstream directory names (`over-ear`, `in-ear`, `earbud`).
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OverEar => "over-ear",
            Self::InEar => "in-ear",
            Self::Earbud => "earbud",
        }
    }

    /// Parses a form name as the UI sends it; unknown values give `None`.
    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|f| f.as_str() == name)
    }
}

/// One line of the upstream index: a headphone model measured by one source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutoEqIndexEntry {
    pub name: String,
    /// Who measured it (`oratory1990`, `crinacle`, ...).
    pub source: String,
    /// Measurement rig when the source used several (`GRAS 43AG-7`); empty otherwise.
    pub rig: String,
    pub form: AutoEqForm,
}

impl AutoEqIndexEntry {
    /// The directory name between the source and the model: `<rig> <form>` or just `<form>`.
    pub fn directory(&self) -> String {
        if self.rig.is_empty() {
            self.form.as_str().to_string()
        } else {
            format!("{} {}", self.rig, self.form.as_str())
        }
    }

    /// Path segments of the profile file below `results/`:
    /// `source / directory / name / "<name> FixedBandEQ.txt"`.
    pub fn profile_path_segments(&self) -> [String; 4] {
        [
            self.source.clone(),
            self.directory(),
            self.name.clone(),
            format!("{} FixedBandEQ.txt", self.name),
        ]
    }

    /// Whether every part of the entry is safe to use as a path segment.
    pub fn is_valid(&self) -> bool {
        is_safe_segment(&self.name)
            && is_safe_segment(&self.source)
            && (self.rig.is_empty() || is_safe_segment(&self.rig))
    }
}

/// A path segment is safe when it is non-empty, short, free of separators and control
/// characters, and not `.` or `..`.
pub fn is_safe_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment.chars().count() <= MAX_SEGMENT_LEN
        && segment != "."
        && segment != ".."
        && !segment
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
}

fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = input.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Splits a directory name into rig and form: `GRAS 43AG-7 over-ear` -> (`GRAS 43AG-7`, OverEar).
fn split_directory(dir: &str) -> Option<(String, AutoEqForm)> {
    AutoEqForm::ALL.into_iter().find_map(|form| {
        let name = form.as_str();
        if dir == name {
            return Some((String::new(), form));
        }
        let rig = dir.strip_suffix(name)?.strip_suffix(' ')?;
        Some((rig.to_string(), form))
    })
}

/// Parses one index line: `- [Name](./source/dir/Name) by ...`.
fn parse_index_line(line: &str) -> Option<AutoEqIndexEntry> {
    let rest = line.strip_prefix("- [")?;
    let path_start = rest.find("](./")? + "](./".len();
    let after = &rest[path_start..];
    let path_end = after.find(") by ")?;
    let path = percent_decode(&after[..path_end])?;

    let mut segments = path.split('/');
    let (source, dir, name) = (segments.next()?, segments.next()?, segments.next()?);
    if segments.next().is_some() {
        return None;
    }
    let (rig, form) = split_directory(dir)?;
    let entry = AutoEqIndexEntry {
        name: name.to_string(),
        source: source.to_string(),
        rig,
        form,
    };
    entry.is_valid().then_some(entry)
}

/// Parses `results/INDEX.md`. Lines that are not entries, or whose path is unsafe, are skipped.
pub fn parse_index_md(text: &str) -> Vec<AutoEqIndexEntry> {
    text.lines().filter_map(parse_index_line).collect()
}

/// A parsed `FixedBandEQ.txt`: the headroom cut and the ten band gains.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FixedBandProfile {
    /// Preamp in dB, never above 0.
    pub preamp_db: f64,
    /// Gains of the ten bands in dB, clamped to the engine range.
    pub bands: [f64; 10],
}

fn parse_number(token: &str) -> Option<f64> {
    token.parse::<f64>().ok().filter(|v| v.is_finite())
}

/// `Preamp: -7.5 dB`
fn parse_preamp(line: &str) -> Option<f64> {
    let mut tokens = line.split_whitespace();
    if !tokens.next()?.eq_ignore_ascii_case("Preamp:") {
        return None;
    }
    let value = parse_number(tokens.next()?)?;
    tokens
        .next()
        .is_some_and(|unit| unit.eq_ignore_ascii_case("dB"))
        .then_some(value)
}

/// `Filter 3: ON PK Fc 125 Hz Gain -1.1 dB Q 1.41` -> (fc, gain, q)
fn parse_filter(line: &str) -> Option<(f64, f64, f64)> {
    let (head, body) = line.split_once(':')?;
    if !head.trim_start().to_ascii_lowercase().starts_with("filter") {
        return None;
    }
    let tokens: Vec<&str> = body.split_whitespace().collect();
    let [on, kind, fc_key, fc, hz, gain_key, gain, db, q_key, q] = tokens.as_slice() else {
        return None;
    };
    let keys_ok = on.eq_ignore_ascii_case("ON")
        && kind.eq_ignore_ascii_case("PK")
        && fc_key.eq_ignore_ascii_case("Fc")
        && hz.eq_ignore_ascii_case("Hz")
        && gain_key.eq_ignore_ascii_case("Gain")
        && db.eq_ignore_ascii_case("dB")
        && q_key.eq_ignore_ascii_case("Q");
    if !keys_ok {
        return None;
    }
    Some((parse_number(fc)?, parse_number(gain)?, parse_number(q)?))
}

/// Parses the text of a `FixedBandEQ.txt` file.
///
/// Fails unless it holds a preamp and exactly ten peak filters at [`FIXED_BAND_FREQS_HZ`] with
/// Q 1.41. Gains are clamped to the equalizer range; the preamp never exceeds 0 dB.
pub fn parse_fixed_band_eq(text: &str) -> Result<FixedBandProfile, DomainError> {
    let mut preamp = None;
    let mut filters = Vec::new();
    for line in text.lines() {
        if let Some(value) = parse_preamp(line) {
            preamp = Some(value);
        } else if let Some(filter) = parse_filter(line) {
            filters.push(filter);
        }
    }

    let preamp =
        preamp.ok_or_else(|| DomainError::Parse("FixedBandEQ: missing Preamp line".into()))?;
    if filters.len() != FIXED_BAND_FREQS_HZ.len() {
        return Err(DomainError::Parse(format!(
            "FixedBandEQ: expected {} filters, found {}",
            FIXED_BAND_FREQS_HZ.len(),
            filters.len()
        )));
    }

    let mut bands = [0.0; 10];
    for (i, (fc, gain, q)) in filters.into_iter().enumerate() {
        if (fc - f64::from(FIXED_BAND_FREQS_HZ[i])).abs() > f64::EPSILON {
            return Err(DomainError::Parse(format!(
                "FixedBandEQ: filter {} is at {fc} Hz, expected {} Hz",
                i + 1,
                FIXED_BAND_FREQS_HZ[i]
            )));
        }
        if (q - FIXED_BAND_Q).abs() > Q_TOLERANCE {
            return Err(DomainError::Parse(format!(
                "FixedBandEQ: filter {} has Q {q}, expected {FIXED_BAND_Q}",
                i + 1
            )));
        }
        bands[i] = gain.clamp(MIN_BAND_GAIN_DB, MAX_BAND_GAIN_DB);
    }

    Ok(FixedBandProfile {
        preamp_db: preamp.min(0.0),
        bands,
    })
}

/// A catalog search: free text plus optional form and source filters.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AutoEqQuery {
    pub text: String,
    pub form: Option<AutoEqForm>,
    pub source: Option<String>,
}

/// One page of search results.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutoEqPage {
    /// Number of entries that match, across all pages.
    pub total: usize,
    pub items: Vec<AutoEqIndexEntry>,
}

/// How well a name matches: 0 starts with the query, 1 a word starts with its first word, 2 otherwise.
fn match_rank(name_lower: &str, first_word: &str, query: &str) -> u8 {
    if name_lower.starts_with(query) {
        return 0;
    }
    let word_start = name_lower
        .split(|c: char| c.is_whitespace() || "-_/()".contains(c))
        .any(|part| part.starts_with(first_word));
    if word_start {
        1
    } else {
        2
    }
}

/// Searches the index. Every search word must appear in the model name or its source (case
/// insensitive); names that start with the search text come first, the rest keep their order.
/// `limit` is capped at [`MAX_PAGE_SIZE`].
pub fn search_index(
    entries: &[AutoEqIndexEntry],
    query: &AutoEqQuery,
    offset: usize,
    limit: usize,
) -> AutoEqPage {
    let text = query.text.trim().to_lowercase();
    let words: Vec<&str> = text.split_whitespace().collect();

    let mut matches: Vec<(u8, &AutoEqIndexEntry)> = entries
        .iter()
        .filter(|entry| {
            if query.form.is_some_and(|form| entry.form != form) {
                return false;
            }
            if query.source.as_deref().is_some_and(|s| entry.source != s) {
                return false;
            }
            if words.is_empty() {
                return true;
            }
            let haystack = format!("{} {}", entry.name, entry.source).to_lowercase();
            words.iter().all(|word| haystack.contains(word))
        })
        .map(|entry| {
            let rank = match words.first() {
                Some(first) => match_rank(&entry.name.to_lowercase(), first, &text),
                None => 0,
            };
            (rank, entry)
        })
        .collect();

    if !words.is_empty() {
        // Stable: equal ranks keep the index order.
        matches.sort_by_key(|(rank, _)| *rank);
    }

    let total = matches.len();
    let items = matches
        .into_iter()
        .skip(offset)
        .take(limit.min(MAX_PAGE_SIZE))
        .map(|(_, entry)| entry.clone())
        .collect();
    AutoEqPage { total, items }
}

/// Measurement sources present in the index, most entries first.
pub fn index_sources(entries: &[AutoEqIndexEntry]) -> Vec<String> {
    let mut counts: Vec<(String, usize)> = Vec::new();
    for entry in entries {
        match counts
            .iter_mut()
            .find(|(source, _)| *source == entry.source)
        {
            Some((_, count)) => *count += 1,
            None => counts.push((entry.source.clone(), 1)),
        }
    }
    counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    counts.into_iter().map(|(source, _)| source).collect()
}
