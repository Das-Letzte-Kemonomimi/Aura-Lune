//! Which part of a reading belongs to which kanji.

use crate::kana::{is_kanji, to_hiragana};
use serde::Serialize;

/// A piece of a word, with its reading if it is written in kanji.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TextPart {
    pub text: String,
    /// In hiragana.
    pub reading: Option<String>,
}

impl TextPart {
    pub fn plain(text: &str) -> Self {
        Self {
            text: text.to_string(),
            reading: None,
        }
    }
}

/// Splits `text` so that readings stand over the kanji only: 食べ read たべ becomes 食 (た) + べ.
/// `reading` is in hiragana.
pub fn split_reading(text: &str, reading: &str) -> Vec<TextPart> {
    let runs = runs(text);
    let reading: Vec<char> = reading.chars().collect();
    let mut readings = Vec::new();
    if !match_runs(&runs, &reading, &mut readings) {
        // The kana do not appear in the reading, so it covers the whole word.
        return vec![TextPart {
            text: text.to_string(),
            reading: Some(reading.iter().collect()),
        }];
    }
    runs.iter()
        .zip(readings)
        .map(|(run, reading)| TextPart {
            text: run.text.iter().collect(),
            reading,
        })
        .collect()
}

struct Run {
    text: Vec<char>,
    kanji: bool,
}

fn runs(text: &str) -> Vec<Run> {
    let mut runs: Vec<Run> = Vec::new();
    for c in text.chars() {
        let kanji = is_kanji(c);
        match runs.last_mut() {
            Some(run) if run.kanji == kanji => run.text.push(c),
            _ => runs.push(Run {
                text: vec![c],
                kanji,
            }),
        }
    }
    runs
}

/// Kana must appear in the reading as they are; each run of kanji takes what lies between, at
/// least one kana per kanji. Fills `found` with a reading per run.
fn match_runs(runs: &[Run], reading: &[char], found: &mut Vec<Option<String>>) -> bool {
    let Some((run, rest)) = runs.split_first() else {
        return reading.is_empty();
    };
    let count = run.text.len();
    if !run.kanji {
        let fits = reading.len() >= count
            && run
                .text
                .iter()
                .zip(reading)
                .all(|(c, r)| to_hiragana(*c) == *r);
        if !fits {
            return false;
        }
        found.push(None);
        if match_runs(rest, &reading[count..], found) {
            return true;
        }
        found.pop();
        return false;
    }
    for taken in count..=reading.len() {
        found.push(Some(reading[..taken].iter().collect()));
        if match_runs(rest, &reading[taken..], found) {
            return true;
        }
        found.pop();
    }
    false
}

#[cfg(test)]
#[path = "furigana_test.rs"]
mod tests;
