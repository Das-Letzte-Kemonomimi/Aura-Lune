//! Finds tracks by text: through the `tracks_fts` index, or by reading every row when the text is
//! too short for it.

use sqlx::Arguments;
use sqlx::sqlite::SqliteArguments;

/// `tracks_fts` indexes pieces of three letters, so it cannot look up anything shorter.
const MIN_INDEXED_CHARS: usize = 3;

/// Where a search term is looked for.
#[derive(Clone, Copy)]
enum Field {
    Any,
    Artist,
    Album,
    Title,
    Composer,
    Format,
    Path,
}

impl Field {
    /// The columns of `tracks_fts`; `None` means all of them.
    fn fts_columns(self) -> Option<&'static str> {
        match self {
            Self::Any => None,
            Self::Artist => Some("artist album_artist"),
            Self::Album => Some("album_title"),
            Self::Title => Some("title"),
            Self::Composer => Some("composer"),
            Self::Format => Some("format"),
            Self::Path => Some("path"),
        }
    }

    /// The same columns in `tracks t LEFT JOIN albums a`.
    fn row_columns(self) -> &'static [&'static str] {
        const ALBUM_ARTIST: &str = "COALESCE(t.album_artist, a.album_artist, '')";
        match self {
            Self::Any => &[
                "t.title",
                "t.artist",
                ALBUM_ARTIST,
                "a.title",
                "t.composer",
                "t.path",
                "t.format",
            ],
            Self::Artist => &["t.artist", ALBUM_ARTIST],
            Self::Album => &["a.title"],
            Self::Title => &["t.title"],
            Self::Composer => &["t.composer"],
            Self::Format => &["t.format"],
            Self::Path => &["t.path"],
        }
    }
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
        .map(|first| first.to_uppercase().chain(rest).collect())
        .unwrap_or_default();
    let mut variants = vec![lower, term.to_uppercase(), capitalised, term.to_string()];
    variants.sort_unstable();
    variants.dedup();
    variants
}

/// Adds the conditions of the search box: `artist:`, `album:`, `title:`, `composer:`, `format:` and
/// `path:` look in one field, anything else in all of them.
pub(crate) fn append_search(clauses: &mut Vec<String>, args: &mut SqliteArguments, search: &str) {
    let search = search.trim();
    if search.is_empty() {
        return;
    }
    if !search.contains(':') {
        append_term(clauses, args, Field::Any, search);
        return;
    }
    for token in search.split_whitespace() {
        let (field, term) = match token.split_once(':') {
            Some(("artist", term)) => (Field::Artist, term),
            Some(("album", term)) => (Field::Album, term),
            Some(("title", term)) => (Field::Title, term),
            Some(("composer", term)) => (Field::Composer, term),
            Some(("format", term)) => (Field::Format, term),
            Some(("path", term)) => (Field::Path, term),
            _ => (Field::Any, token),
        };
        append_term(clauses, args, field, term);
    }
}

fn append_term(clauses: &mut Vec<String>, args: &mut SqliteArguments, field: Field, term: &str) {
    if term.is_empty() {
        return;
    }
    if term.chars().count() >= MIN_INDEXED_CHARS && !term.contains('\0') {
        // In quotes everything is plain text to FTS5; a quote inside is doubled.
        let phrase = format!("\"{}\"", term.replace('"', "\"\""));
        let query = match field.fts_columns() {
            Some(columns) => format!("{{{columns}}} : {phrase}"),
            None => phrase,
        };
        clauses.push("t.id IN (SELECT rowid FROM tracks_fts WHERE tracks_fts MATCH ?)".to_string());
        let _ = args.add(query);
        return;
    }
    let patterns: Vec<String> = case_variants(term).iter().map(|v| escape_like(v)).collect();
    let mut any = Vec::new();
    for column in field.row_columns() {
        for pattern in &patterns {
            any.push(format!("{column} LIKE ? ESCAPE '\\'"));
            let _ = args.add(pattern.clone());
        }
    }
    clauses.push(format!("({})", any.join(" OR ")));
}
