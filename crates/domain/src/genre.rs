//! Genre tag rules: multi-value splitting, and the aliases and labels used by statistics.

use std::collections::HashMap;
use std::sync::LazyLock;
use unicode_normalization::UnicodeNormalization;

/// Separator between the genres of one track in the database and the tag editor.
const GENRE_JOINER: &str = "; ";

/// Cross-language names of one genre, mapped to the English name shown in statistics.
const ALIASES: &[(&str, &str)] = &[
    ("アニメ", "Anime"),
    ("ジェーポップ", "J-Pop"),
    ("ゲーム音楽", "Game Music"),
    ("ゲームミュージック", "Game Music"),
    ("ポップ", "Pop"),
    ("ポップス", "Pop"),
    ("ロック", "Rock"),
    ("ジャズ", "Jazz"),
    ("クラシック", "Classical"),
    ("サウンドトラック", "Soundtrack"),
];

/// Labels some stores put into the genre field although they are not genres
/// ("first half of the year", "second half of the year").
const NOT_GENRES: &[&str] = &["上半期", "下半期"];

/// The names above by the key of their spelling: what a genre counts as, `None` for no genre.
static KNOWN_KEYS: LazyLock<HashMap<String, Option<StatisticGenre>>> = LazyLock::new(|| {
    let not_genres = NOT_GENRES.iter().map(|label| (genre_key(label), None));
    let aliases = ALIASES.iter().map(|(alias, english)| {
        let genre = StatisticGenre {
            key: genre_key(english),
            name: english.to_string(),
        };
        (genre_key(alias), Some(genre))
    });
    not_genres.chain(aliases).collect()
});

/// One genre of a track as statistics count it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatisticGenre {
    /// Grouping key: spellings of one genre share it.
    pub key: String,
    /// The tag's spelling, or the English name when the tag was an alias.
    pub name: String,
}

/// Splits a genre field on `;` and NUL into trimmed, unique, non-empty names.
///
/// `/` is not a separator, so names like `R&B/Soul` stay whole.
pub fn split_genres(raw: &str) -> Vec<&str> {
    let mut genres: Vec<&str> = Vec::new();
    for part in raw.split([';', '\0']).map(str::trim) {
        if !part.is_empty() && !genres.contains(&part) {
            genres.push(part);
        }
    }
    genres
}

/// Joins the values of one or several genre fields into one string, `None` when nothing is left.
/// Composer fields follow the same rules.
pub fn join_genres<'a>(values: impl IntoIterator<Item = &'a str>) -> Option<String> {
    let all: Vec<&str> = values.into_iter().collect();
    let joined = split_genres(&all.join(";")).join(GENRE_JOINER);
    (!joined.is_empty()).then_some(joined)
}

/// Case-, width-, space- and punctuation-insensitive form of a genre name.
pub fn genre_key(name: &str) -> String {
    name.nfkc()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// The genres a genre field counts toward: non-genres are dropped, aliases are translated and
/// each genre appears once.
pub fn statistic_genres(raw: &str) -> Vec<StatisticGenre> {
    let mut genres: Vec<StatisticGenre> = Vec::new();
    for part in split_genres(raw) {
        let key = genre_key(part);
        if key.is_empty() {
            continue;
        }
        let genre = match KNOWN_KEYS.get(&key) {
            Some(None) => continue,
            Some(Some(genre)) => genre.clone(),
            None => StatisticGenre {
                key,
                name: part.to_string(),
            },
        };
        if genres.iter().all(|known| known.key != genre.key) {
            genres.push(genre);
        }
    }
    genres
}
