//! Album rows and the album each track belongs to.

use super::{AlbumRow, Library, TrackRow};
use crate::StorageError;
use crate::sql_helpers::prune_empty_albums_conn;
use domain::album_grouping::{
    album_dir_key, album_title_key, resolve_album_artist, split_disc_suffix,
};
use domain::artist_credit::{CreditRole, pick_display_name};
use domain::artist_directory::{ArtistDirectory, CanonicalArtist};
use sqlx::SqliteConnection;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// `(title key, artist key)`: what makes two tracks belong to one album.
type AlbumKey = (String, String);

struct Member<'a> {
    track: &'a TrackRow,
    /// The title of its album, without the disc once the discs are merged.
    title: &'a str,
    /// The disc that was in the title.
    disc: Option<u32>,
}

struct Group<'a> {
    artist: CanonicalArtist,
    members: Vec<Member<'a>>,
}

/// One album that has to change.
struct AlbumWrite {
    /// The row to use, `None` for a new one.
    target: Option<i64>,
    title: String,
    artist: String,
    year: Option<i64>,
    cover_path: Option<String>,
    remote_cover_url: Option<String>,
    release_mbid: Option<String>,
    /// Tracks that point to another album or name another album artist.
    moved: Vec<i64>,
    /// `(track, disc)` for tracks that had the disc only in the album title.
    discs: Vec<(i64, u32)>,
    /// The other rows the tracks come from.
    sources: Vec<i64>,
}

/// What has to change in `albums` and in the album columns of `tracks`.
pub(super) struct AlbumPlan {
    writes: Vec<AlbumWrite>,
    /// Rows that hold a name another row is about to take.
    vacated: Vec<i64>,
}

impl AlbumPlan {
    pub(super) fn of(library: &Library, directory: &ArtistDirectory) -> Self {
        let groups = merge_discs(group_tracks(library, directory));
        plan_writes(library, &groups)
    }

    pub(super) fn is_empty(&self) -> bool {
        self.writes.is_empty()
    }

    pub(super) fn len(&self) -> usize {
        self.writes.len()
    }

    pub(super) async fn apply(self, conn: &mut SqliteConnection) -> Result<(), StorageError> {
        // `(title, album_artist)` is unique, and one row may take over what another still holds.
        sqlx::query(
            "UPDATE albums SET title = char(1) || id
             WHERE id IN (SELECT value FROM json_each(?1));",
        )
        .bind(serde_json::to_string(&self.vacated)?)
        .execute(&mut *conn)
        .await?;

        let mut discs: Vec<(i64, u32)> = Vec::new();
        let mut old_rows: Vec<i64> = Vec::new();
        for write in &self.writes {
            let id = write.save_row(&mut *conn).await?;
            sqlx::query(
                "UPDATE tracks SET album_id = ?1, album_artist = ?2
                 WHERE id IN (SELECT value FROM json_each(?3));",
            )
            .bind(id)
            .bind(&write.artist)
            .bind(serde_json::to_string(&write.moved)?)
            .execute(&mut *conn)
            .await?;
            if !write.sources.is_empty() {
                // Keep a cover lookup record (cooldown) when the target has none yet: that of the
                // first source with one, in the order of `sources`.
                sqlx::query(
                    "UPDATE OR IGNORE cover_lookup_attempts SET album_id = ?1
                     WHERE album_id = (
                         SELECT c.album_id FROM json_each(?2) source
                         JOIN cover_lookup_attempts c ON c.album_id = source.value
                         ORDER BY source.key LIMIT 1
                     );",
                )
                .bind(id)
                .bind(serde_json::to_string(&write.sources)?)
                .execute(&mut *conn)
                .await?;
            }
            discs.extend(&write.discs);
            old_rows.extend(&write.sources);
        }
        if !discs.is_empty() {
            sqlx::query(
                "WITH discs AS (
                     SELECT json_extract(value, '$[0]') AS track_id,
                            json_extract(value, '$[1]') AS disc_no
                     FROM json_each(?1)
                 )
                 UPDATE tracks SET disc_no = discs.disc_no FROM discs
                 WHERE tracks.id = discs.track_id;",
            )
            .bind(serde_json::to_string(&discs)?)
            .execute(&mut *conn)
            .await?;
        }
        prune_empty_albums_conn(conn, &old_rows).await
    }
}

impl AlbumWrite {
    /// Renames the target row and fills its empty details, or adds a row. Returns the id.
    async fn save_row(&self, conn: &mut SqliteConnection) -> Result<i64, StorageError> {
        let sql = match self.target {
            Some(_) => {
                "UPDATE albums SET
                    title = ?2,
                    album_artist = ?3,
                    year = COALESCE(year, ?4),
                    cover_path = COALESCE(NULLIF(cover_path, ''), ?5),
                    remote_cover_url = COALESCE(NULLIF(remote_cover_url, ''), ?6),
                    release_mbid = COALESCE(NULLIF(release_mbid, ''), ?7)
                 WHERE id = ?1 RETURNING id;"
            }
            None => {
                "INSERT INTO albums
                    (id, title, album_artist, year, cover_path, remote_cover_url, release_mbid)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id;"
            }
        };
        let id = sqlx::query_scalar(sql)
            .bind(self.target)
            .bind(&self.title)
            .bind(&self.artist)
            .bind(self.year)
            .bind(&self.cover_path)
            .bind(&self.remote_cover_url)
            .bind(&self.release_mbid)
            .fetch_one(conn)
            .await?;
        Ok(id)
    }
}

/// Where an album artist comes from before albums are compared across the library.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Scope {
    /// Key of the `ALBUMARTIST` tag.
    Tag(String),
    /// Folder of the tracks without that tag.
    Folder(String),
}

/// Groups the tracks by title and resolved album artist.
fn group_tracks<'a>(
    library: &'a Library,
    directory: &ArtistDirectory,
) -> BTreeMap<AlbumKey, Group<'a>> {
    let titles: HashMap<i64, (&str, String)> = library
        .albums
        .iter()
        .map(|album| {
            (
                album.id,
                (album.title.as_str(), album_title_key(&album.title)),
            )
        })
        .collect();
    let mut tagged: HashMap<&str, CanonicalArtist> = HashMap::new();
    for track in &library.tracks {
        if let Some(tag) = album_artist_tag(track) {
            tagged
                .entry(tag)
                .or_insert_with(|| directory.canonical(tag));
        }
    }

    // The album artists tagged in each folder, per title: a track without the tag belongs to the
    // same album when there is exactly one.
    let mut folder_artists: HashMap<(&str, String), BTreeSet<&str>> = HashMap::new();
    for track in &library.tracks {
        let Some((_, title_key)) = track.album_id.and_then(|id| titles.get(&id)) else {
            continue;
        };
        if let Some(tag) = album_artist_tag(track) {
            folder_artists
                .entry((title_key, album_dir_key(&track.path)))
                .or_default()
                .insert(&tagged[tag].key);
        }
    }

    let mut scopes: BTreeMap<(&str, Scope), Vec<Member>> = BTreeMap::new();
    for track in &library.tracks {
        let Some((title, title_key)) = track.album_id.and_then(|id| titles.get(&id)) else {
            continue;
        };
        let scope = match album_artist_tag(track) {
            Some(tag) => Scope::Tag(tagged[tag].key.clone()),
            None => {
                let place = (title_key.as_str(), album_dir_key(&track.path));
                match folder_artists.get(&place) {
                    Some(keys) if keys.len() == 1 => {
                        Scope::Tag(keys.iter().copied().collect::<String>())
                    }
                    _ => Scope::Folder(place.1),
                }
            }
        };
        scopes.entry((title_key, scope)).or_default().push(Member {
            track,
            title,
            disc: None,
        });
    }

    let names_by_key: HashMap<&str, &CanonicalArtist> = tagged
        .values()
        .map(|artist| (artist.key.as_str(), artist))
        .collect();
    let mut groups: BTreeMap<AlbumKey, Group> = BTreeMap::new();
    for ((title_key, scope), members) in scopes {
        let artist = match &scope {
            Scope::Tag(key) => names_by_key[key.as_str()].clone(),
            Scope::Folder(_) => folder_artist(&members, directory),
        };
        groups
            .entry((title_key.to_string(), artist.key.clone()))
            .or_insert_with(|| Group {
                artist,
                members: Vec::new(),
            })
            .members
            .extend(members);
    }
    groups
}

fn album_artist_tag(track: &TrackRow) -> Option<&str> {
    track
        .album_artist_tag
        .as_deref()
        .map(str::trim)
        .filter(|tag| !tag.is_empty())
}

/// The album artist of tracks that share a folder and have no `ALBUMARTIST`.
fn folder_artist(members: &[Member], directory: &ArtistDirectory) -> CanonicalArtist {
    let compilation = members.iter().any(|m| m.track.is_compilation);
    let primaries: Vec<(String, String)> = members
        .iter()
        .map(|m| {
            directory
                .credits(&m.track.artist)
                .into_iter()
                .find(|credit| credit.role == CreditRole::Primary)
                .and_then(|credit| {
                    let name = directory.display_name(&credit.key)?.to_string();
                    Some((credit.key, name))
                })
                .unwrap_or_else(|| {
                    let artist = directory.canonical(&m.track.artist);
                    (artist.key, artist.name)
                })
        })
        .collect();
    directory.canonical(&resolve_album_artist(&[], compilation, &primaries))
}

/// Joins `OST [Disc 1]` and `OST [Disc 2]` of one artist. A single disc keeps its title, unless
/// the album without a disc in its title is there too.
fn merge_discs(groups: BTreeMap<AlbumKey, Group>) -> BTreeMap<AlbumKey, Group> {
    let disc_of = |group: &Group<'_>| {
        let (base, disc) = split_disc_suffix(group.members[0].title)?;
        Some((album_title_key(base), disc))
    };
    let mut discs: HashMap<AlbumKey, BTreeSet<u32>> = HashMap::new();
    for ((_, artist_key), group) in &groups {
        if let Some((base_key, disc)) = disc_of(group) {
            discs
                .entry((base_key, artist_key.clone()))
                .or_default()
                .insert(disc);
        }
    }
    let merged: HashSet<AlbumKey> = discs
        .into_iter()
        .filter(|(key, discs)| discs.len() > 1 || groups.contains_key(key))
        .map(|(key, _)| key)
        .collect();

    let mut out: BTreeMap<AlbumKey, Group> = BTreeMap::new();
    for (key, mut group) in groups {
        let base = disc_of(&group)
            .map(|(base_key, _)| (base_key, key.1.clone()))
            .filter(|base| merged.contains(base));
        if base.is_some() {
            for member in &mut group.members {
                if let Some((title, disc)) = split_disc_suffix(member.title) {
                    member.title = title;
                    member.disc = Some(disc);
                }
            }
        }
        match out.entry(base.unwrap_or(key)) {
            std::collections::btree_map::Entry::Occupied(mut album) => {
                album.get_mut().members.extend(group.members);
            }
            std::collections::btree_map::Entry::Vacant(album) => {
                album.insert(group);
            }
        }
    }
    out
}

fn filled(value: &Option<String>) -> Option<&String> {
    value.as_ref().filter(|v| !v.trim().is_empty())
}

fn plan_writes(library: &Library, groups: &BTreeMap<AlbumKey, Group>) -> AlbumPlan {
    let rows: HashMap<i64, &AlbumRow> = library.albums.iter().map(|a| (a.id, a)).collect();
    let row_by_name: HashMap<(&str, &str), i64> = library
        .albums
        .iter()
        .map(|a| ((a.title.as_str(), a.album_artist.as_str()), a.id))
        .collect();
    let in_use: HashSet<i64> = library.tracks.iter().filter_map(|t| t.album_id).collect();

    struct Wanted<'a> {
        title: &'a str,
        group: &'a Group<'a>,
        /// The rows its tracks are in: with a cover first, then the oldest.
        sources: Vec<&'a AlbumRow>,
        target: Option<i64>,
    }
    let mut wanted: Vec<Wanted> = groups
        .values()
        .map(|group| {
            let ids: BTreeSet<i64> = group
                .members
                .iter()
                .filter_map(|m| m.track.album_id)
                .collect();
            let mut sources: Vec<&AlbumRow> = ids.iter().map(|id| rows[id]).collect();
            sources.sort_by_key(|a| (filled(&a.cover_path).is_none(), a.id));
            Wanted {
                title: pick_display_name(group.members.iter().map(|m| (m.title, 1))),
                group,
                sources,
                target: None,
            }
        })
        .collect();

    // A row that already has the right name comes first, also one that a scan just emptied. The
    // other albums keep one of the rows they come from, so their id stays the same.
    let mut taken: HashSet<i64> = HashSet::new();
    for album in &mut wanted {
        let named = row_by_name.get(&(album.title, album.group.artist.name.as_str()));
        album.target = named.copied().filter(|id| {
            !in_use.contains(id) || album.sources.iter().any(|source| source.id == *id)
        });
        taken.extend(album.target);
    }
    for album in &mut wanted {
        if album.target.is_none() {
            let free = album.sources.iter().find(|row| !taken.contains(&row.id));
            album.target = free.map(|row| row.id);
            taken.extend(album.target);
        }
    }

    let mut writes = Vec::new();
    let mut vacated = Vec::new();
    for album in &wanted {
        let artist = album.group.artist.name.as_str();
        let members = &album.group.members;
        let is_named = album.target.is_some_and(|id| {
            let row = rows[&id];
            row.title == album.title && row.album_artist == artist
        });
        let moved: Vec<i64> = members
            .iter()
            .filter(|m| {
                m.track.album_id != album.target || m.track.album_artist.as_deref() != Some(artist)
            })
            .map(|m| m.track.id)
            .collect();
        let discs: Vec<(i64, u32)> = members
            .iter()
            .filter(|m| m.track.disc_no.is_none())
            .filter_map(|m| Some((m.track.id, m.disc?)))
            .collect();
        if is_named && moved.is_empty() && discs.is_empty() {
            continue;
        }
        if let Some(&holder) = row_by_name.get(&(album.title, artist))
            && album.target != Some(holder)
        {
            vacated.push(holder);
        }
        let first = |value: fn(&AlbumRow) -> &Option<String>| {
            album
                .sources
                .iter()
                .find_map(|row| filled(value(row)))
                .cloned()
        };
        writes.push(AlbumWrite {
            target: album.target,
            title: album.title.to_string(),
            artist: artist.to_string(),
            year: album.sources.iter().find_map(|row| row.year),
            cover_path: first(|row| &row.cover_path),
            remote_cover_url: first(|row| &row.remote_cover_url),
            release_mbid: first(|row| &row.release_mbid),
            moved,
            discs,
            sources: album
                .sources
                .iter()
                .map(|row| row.id)
                .filter(|id| Some(*id) != album.target)
                .collect(),
        });
    }
    AlbumPlan { writes, vacated }
}
