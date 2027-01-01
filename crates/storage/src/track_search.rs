//! Finds tracks by text: through the `tracks_fts` index, or by reading every row when the text is
//! too short for it.

use crate::library_query::Filters;

/// `tracks_fts` indexes pieces of three letters, so it cannot look up anything shorter.
const MIN_INDEXED_CHARS: usize = 3;

/// Where a search term is looked for.
struct Field {
    /// The columns of `tracks_fts`; `None` means all of them.
    indexed: Option<&'static str>,
    /// The same columns in `tracks t LEFT JOIN albums a`.
    stored: &'static [&'static str],
}

const ALBUM_ARTIST: &str = "COALESCE(t.album_artist, a.album_artist, '')";

const ANY_FIELD: Field = Field {
    indexed: None,
    stored: &[
        "t.title",
        "t.artist",
        ALBUM_ARTIST,
        "a.title",
        "t.composer",
        "t.path",
        "t.format",
    ],
};

/// The field that stands before the `:` of a search term.
fn named_field(name: &str) -> Option<Field> {
    let (indexed, stored): (_, &[&str]) = match name {
        "artist" => ("artist album_artist", &["t.artist", ALBUM_ARTIST]),
        "album" => ("album_title", &["a.title"]),
        "title" => ("title", &["t.title"]),
        "composer" => ("composer", &["t.composer"]),
        "format" => ("format", &["t.format"]),
        "path" => ("path", &["t.path"]),
        _ => return None,
    };
    Some(Field {
        indexed: Some(indexed),
        stored,
    })
}

/// A `LIKE` pattern (with `ESCAPE '\'`) for text that contains `raw`.
pub(crate) fn escape_like(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 2);
    out.push('%');
    for ch in raw.chars() {
        if matches!(ch, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(ch);
    }
    out.push('%');
    out
}

/// The spellings `LIKE` has to look for. It ignores the case of ASCII letters only, so a term with
/// other letters is looked for in small letters, in capitals and capitalised.
fn case_variants(term: &str) -> Vec<String> {
    if term.is_ascii() {
        return vec![term.to_string()];
    }
    let lower = term.to_lowercase();
    let mut rest = lower.chars();
    let capitalised = rest
        .next()
        .map_or_default(|first| first.to_uppercase().chain(rest).collect());
    let mut variants = vec![lower, term.to_uppercase(), capitalised, term.to_string()];
    variants.sort_unstable();
    variants.dedup();
    variants
}

/// Adds the conditions of the search box: `artist:`, `album:`, `title:`, `composer:`, `format:` and
/// `path:` look in one field, anything else in all of them.
pub(crate) fn append_search(filters: &mut Filters, search: &str) {
    if !search.contains(':') {
        append_term(filters, &ANY_FIELD, search);
        return;
    }
    for token in search.split_whitespace() {
        let named = token
            .split_once(':')
            .and_then(|(name, term)| Some((named_field(name)?, term)));
        match named {
            Some((_, "")) => {}
            Some((field, term)) => append_term(filters, &field, term),
            None => append_term(filters, &ANY_FIELD, token),
        }
    }
}

fn append_term(filters: &mut Filters, field: &Field, term: &str) {
    if term.chars().count() >= MIN_INDEXED_CHARS && !term.contains('\0') {
        // In quotes everything is plain text to FTS5; a quote inside is doubled.
        let phrase = format!("\"{}\"", term.replace('"', "\"\""));
        let query = match field.indexed {
            Some(columns) => format!("{{{columns}}} : {phrase}"),
            None => phrase,
        };
        filters.bind(
            "t.id IN (SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?)",
            [query],
        );
        return;
    }
    let patterns: Vec<String> = case_variants(term).iter().map(|v| escape_like(v)).collect();
    let any: Vec<String> = field
        .stored
        .iter()
        .flat_map(|column| vec![format!("{column} LIKE ? ESCAPE '\\'"); patterns.len()])
        .collect();
    let values = field.stored.iter().flat_map(|_| patterns.clone());
    filters.bind(format!("({})", any.join(" OR ")), values);
}
