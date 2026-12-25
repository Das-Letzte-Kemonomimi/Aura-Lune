//! Pure JSON parsers for Jellyfin Items / Genres / Playlists responses.

use crate::model::{
    BrowseCategory, CatalogItem, CatalogItemKind, CollectionDetail, build_provider_cover_url,
};
use serde_json::Value;

const PROVIDER_ID: &str = "jellyfin";

pub const JELLYFIN_SHELVES: &[(&str, &str)] = &[
    ("__shelf:latest", "Recently Added"),
    ("__shelf:favorites", "Favorites"),
    ("__shelf:random", "Random Mix"),
];

fn item_cover_url(val: &Value) -> Option<String> {
    let id = val.get("Id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let has_primary = val
        .get("ImageTags")
        .and_then(|t| t.get("Primary"))
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());
    if has_primary {
        return Some(build_provider_cover_url(PROVIDER_ID, id));
    }
    let album_id = val
        .get("AlbumId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let has_album_tag = val
        .get("AlbumPrimaryImageTag")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.is_empty());
    match (album_id, has_album_tag) {
        (Some(aid), true) => Some(build_provider_cover_url(PROVIDER_ID, aid)),
        _ => None,
    }
}

fn ticks_to_ms(val: &Value) -> Option<u64> {
    val.get("RunTimeTicks")
        .and_then(Value::as_u64)
        .map(|ticks| ticks / 10_000)
}

fn joined_artists(val: &Value) -> Option<String> {
    if let Some(arr) = val.get("Artists").and_then(Value::as_array) {
        let names: Vec<&str> = arr
            .iter()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if !names.is_empty() {
            return Some(names.join(", "));
        }
    }
    val.get("AlbumArtist")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub fn parse_item(val: &Value) -> Option<CatalogItem> {
    let id = val.get("Id")?.as_str()?.trim();
    if id.is_empty() {
        return None;
    }
    let raw_type = val.get("Type").and_then(Value::as_str).unwrap_or("");
    let kind = match raw_type {
        "Audio" => CatalogItemKind::Track,
        "MusicAlbum" => CatalogItemKind::Album,
        "MusicArtist" => CatalogItemKind::Artist,
        "Playlist" => CatalogItemKind::Playlist,
        _ => return None,
    };
    let title = val
        .get("Name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Untitled")
        .to_string();

    let subtitle = match kind {
        CatalogItemKind::Artist => val
            .get("AlbumCount")
            .and_then(Value::as_u64)
            .map(|c| format!("{c} albums")),
        CatalogItemKind::Playlist => val
            .get("ChildCount")
            .and_then(Value::as_u64)
            .map(|c| format!("{c} tracks")),
        _ => joined_artists(val),
    };

    let album = if kind == CatalogItemKind::Track {
        val.get("Album")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    } else {
        None
    };

    Some(CatalogItem {
        id: id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind,
        title,
        subtitle,
        album,
        duration_ms: ticks_to_ms(val),
        cover_url: item_cover_url(val),
        explicit: false,
        browse_params: None,
    })
}

/// Whether an item is one the app lists as a track.
pub fn is_track(val: &Value) -> bool {
    parse_item(val).is_some_and(|item| item.kind == CatalogItemKind::Track)
}

/// The rows of an item list, readable or not.
pub fn item_rows(body: &Value) -> &[Value] {
    body.get("Items")
        .and_then(Value::as_array)
        .or_else(|| body.as_array())
        .map_or(&[], Vec::as_slice)
}

pub fn parse_items_array(body: &Value) -> Vec<CatalogItem> {
    item_rows(body).iter().filter_map(parse_item).collect()
}

pub fn parse_genres_to_categories(body: &Value) -> Vec<BrowseCategory> {
    let mut categories: Vec<BrowseCategory> = JELLYFIN_SHELVES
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

    if let Some(arr) = body.get("Items").and_then(Value::as_array) {
        for g in arr {
            let Some(name) = g
                .get("Name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let id = g
                .get("Id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|raw| format!("genre:{raw}"))
                .unwrap_or_else(|| format!("genre:{name}"));
            categories.push(BrowseCategory {
                id,
                provider_id: PROVIDER_ID.to_string(),
                title: name.to_string(),
                params: Some(name.to_string()),
                cover_url: item_cover_url(g),
                section: Some("Genres".to_string()),
                accent_color: None,
            });
        }
    }

    categories
}

pub fn parse_collection_detail(
    meta: Option<&Value>,
    tracks_body: &Value,
    kind: CatalogItemKind,
    external_id: &str,
) -> CollectionDetail {
    let parsed_meta = meta.and_then(parse_item);
    let title = parsed_meta
        .as_ref()
        .map(|m| m.title.clone())
        .unwrap_or_else(|| match kind {
            CatalogItemKind::Album => "Album".to_string(),
            CatalogItemKind::Playlist => "Playlist".to_string(),
            CatalogItemKind::Artist => "Artist".to_string(),
            CatalogItemKind::Track => "Track".to_string(),
        });
    let subtitle = parsed_meta
        .as_ref()
        .and_then(|m| m.subtitle.clone())
        .or_else(|| (kind == CatalogItemKind::Artist).then(|| "Top songs".to_string()));
    let cover_url = parsed_meta.as_ref().and_then(|m| m.cover_url.clone());
    // Playlist removal counts positions in this list: see `is_track`.
    let tracks: Vec<CatalogItem> = parse_items_array(tracks_body)
        .into_iter()
        .filter(|t| t.kind == CatalogItemKind::Track)
        .collect();

    CollectionDetail {
        id: external_id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind,
        title,
        subtitle,
        cover_url,
        tracks,
    }
}
