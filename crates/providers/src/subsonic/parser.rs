//! Pure JSON parsers for Subsonic / OpenSubsonic REST API (`f=json`).

use crate::model::{
    build_provider_cover_url, BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind,
    CollectionDetail,
};
use crate::ProviderError;
use serde_json::Value;

const PROVIDER_ID: &str = "navidrome";

/// Synthetic discovery shelves shown alongside server genres in `"Browse all"`.
pub const SMART_SHELVES: &[(&str, &str)] = &[
    ("__shelf:newest", "Recently Added"),
    ("__shelf:recent", "Recently Played"),
    ("__shelf:frequent", "Most Played"),
    ("__shelf:starred", "Favorites"),
    ("__shelf:random", "Random Mix"),
];

pub fn unwrap_subsonic_response(body: &Value) -> Result<&Value, ProviderError> {
    let root = body.get("subsonic-response").ok_or_else(|| {
        ProviderError::Network("Invalid Subsonic response: missing 'subsonic-response'".to_string())
    })?;
    let status = root.get("status").and_then(Value::as_str).unwrap_or("");
    if status == "failed" {
        let err = root.get("error");
        let code = err.and_then(|e| e.get("code")).and_then(Value::as_u64);
        let msg = err
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("Subsonic request failed");
        return match code {
            Some(40) | Some(41) | Some(50) => Err(ProviderError::Auth(format!(
                "Navidrome authentication error: {msg}"
            ))),
            Some(70) => Err(ProviderError::NotFound(msg.to_string())),
            _ => Err(ProviderError::Network(format!("Navidrome error: {msg}"))),
        };
    }
    if status != "ok" {
        return Err(ProviderError::Network(format!(
            "Unexpected Subsonic status: '{status}'"
        )));
    }
    Ok(root)
}

fn cover_url_from_val(val: &Value) -> Option<String> {
    val.get("coverArt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|id| build_provider_cover_url(PROVIDER_ID, id))
}

pub fn parse_song(song: &Value) -> Option<CatalogItem> {
    let id = song.get("id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let title = song
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Untitled")
        .to_string();
    let artist = song
        .get("artist")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let album = song
        .get("album")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let duration_ms = song
        .get("duration")
        .and_then(Value::as_u64)
        .map(|s| s.saturating_mul(1000));

    Some(CatalogItem {
        id: id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Track,
        title,
        subtitle: artist,
        album,
        duration_ms,
        cover_url: cover_url_from_val(song),
        explicit: false,
        browse_params: None,
    })
}

pub fn parse_album(album: &Value) -> Option<CatalogItem> {
    let id = album.get("id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let title = album
        .get("name")
        .or_else(|| album.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("Untitled Album")
        .to_string();
    let artist = album
        .get("artist")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let duration_ms = album
        .get("duration")
        .and_then(Value::as_u64)
        .map(|s| s.saturating_mul(1000));

    Some(CatalogItem {
        id: id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Album,
        title,
        subtitle: artist,
        album: None,
        duration_ms,
        cover_url: cover_url_from_val(album),
        explicit: false,
        browse_params: None,
    })
}

pub fn parse_artist(artist: &Value) -> Option<CatalogItem> {
    let id = artist.get("id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let name = artist
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Unknown Artist")
        .to_string();
    let album_count = artist.get("albumCount").and_then(Value::as_u64);
    let subtitle = album_count.map(|c| format!("{c} albums"));

    Some(CatalogItem {
        id: id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Artist,
        title: name,
        subtitle,
        album: None,
        duration_ms: None,
        cover_url: cover_url_from_val(artist),
        explicit: false,
        browse_params: None,
    })
}

pub fn parse_playlist(pl: &Value) -> Option<CatalogItem> {
    let id = pl.get("id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let title = pl
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Playlist")
        .to_string();
    let owner = pl
        .get("owner")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let count = pl.get("songCount").and_then(Value::as_u64);
    let subtitle = match (owner, count) {
        (Some(o), Some(c)) => Some(format!("{o} · {c} tracks")),
        (Some(o), None) => Some(o.to_string()),
        (None, Some(c)) => Some(format!("{c} tracks")),
        (None, None) => None,
    };
    let duration_ms = pl
        .get("duration")
        .and_then(Value::as_u64)
        .map(|s| s.saturating_mul(1000));

    Some(CatalogItem {
        id: id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Playlist,
        title,
        subtitle,
        album: None,
        duration_ms,
        cover_url: cover_url_from_val(pl),
        explicit: false,
        browse_params: None,
    })
}

pub fn parse_search3(
    body: &Value,
    filter_kind: Option<CatalogItemKind>,
) -> Result<Vec<CatalogItem>, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let Some(res) = root.get("searchResult3") else {
        return Ok(Vec::new());
    };
    let mut items = Vec::new();
    let include_songs = filter_kind.is_none() || filter_kind == Some(CatalogItemKind::Track);
    let include_albums = filter_kind.is_none() || filter_kind == Some(CatalogItemKind::Album);
    let include_artists = filter_kind.is_none() || filter_kind == Some(CatalogItemKind::Artist);

    if include_songs {
        if let Some(songs) = res.get("song").and_then(Value::as_array) {
            items.extend(songs.iter().filter_map(parse_song));
        }
    }
    if include_albums {
        if let Some(albums) = res.get("album").and_then(Value::as_array) {
            items.extend(albums.iter().filter_map(parse_album));
        }
    }
    if include_artists {
        if let Some(artists) = res.get("artist").and_then(Value::as_array) {
            items.extend(artists.iter().filter_map(parse_artist));
        }
    }
    Ok(items)
}

pub fn parse_playlists_filtered(
    body: &Value,
    query_lower: &str,
    limit: usize,
) -> Result<Vec<CatalogItem>, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let Some(arr) = root
        .get("playlists")
        .and_then(|p| p.get("playlist"))
        .and_then(Value::as_array)
    else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for pl in arr {
        let Some(item) = parse_playlist(pl) else {
            continue;
        };
        if query_lower.is_empty() || item.title.to_ascii_lowercase().contains(query_lower) {
            out.push(item);
            if out.len() >= limit {
                break;
            }
        }
    }
    Ok(out)
}

pub fn parse_genres_to_categories(body: &Value) -> Result<Vec<BrowseCategory>, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let mut categories: Vec<BrowseCategory> = SMART_SHELVES
        .iter()
        .map(|(id, title)| BrowseCategory {
            id: (*id).to_string(),
            provider_id: PROVIDER_ID.to_string(),
            title: (*title).to_string(),
            params: None,
            cover_url: None,
            section: Some("Discover".to_string()),
            accent_color: None,
        })
        .collect();

    if let Some(genres) = root
        .get("genres")
        .and_then(|g| g.get("genre"))
        .and_then(Value::as_array)
    {
        for g in genres {
            let Some(name) = g.get("value").and_then(Value::as_str).map(str::trim) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            categories.push(BrowseCategory {
                id: format!("genre:{name}"),
                provider_id: PROVIDER_ID.to_string(),
                title: name.to_string(),
                params: Some(name.to_string()),
                cover_url: None,
                section: Some("Genres".to_string()),
                accent_color: None,
            });
        }
    }
    Ok(categories)
}

pub fn parse_album_list2_section(
    body: &Value,
    section_id: &str,
    title: &str,
) -> Result<BrowseSection, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let albums = root
        .get("albumList2")
        .and_then(|a| a.get("album"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_album).collect())
        .unwrap_or_default();
    Ok(BrowseSection {
        id: section_id.to_string(),
        title: title.to_string(),
        items: albums,
    })
}

pub fn parse_songs_by_genre_section(
    body: &Value,
    section_id: &str,
    title: &str,
) -> Result<BrowseSection, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let songs = root
        .get("songsByGenre")
        .and_then(|s| s.get("song"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(BrowseSection {
        id: section_id.to_string(),
        title: title.to_string(),
        items: songs,
    })
}

pub fn parse_starred2_sections(body: &Value) -> Result<Vec<BrowseSection>, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let Some(starred) = root.get("starred2") else {
        return Ok(Vec::new());
    };
    let mut sections = Vec::new();
    if let Some(songs) = starred.get("song").and_then(Value::as_array) {
        let items: Vec<_> = songs.iter().filter_map(parse_song).collect();
        if !items.is_empty() {
            sections.push(BrowseSection {
                id: "starred-songs".to_string(),
                title: "Songs".to_string(),
                items,
            });
        }
    }
    if let Some(albums) = starred.get("album").and_then(Value::as_array) {
        let items: Vec<_> = albums.iter().filter_map(parse_album).collect();
        if !items.is_empty() {
            sections.push(BrowseSection {
                id: "starred-albums".to_string(),
                title: "Albums".to_string(),
                items,
            });
        }
    }
    Ok(sections)
}

pub fn parse_random_songs_section(body: &Value) -> Result<BrowseSection, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let songs = root
        .get("randomSongs")
        .and_then(|r| r.get("song"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(BrowseSection {
        id: "random-songs".to_string(),
        title: "Songs".to_string(),
        items: songs,
    })
}

pub fn parse_album_detail(body: &Value) -> Result<CollectionDetail, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let album = root
        .get("album")
        .ok_or_else(|| ProviderError::NotFound("Album not found".to_string()))?;
    let id = album
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = album
        .get("name")
        .or_else(|| album.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("Album")
        .to_string();
    let subtitle = album
        .get("artist")
        .and_then(Value::as_str)
        .map(str::to_string);
    let cover_url = cover_url_from_val(album);
    let tracks = album
        .get("song")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(CollectionDetail {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Album,
        title,
        subtitle,
        cover_url,
        tracks,
    })
}

pub fn parse_playlist_detail(body: &Value) -> Result<CollectionDetail, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let pl = root
        .get("playlist")
        .ok_or_else(|| ProviderError::NotFound("Playlist not found".to_string()))?;
    let id = pl
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = pl
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Playlist")
        .to_string();
    let subtitle = pl.get("owner").and_then(Value::as_str).map(str::to_string);
    let cover_url = cover_url_from_val(pl);
    let tracks = pl
        .get("entry")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(CollectionDetail {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Playlist,
        title,
        subtitle,
        cover_url,
        tracks,
    })
}

pub fn parse_artist_detail(
    artist_body: &Value,
    top_songs_body: Option<&Value>,
) -> Result<CollectionDetail, ProviderError> {
    let root = unwrap_subsonic_response(artist_body)?;
    let artist = root
        .get("artist")
        .ok_or_else(|| ProviderError::NotFound("Artist not found".to_string()))?;
    let id = artist
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = artist
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Artist")
        .to_string();
    let cover_url = cover_url_from_val(artist);

    let mut tracks: Vec<CatalogItem> = Vec::new();
    if let Some(top_val) = top_songs_body {
        if let Ok(top_root) = unwrap_subsonic_response(top_val) {
            if let Some(arr) = top_root
                .get("topSongs")
                .and_then(|t| t.get("song"))
                .and_then(Value::as_array)
            {
                tracks.extend(arr.iter().filter_map(parse_song));
            }
        }
    }
    Ok(CollectionDetail {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Artist,
        title,
        subtitle: Some("Top songs".to_string()),
        cover_url,
        tracks,
    })
}
