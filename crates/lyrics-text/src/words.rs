//! Joins the dictionary's word pieces into words as they are written in romaji.
//!
//! IPADIC splits 投げていた into 投げ + て + い + た. Endings go back to the word they belong to
//! ("nageteita"), while particles stay words of their own ("yume o").

use crate::furigana::{TextPart, split_reading};
use crate::kana::{is_kana, is_kanji, to_hiragana};
use serde::Serialize;
use std::ops::Range;

/// A word of a line, with the punctuation and spaces around it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LyricWord {
    /// Their texts join up to the text of the word.
    pub parts: Vec<TextPart>,
    /// The word in kana as it is pronounced (the particle は is わ), or `None` if the dictionary
    /// does not know how a kanji in it is read.
    pub spoken: Option<String>,
    /// Whether a line may be broken before this word without tearing a phrase apart.
    pub phrase_start: bool,
}

impl LyricWord {
    fn empty(phrase_start: bool) -> Self {
        Self {
            parts: Vec::new(),
            spoken: Some(String::new()),
            phrase_start,
        }
    }
}

/// A piece as the dictionary has it.
pub struct Morpheme {
    /// Where it lies in the line, in bytes.
    pub range: Range<usize>,
    /// IPADIC's columns: part of speech, three subcategories, conjugation type and form, base
    /// form, reading, pronunciation.
    pub details: Vec<String>,
}

impl Morpheme {
    fn detail(&self, index: usize) -> &str {
        match self.details.get(index).map(String::as_str) {
            None | Some("*") => "",
            Some(detail) => detail,
        }
    }

    fn part_of_speech(&self) -> &str {
        self.detail(0)
    }

    fn subcategory(&self) -> &str {
        self.detail(1)
    }
}

const OPENING: &str = "「『（([［【〈《〔“‘";
/// Particles that are written together with the verb before them.
const JOINED_PARTICLES: [&str; 8] = ["て", "で", "ば", "たり", "だり", "ちゃ", "ながら", "つつ"];
/// Helper verbs that are written together with the verb before them.
const JOINED_VERBS: [&str; 8] = [
    "いる",
    "てる",
    "でる",
    "ちゃう",
    "じゃう",
    "とく",
    "どく",
    "ちまう",
];

pub fn join_words(line: &str, morphemes: &[Morpheme]) -> Vec<LyricWord> {
    let mut words: Vec<LyricWord> = Vec::new();
    let mut end = 0;
    let mut previous: Option<&Morpheme> = None;
    for morpheme in morphemes {
        // Spaces are not in the dictionary's output.
        let gap = &line[end..morpheme.range.start];
        let text = &line[morpheme.range.clone()];
        let before = previous.map(|m| (m, &line[m.range.clone()]));
        let joined = before.is_some_and(|(m, before)| {
            gap.is_empty() && belongs_to_previous((m, before), (morpheme, text))
        });
        if !gap.is_empty() {
            append(&mut words, vec![TextPart::plain(gap)], Some(gap));
        }
        if !joined {
            let phrase_start = previous.is_none() || !gap.is_empty() || starts_phrase(morpheme);
            words.push(LyricWord::empty(phrase_start));
        }
        let has_kanji = text.contains(is_kanji);
        let kanji_reading = has_kanji.then(|| reading(morpheme)).flatten();
        let kana = if has_kanji {
            kanji_reading.clone()
        } else {
            Some(text.to_string())
        };
        append(
            &mut words,
            parts(kanji_reading.as_deref(), text),
            spoken(morpheme, kana).as_deref(),
        );
        end = morpheme.range.end;
        previous = Some(morpheme);
    }
    let rest = &line[end..];
    if !rest.is_empty() {
        append(&mut words, vec![TextPart::plain(rest)], Some(rest));
    }
    words
}

/// Adds to the last word, starting the first one if there is none.
fn append(words: &mut Vec<LyricWord>, parts: Vec<TextPart>, spoken: Option<&str>) {
    if words.is_empty() {
        words.push(LyricWord::empty(true));
    }
    let Some(word) = words.last_mut() else { return };
    for part in parts {
        match word.parts.last_mut() {
            Some(last) if last.reading.is_none() && part.reading.is_none() => {
                last.text.push_str(&part.text);
            }
            _ => word.parts.push(part),
        }
    }
    match (&mut word.spoken, spoken) {
        (Some(all), Some(more)) => all.push_str(more),
        (all, _) => *all = None,
    }
}

fn is_opening(text: &str) -> bool {
    text.chars()
        .next_back()
        .is_some_and(|c| OPENING.contains(c))
}

fn is_punctuation(text: &str) -> bool {
    !text.chars().any(char::is_alphanumeric)
}

fn is_japanese(c: char) -> bool {
    is_kana(c) || is_kanji(c)
}

/// Whether a piece continues the word before it. Each side is a piece with its text.
fn belongs_to_previous(previous: (&Morpheme, &str), current: (&Morpheme, &str)) -> bool {
    let (previous, before) = previous;
    let (current, text) = current;
    if is_opening(text) {
        return false;
    }
    if is_opening(before) || is_punctuation(text) {
        return true;
    }
    // "Don't" comes in three pieces.
    let foreign = |c: Option<char>| c.is_some_and(|c| !is_japanese(c));
    if foreign(before.chars().next_back()) && foreign(text.chars().next()) {
        return !before.ends_with(|c| "、。！？!?,.".contains(c));
    }
    if is_punctuation(before) {
        return false;
    }
    if previous.part_of_speech() == "接頭詞" {
        return true;
    }
    let after_verb = matches!(previous.part_of_speech(), "動詞" | "形容詞" | "助動詞")
        || is_joined_particle(previous, before);
    match current.part_of_speech() {
        "名詞" => match current.subcategory() {
            "接尾" => true,
            "数" => previous.subcategory() == "数",
            // The ん of なんだ and したんだ.
            "非自立" => after_verb && text == "ん",
            _ => false,
        },
        "動詞" | "形容詞" => match current.subcategory() {
            "接尾" => true,
            "非自立" => after_verb && JOINED_VERBS.contains(&current.detail(6)),
            _ => false,
        },
        "助動詞" => {
            let copula = matches!(current.detail(4), "特殊・ダ" | "特殊・デス");
            let after_n = before == "ん" && previous.subcategory() == "非自立";
            after_n || (after_verb && !copula)
        }
        "助詞" => after_verb && is_joined_particle(current, text),
        _ => false,
    }
}

fn is_joined_particle(morpheme: &Morpheme, text: &str) -> bool {
    matches!(morpheme.subcategory(), "接続助詞" | "並立助詞") && JOINED_PARTICLES.contains(&text)
}

fn starts_phrase(morpheme: &Morpheme) -> bool {
    !matches!(
        (morpheme.part_of_speech(), morpheme.subcategory()),
        ("助詞" | "助動詞", _) | (_, "非自立" | "接尾")
    )
}

/// The reading in hiragana, if the dictionary has one.
fn reading(morpheme: &Morpheme) -> Option<String> {
    let reading = morpheme.detail(7);
    (!reading.is_empty()).then(|| reading.chars().map(to_hiragana).collect())
}

/// `reading` is the kana of a `text` that has kanji.
fn parts(reading: Option<&str>, text: &str) -> Vec<TextPart> {
    match reading {
        Some(reading) => split_reading(text, reading),
        None => vec![TextPart::plain(text)],
    }
}

/// How `kana`, the reading of the piece, is pronounced.
fn spoken(morpheme: &Morpheme, kana: Option<String>) -> Option<String> {
    let kana = kana?;
    let pronunciation = morpheme.detail(8);
    if kana.chars().count() != pronunciation.chars().count() {
        return Some(kana);
    }
    // Only the three kana that are not said as they are written. The rest of the pronunciation
    // is no use here, since it writes おう and おお alike.
    let said = kana.chars().zip(pronunciation.chars());
    Some(
        said.map(|(written, said)| match (written, said) {
            ('は', 'ワ') => 'わ',
            ('へ', 'エ') => 'え',
            ('を', _) => 'お',
            _ => written,
        })
        .collect(),
    )
}

#[cfg(test)]
#[path = "words_test.rs"]
mod tests;
