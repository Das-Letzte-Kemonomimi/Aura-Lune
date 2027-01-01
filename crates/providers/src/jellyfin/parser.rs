//! Reading the JSON answers of a Jellyfin server.

use crate::json::{owned, rows, text};
use crate::model::{
    BrowseCategory, CatalogItem, CatalogItemKind, CollectionDetail, build_provider_cover_url,
};
use serde_json::Value;

const PROVIDER_ID: &str = "jellyfin";

/// Shelves of the app's own, shown before the genres of the server.
const SHELVES: [(&str, &str); 3] = [
    ("__shelf:latest", "Recently Added"),
    ("__shelf:favorites", "Favorites"),
    ("__shelf:random", "Random Mix"),
];

/// The item's own picture, or else that of its album.
fn cover_url(item: &Value) -> Option<String> {
    let owner = if text(&item["ImageTags"]["Primary"]).is_some() {
        &item["Id"]
    } else if text(&item["AlbumPrimaryImageTag"]).is_some() {
        &item["AlbumId"]
    } else {
        return None;
    };
    text(owner).map(|id| build_provider_cover_url(PROVIDER_ID, id))
}

fn joined_artists(item: &Value) -> Option<String> {
    let names: Vec<&str> = rows(&item["Artists"]).iter().filter_map(text).collect();
    if names.is_empty() {
        owned(&item["AlbumArtist"])
    } else {
        Some(names.join(", "))
    }
}

pub fn parse_item(item: &Value) -> Option<CatalogItem> {
    let kind = match item["Type"].as_str()? {
        "Audio" => CatalogItemKind::Track,
        "MusicAlbum" => CatalogItemKind::Album,
        "MusicArtist" => CatalogItemKind::Artist,
        "Playlist" => CatalogItemKind::Playlist,
        _ => return None,
    };
    let count = |name: &str, unit: &str| item[name].as_u64().map(|n| format!("{n} {unit}"));
    let title = text(&item["Name"]).unwrap_or("Untitled");
    Some(CatalogItem {
        subtitle: match kind {
            CatalogItemKind::Artist => count("AlbumCount", "albums"),
            CatalogItemKind::Playlist => count("ChildCount", "tracks"),
            CatalogItemKind::Track | CatalogItemKind::Album => joined_artists(item),
        },
        album: owned(&item["Album"]).filter(|_| kind == CatalogItemKind::Track),
        duration_ms: item["RunTimeTicks"].as_u64().map(|ticks| ticks / 10_000),
        cover_url: cover_url(item),
        ..CatalogItem::new(PROVIDER_ID, kind, text(&item["Id"])?, title)
    })
}

/// Whether an item is one the app lists as a track.
pub fn is_track(item: &Value) -> bool {
    parse_item(item).is_some_and(|item| item.kind == CatalogItemKind::Track)
}

/// The items of an answer that the app can show.
pub fn parse_items(body: &Value) -> Vec<CatalogItem> {
    rows(&body["Items"]).iter().filter_map(parse_item).collect()
}

pub fn parse_genres_to_categories(body: &Value) -> Vec<BrowseCategory> {
    let shelves = SHELVES.map(|(id, title)| BrowseCategory::shelf(PROVIDER_ID, id, title));
    let genres = rows(&body["Items"]).iter().filter_map(|genre| {
        let name = text(&genre["Name"])?;
        let id = text(&genre["Id"]).unwrap_or(name);
        Some(BrowseCategory {
            cover_url: cover_url(genre),
            ..BrowseCategory::genre(PROVIDER_ID, id, name)
        })
    });
    shelves.into_iter().chain(genres).collect()
}

/// The page of an album, playlist or artist. Without its own item `meta` it still lists the
/// tracks.
pub fn parse_collection_detail(
    meta: Option<&Value>,
    tracks: &Value,
    kind: CatalogItemKind,
    external_id: &str,
) -> CollectionDetail {
    let untitled = match kind {
        CatalogItemKind::Album => "Album",
        CatalogItemKind::Playlist => "Playlist",
        CatalogItemKind::Artist => "Artist",
        CatalogItemKind::Track => "Track",
    };
    let meta = meta
        .and_then(parse_item)
        .unwrap_or_else(|| CatalogItem::new(PROVIDER_ID, kind, external_id, untitled));
    let top_songs = (kind == CatalogItemKind::Artist).then(|| "Top songs".to_string());
    // Playlist removal counts positions in this list: see `is_track`.
    let mut tracks = parse_items(tracks);
    tracks.retain(|track| track.kind == CatalogItemKind::Track);

    CollectionDetail {
        id: external_id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind,
        title: meta.title,
        subtitle: meta.subtitle.or(top_songs),
        cover_url: meta.cover_url,
        tracks,
    }
}
