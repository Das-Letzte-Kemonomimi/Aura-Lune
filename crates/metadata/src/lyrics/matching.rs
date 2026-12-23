//! Whether two LRCLIB records are the same song with the same words.

use std::collections::HashMap;
use unicode_normalization::UnicodeNormalization;

/// Letters and digits only, in one width and case: `ＬｉＳＡ!` and `lisa` are the same.
pub(super) fn normalized(text: &str) -> String {
    text.nfkc()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

pub(super) fn same_title(a: &str, b: &str) -> bool {
    let a = normalized(a);
    !a.is_empty() && a == normalized(b)
}

/// The same artist, also when one side lists guests as well (`Aimer` and `Aimer feat. chelly`).
pub(super) fn same_artist(a: &str, b: &str) -> bool {
    let (a, b) = (normalized(a), normalized(b));
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    !short.is_empty() && (short == long || (short.chars().count() >= 3 && long.starts_with(&short)))
}

/// Share (0..1) of neighbouring character pairs two texts have in common. Independent of how
/// the lines are split, and of spaces, which Japanese lyrics use freely.
pub(super) fn similarity(a: &str, b: &str) -> f64 {
    let (a, b) = (pairs(a), pairs(b));
    let total: usize = a.values().sum::<usize>() + b.values().sum::<usize>();
    if total == 0 {
        return 0.0;
    }
    let shared: usize = a
        .iter()
        .map(|(pair, count)| (*count).min(b.get(pair).copied().unwrap_or(0)))
        .sum();
    2.0 * shared as f64 / total as f64
}

fn pairs(text: &str) -> HashMap<(char, char), usize> {
    let chars: Vec<char> = normalized(text).chars().collect();
    let mut counts = HashMap::new();
    for pair in chars.windows(2) {
        *counts.entry((pair[0], pair[1])).or_default() += 1;
    }
    counts
}
