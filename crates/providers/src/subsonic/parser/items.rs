//! Songs, albums, artists and playlists, and the lists search returns.

use super::*;

pub(super) fn cover_url_from_val(val: &Value) -> Option<String> {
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

    if include_songs && let Some(songs) = res.get("song").and_then(Value::as_array) {
        items.extend(songs.iter().filter_map(parse_song));
    }
    if include_albums && let Some(albums) = res.get("album").and_then(Value::as_array) {
        items.extend(albums.iter().filter_map(parse_album));
    }
    if include_artists && let Some(artists) = res.get("artist").and_then(Value::as_array) {
        items.extend(artists.iter().filter_map(parse_artist));
    }
    Ok(items)
}

/// How many rows of `name` a `search3` answer holds, readable or not.
pub fn search3_row_count(body: &Value, name: &str) -> usize {
    body.pointer("/subsonic-response/searchResult3")
        .and_then(|res| res.get(name))
        .and_then(Value::as_array)
        .map_or(0, Vec::len)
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
