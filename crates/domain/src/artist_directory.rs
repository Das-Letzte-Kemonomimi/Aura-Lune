//! The artists of a whole library: one key and one display name per person or act.
//!
//! [`crate::artist_credit`] reads one tag on its own. Whether `A, B` is two people or one act, which
//! spelling names an artist, and which artists the listener merged can only be told from all tags
//! together, so [`ArtistDirectory`] decides it once for artists and album artists alike.

use crate::album_grouping::{UNKNOWN_ARTIST, VARIOUS_ARTISTS, is_various_artists};
use crate::artist_credit::{
    Credit, CreditRole, artist_match_key, parse_artist_credits, pick_display_name,
};
use std::collections::{BTreeMap, HashMap, HashSet};

/// Two artists the listener declared to be one: `alias_name` is shown as `target_name`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArtistAlias {
    pub alias_name: String,
    pub target_name: String,
}

/// One canonical artist credited on a track.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct DirectoryCredit {
    pub key: String,
    pub role: CreditRole,
}

/// The key and display name of an artist.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CanonicalArtist {
    pub key: String,
    pub name: String,
}

/// Spellings of each artist key with how often each one occurs.
type Spellings = BTreeMap<String, HashMap<String, usize>>;

/// Every artist of a library, see the module docs.
#[derive(Debug, Default)]
pub struct ArtistDirectory {
    /// Keys of names credited without company, which a list of names may be split into.
    known: HashSet<String>,
    /// Alias key to the key of its final target.
    aliases: HashMap<String, String>,
    /// Display name per key of the artists credited on tracks.
    names: BTreeMap<String, String>,
    /// Display name per key of the album artists that no track credits.
    album_names: HashMap<String, String>,
    merged_spellings: usize,
}

impl ArtistDirectory {
    /// Builds the directory from the raw `ARTIST` and `ALBUMARTIST` tags with their number of
    /// tracks, and the artists merged by the listener.
    pub fn build<'a>(
        artist_tags: impl IntoIterator<Item = (&'a str, usize)>,
        album_artist_tags: impl IntoIterator<Item = (&'a str, usize)>,
        aliases: &[ArtistAlias],
    ) -> Self {
        let parsed: Vec<(Vec<Credit>, usize)> = artist_tags
            .into_iter()
            .map(|(raw, count)| (parse_artist_credits(raw), count))
            .collect();

        let mut directory = Self {
            aliases: final_targets(aliases),
            ..Self::default()
        };
        directory.known = parsed
            .iter()
            .flat_map(|(credits, _)| credits)
            .filter(|credit| NameList::parse(&credit.name).is_none())
            .map(|credit| artist_match_key(&credit.name))
            .chain(
                directory
                    .aliases
                    .iter()
                    .flat_map(|(alias, target)| [alias.clone(), target.clone()]),
            )
            .collect();

        let mut spellings = Spellings::new();
        for (credits, count) in &parsed {
            for (key, name, _) in directory.resolve(credits) {
                add_spelling(&mut spellings, key, name, *count);
            }
        }
        directory.merged_spellings = spellings.values().map(|s| s.len() - 1).sum();
        directory.names = spellings
            .iter()
            .map(|(key, names)| (key.clone(), most_frequent(names)))
            .collect();

        let mut album_spellings = Spellings::new();
        for (raw, count) in album_artist_tags {
            let name = raw.trim();
            let key = directory.key_of(name);
            if !key.is_empty() && !directory.names.contains_key(&key) {
                add_spelling(&mut album_spellings, key, name.to_string(), count);
            }
        }
        directory.album_names = album_spellings
            .iter()
            .map(|(key, names)| (key.clone(), most_frequent(names)))
            .collect();

        // The name the listener chose wins over the most frequent spelling.
        let targets: HashSet<String> = directory.aliases.values().cloned().collect();
        for alias in aliases {
            let key = artist_match_key(&alias.target_name);
            if !targets.contains(&key) {
                continue;
            }
            let name = alias.target_name.trim().to_string();
            match directory.names.get_mut(&key) {
                Some(shown) => *shown = name,
                None => {
                    directory.album_names.insert(key, name);
                }
            }
        }
        directory
    }

    /// The canonical artists of a raw `ARTIST` tag, in credit order, each once per role.
    pub fn credits(&self, raw: &str) -> Vec<DirectoryCredit> {
        let mut seen = HashSet::new();
        self.resolve(&parse_artist_credits(raw))
            .into_iter()
            .map(|(key, _, role)| DirectoryCredit { key, role })
            .filter(|credit| seen.insert(credit.clone()))
            .collect()
    }

    /// The artist a whole name stands for, as an album artist: it is never split into people.
    pub fn canonical(&self, name: &str) -> CanonicalArtist {
        let name = name.trim();
        let fixed = if name.is_empty() {
            Some(UNKNOWN_ARTIST)
        } else {
            is_various_artists(name).then_some(VARIOUS_ARTISTS)
        };
        if let Some(fixed) = fixed {
            return CanonicalArtist {
                key: artist_match_key(fixed),
                name: fixed.to_string(),
            };
        }
        let key = self.key_of(name);
        let shown = self
            .names
            .get(&key)
            .or_else(|| self.album_names.get(&key))
            .map_or(name, String::as_str)
            .to_string();
        CanonicalArtist { key, name: shown }
    }

    /// The display name of an artist credited on a track.
    pub fn display_name(&self, key: &str) -> Option<&str> {
        self.names.get(key).map(String::as_str)
    }

    /// `(key, display name)` of every artist credited on a track, by key.
    pub fn artists(&self) -> impl Iterator<Item = (&str, &str)> {
        self.names
            .iter()
            .map(|(key, name)| (key.as_str(), name.as_str()))
    }

    /// How many spellings were joined into another one of the same artist.
    pub fn merged_spellings(&self) -> usize {
        self.merged_spellings
    }

    /// The match key of a name after merged artists are followed.
    fn key_of(&self, name: &str) -> String {
        let key = artist_match_key(name);
        self.aliases.get(&key).cloned().unwrap_or(key)
    }

    /// Splits lists of known people and gives `(key, spelling, role)` per credit.
    fn resolve(&self, credits: &[Credit]) -> Vec<(String, String, CreditRole)> {
        credits
            .iter()
            .flat_map(|credit| {
                let names = match NameList::parse(&credit.name) {
                    Some(list) if list.is_split_by(&self.known) => list.names,
                    _ => vec![credit.name.as_str()],
                };
                names
                    .into_iter()
                    .map(|name| (self.key_of(name), name.to_string(), credit.role))
            })
            .filter(|(key, ..)| !key.is_empty())
            .collect()
    }
}

/// A credit that names several people or one act: `A, B`, `A・B`, `A & B`.
struct NameList<'a> {
    names: Vec<&'a str>,
    /// `&` belongs to an act's name more often than a comma does.
    has_ampersand: bool,
}

impl<'a> NameList<'a> {
    /// `None` when the credit holds a single name.
    fn parse(credit: &'a str) -> Option<Self> {
        let mut names = Vec::new();
        let mut has_ampersand = false;
        let mut start = 0;
        for (at, c) in credit.char_indices() {
            let end = at + c.len_utf8();
            let separates = match c {
                // Not the one in `10,000 Maniacs`.
                ',' => !credit[end..].starts_with(|next: char| next.is_ascii_digit()),
                '・' => true,
                '&' => credit[..at].ends_with(' ') && credit[end..].starts_with(' '),
                _ => false,
            };
            if separates {
                has_ampersand |= c == '&';
                names.push(credit[start..at].trim());
                start = end;
            }
        }
        names.push(credit[start..].trim());
        names.retain(|name| !name.is_empty());
        (names.len() > 1).then_some(Self {
            names,
            has_ampersand,
        })
    }

    /// Whether the names are people of their own: one known name is enough in a list, while an
    /// `&` needs all of them.
    fn is_split_by(&self, known: &HashSet<String>) -> bool {
        let mut is_known = self
            .names
            .iter()
            .map(|name| known.contains(&artist_match_key(name)));
        if self.has_ampersand {
            is_known.all(|k| k)
        } else {
            is_known.any(|k| k)
        }
    }
}

fn add_spelling(spellings: &mut Spellings, key: String, name: String, count: usize) {
    *spellings.entry(key).or_default().entry(name).or_default() += count;
}

fn most_frequent(names: &HashMap<String, usize>) -> String {
    pick_display_name(names.iter().map(|(name, count)| (name.as_str(), *count))).to_string()
}

/// Alias key to the key at the end of its chain. An alias that leads back to itself is dropped.
fn final_targets(aliases: &[ArtistAlias]) -> HashMap<String, String> {
    let direct: HashMap<String, String> = aliases
        .iter()
        .map(|alias| {
            (
                artist_match_key(&alias.alias_name),
                artist_match_key(&alias.target_name),
            )
        })
        .filter(|(alias, target)| !alias.is_empty() && !target.is_empty() && alias != target)
        .collect();
    direct
        .keys()
        .filter_map(|alias| {
            let mut target = &direct[alias];
            for _ in 0..direct.len() {
                match direct.get(target) {
                    Some(next) => target = next,
                    None => return Some((alias.clone(), target.clone())),
                }
            }
            None
        })
        .collect()
}
