//! Brings names from tags and from search results into one comparable form.

/// Artist names that carry no information for matching.
const NEUTRAL_ARTISTS: &[&str] = &["unknown artist", "various artists", "various", "va", ""];

/// Words stripped from query substrings when checking whether a short variant is distinctive.
const GENERIC_PREFIX_TOKENS: &[&str] = &[
    "op",
    "ed",
    "ed2",
    "ed3",
    "single",
    "theme",
    "ending",
    "opening",
    "original",
    "soundtrack",
    "ost",
    "disc",
];

/// Folds a string into a comparable form: lowercase, no diacritics, `ß` as `ss`,
/// `&` as `and`, punctuation removed, German digraphs (`ae`, `oe`, `ue`) collapsed,
/// so `zurück` and `zurueck` give the same text.
pub fn normalize(input: &str) -> String {
    let mut folded = String::with_capacity(input.len());
    for c in input.chars() {
        match c {
            '&' => folded.push_str(" and "),
            'ß' => folded.push_str("ss"),
            'ä' | 'Ä' | 'á' | 'à' | 'â' | 'ã' | 'å' | 'Á' | 'À' | 'Â' | 'Ã' | 'Å' => {
                folded.push('a')
            }
            'ö' | 'Ö' | 'ó' | 'ò' | 'ô' | 'õ' | 'ø' | 'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ø' => {
                folded.push('o')
            }
            'ü' | 'Ü' | 'ú' | 'ù' | 'û' | 'Ú' | 'Ù' | 'Û' => folded.push('u'),
            'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => folded.push('e'),
            'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => folded.push('i'),
            'ñ' | 'Ñ' => folded.push('n'),
            'ç' | 'Ç' | 'ć' | 'č' | 'Č' => folded.push('c'),
            'ł' | 'Ł' => folded.push('l'),
            'ś' | 'š' | 'Ś' | 'Š' => folded.push('s'),
            'ź' | 'ż' | 'ž' | 'Ź' | 'Ż' | 'Ž' => folded.push('z'),
            'ń' => folded.push('n'),
            'ę' | 'Ę' => folded.push('e'),
            'ą' | 'Ą' => folded.push('a'),
            c if c.is_alphanumeric() => folded.extend(c.to_lowercase()),
            _ => folded.push(' '),
        }
    }
    folded
        .split_whitespace()
        .map(collapse_digraphs)
        .collect::<Vec<_>>()
        .join(" ")
}

fn collapse_digraphs(token: &str) -> String {
    token
        .replace("ae", "a")
        .replace("oe", "o")
        .replace("ue", "u")
}

pub(super) fn tokens(normalized: &str) -> Vec<&str> {
    normalized.split_whitespace().collect()
}

/// Splits an artist credit into individual artists. The first entry is the primary artist.
/// A bare "and" is not a separator ("Simon and Garfunkel" is one act), but `&` is.
pub fn split_artists(artist: &str) -> Vec<String> {
    const SEPARATORS: &[&str] = &[
        " & ",
        ", ",
        "; ",
        " feat. ",
        " feat ",
        " ft. ",
        " ft ",
        " featuring ",
        " x ",
        " / ",
        " + ",
    ];

    let lower = artist.to_ascii_lowercase();
    let mut parts = Vec::new();
    let mut start = 0;
    let mut cursor = 0;
    while cursor < artist.len() {
        let hit = SEPARATORS
            .iter()
            .find(|sep| lower[cursor..].starts_with(**sep));
        match hit {
            Some(sep) => {
                parts.push(artist[start..cursor].trim());
                cursor += sep.len();
                start = cursor;
            }
            None => {
                cursor += artist[cursor..].chars().next().map_or(1, char::len_utf8);
            }
        }
    }
    parts.push(artist[start..].trim());

    let mut out: Vec<String> = Vec::new();
    for part in parts {
        if part.is_empty() || out.iter().any(|p| normalize(p) == normalize(part)) {
            continue;
        }
        out.push(part.to_string());
    }
    out
}

/// Conservative romanization folding for >= 6-char tokens (e.g. `eiichirou` == `eiichiro`,
/// `yuukyuu` == `yukyu`), applied only when direct normalized strings differ.
pub(super) fn fold_romanization(norm: &str) -> String {
    norm.split_whitespace()
        .map(|tok| {
            if tok.len() >= 6 {
                tok.replace("ou", "o").replace("uu", "u")
            } else {
                tok.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub(super) fn strip_generic_tokens(norm: &str) -> String {
    norm.split_whitespace()
        .filter(|t| !GENERIC_PREFIX_TOKENS.contains(t))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Whether the artist tag says nothing useful ("Unknown Artist", "Various Artists", empty).
pub fn is_neutral_artist(artist: &str) -> bool {
    NEUTRAL_ARTISTS.contains(&normalize(artist).as_str())
}

/// Whether the album tag says nothing useful.
pub fn is_unknown_album(album: &str) -> bool {
    matches!(normalize(album).as_str(), "" | "unknown album")
}
