//! The RoBERTa byte-level BPE tokenizer CLAP's text encoder uses, read from the model's
//! `vocab.json` and `merges.txt`.

use crate::EmbedError;
use std::collections::HashMap;
use std::path::Path;

pub(crate) const START_ID: i64 = 0;
pub(crate) const PAD_ID: i64 = 1;
pub(crate) const END_ID: i64 = 2;
const UNKNOWN_ID: i64 = 3;

pub struct Tokenizer {
    vocab: HashMap<String, i64>,
    /// Pair of symbols → priority (lower merges first).
    merges: HashMap<(String, String), usize>,
    byte_chars: [char; 256],
}

/// BPE works on characters, so every byte gets a printable one.
fn byte_chars() -> [char; 256] {
    let printable =
        |b: u32| matches!(b, 33..=126) || matches!(b, 161..=172) || matches!(b, 174..=255);
    let mut next = 256;
    std::array::from_fn(|b| {
        let b = b as u32;
        let code = if printable(b) {
            b
        } else {
            next += 1;
            next - 1
        };
        char::from_u32(code).unwrap_or('?')
    })
}

/// Splits text the way RoBERTa does before BPE: contractions, words, numbers and punctuation,
/// each keeping one leading space.
fn split_words(text: &str) -> Vec<String> {
    const CONTRACTIONS: [&str; 7] = ["'s", "'t", "'re", "'ve", "'m", "'ll", "'d"];
    let chars: Vec<char> = text.chars().collect();
    let mut words = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let contraction = CONTRACTIONS.iter().find(|c| {
            let length = c.chars().count();
            i + length <= chars.len() && chars[i..i + length].iter().copied().eq(c.chars())
        });
        if let Some(contraction) = contraction {
            words.push((*contraction).to_string());
            i += contraction.len();
            continue;
        }
        let mut end = i;
        if chars[i] == ' ' && chars.get(i + 1).is_some_and(|c| !c.is_whitespace()) {
            end += 1;
        }
        let first = chars[end];
        if first.is_whitespace() {
            while end < chars.len() && chars[end].is_whitespace() {
                end += 1;
            }
            // The last space of a run belongs to the word that follows.
            if end < chars.len() && end - i > 1 {
                end -= 1;
            }
        } else {
            let class = |c: char| (c.is_alphabetic(), c.is_numeric(), c.is_whitespace());
            while end < chars.len() && class(chars[end]) == class(first) {
                end += 1;
            }
        }
        words.push(chars[i..end].iter().collect());
        i = end;
    }
    words
}

impl Tokenizer {
    pub fn from_files(vocab: &Path, merges: &Path) -> Result<Self, EmbedError> {
        let read = |path: &Path| {
            std::fs::read_to_string(path)
                .map_err(|e| EmbedError::Load(format!("{}: {e}", path.display())))
        };
        Self::from_text(&read(vocab)?, &read(merges)?)
    }

    pub fn from_text(vocab_json: &str, merges: &str) -> Result<Self, EmbedError> {
        let vocab: HashMap<String, i64> = serde_json::from_str(vocab_json)
            .map_err(|e| EmbedError::Load(format!("vocabulary: {e}")))?;
        let merges = merges
            .lines()
            .filter(|line| !line.starts_with("#version"))
            .filter_map(|line| line.split_once(' '))
            .enumerate()
            .map(|(rank, (a, b))| ((a.to_string(), b.to_string()), rank))
            .collect();
        Ok(Self {
            vocab,
            merges,
            byte_chars: byte_chars(),
        })
    }

    fn bpe(&self, word: &str) -> Vec<String> {
        let mut symbols: Vec<String> = word
            .bytes()
            .map(|b| self.byte_chars[usize::from(b)].to_string())
            .collect();
        while symbols.len() > 1 {
            let best = symbols
                .windows(2)
                .filter_map(|pair| {
                    let key = (pair[0].clone(), pair[1].clone());
                    self.merges.get(&key).map(|rank| (*rank, key))
                })
                .min_by_key(|(rank, _)| *rank);
            let Some((_, (a, b))) = best else {
                break;
            };
            let mut merged = Vec::with_capacity(symbols.len());
            let mut i = 0;
            while i < symbols.len() {
                if i + 1 < symbols.len() && symbols[i] == a && symbols[i + 1] == b {
                    merged.push(format!("{a}{b}"));
                    i += 2;
                } else {
                    merged.push(std::mem::take(&mut symbols[i]));
                    i += 1;
                }
            }
            symbols = merged;
        }
        symbols
    }

    /// Token ids of `text` between the start and end markers, at most `max_tokens` long.
    pub fn encode(&self, text: &str, max_tokens: usize) -> Vec<i64> {
        let mut ids = vec![START_ID];
        for word in split_words(text.trim()) {
            for symbol in self.bpe(&word) {
                ids.push(self.vocab.get(&symbol).copied().unwrap_or(UNKNOWN_ID));
            }
        }
        ids.truncate(max_tokens.saturating_sub(1));
        ids.push(END_ID);
        ids
    }
}
