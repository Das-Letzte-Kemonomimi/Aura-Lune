//! Reading the JSON answers of a Subsonic / OpenSubsonic server (`f=json`).

use crate::ProviderError;
use crate::json::{owned, rows, text};
use crate::model::{
    BrowseCategory, CatalogItem, CatalogItemKind, CollectionDetail, build_provider_cover_url,
};
use serde_json::Value;

const PROVIDER_ID: &str = "navidrome";

/// Shelves of the app's own, shown before the genres of the server.
const SHELVES: [(&str, &str); 5] = [
    ("__shelf:newest", "Recently Added"),
    ("__shelf:recent", "Recently Played"),
    ("__shelf:frequent", "Most Played"),
    ("__shelf:starred", "Favorites"),
    ("__shelf:random", "Random Mix"),
];

/// The `subsonic-response` of an answer. Failures arrive as HTTP 200 with `status: "failed"`, so
/// the body decides whether a request worked.
pub fn subsonic_response(mut body: Value) -> Result<Value, ProviderError> {
    let root = body
        .get_mut("subsonic-response")
        .map(Value::take)
        .ok_or_else(|| {
            ProviderError::Network(
                "Invalid Subsonic response: missing 'subsonic-response'".to_string(),
            )
        })?;
    match root["status"].as_str().unwrap_or_default() {
        "ok" => Ok(root),
        "failed" => {
            let error = &root["error"];
            let message = error["message"]
                .as_str()
                .unwrap_or("Subsonic request failed");
            Err(match error["code"].as_u64() {
                Some(40 | 41 | 50) => {
                    ProviderError::Auth(format!("Navidrome authentication error: {message}"))
                }
                Some(70) => ProviderError::NotFound(message.to_string()),
                _ => ProviderError::Network(format!("Navidrome error: {message}")),
            })
        }
        status => Err(ProviderError::Network(format!(
            "Unexpected Subsonic status: '{status}'"
        ))),
    }
}

fn cover_url(row: &Value) -> Option<String> {
    text(&row["coverArt"]).map(|id| build_provider_cover_url(PROVIDER_ID, id))
}

/// Songs have a `title`, everything else a `name`; older servers give albums a `title` too.
fn name(row: &Value) -> Option<&str> {
    text(&row["name"]).or_else(|| text(&row["title"]))
}

fn subtitle(kind: CatalogItemKind, row: &Value) -> Option<String> {
    match kind {
        CatalogItemKind::Track | CatalogItemKind::Album => owned(&row["artist"]),
        CatalogItemKind::Artist => row["albumCount"]
            .as_u64()
            .map(|count| format!("{count} albums")),
        CatalogItemKind::Playlist => {
            let count = row["songCount"]
                .as_u64()
                .map(|count| format!("{count} tracks"));
            let parts: Vec<String> = owned(&row["owner"]).into_iter().chain(count).collect();
            (!parts.is_empty()).then(|| parts.join(" · "))
        }
    }
}

pub fn parse_item(kind: CatalogItemKind, row: &Value) -> Option<CatalogItem> {
    let untitled = match kind {
        CatalogItemKind::Track => "Untitled",
        CatalogItemKind::Album => "Untitled Album",
        CatalogItemKind::Artist => "Unknown Artist",
        CatalogItemKind::Playlist => "Playlist",
    };
    let title = name(row).unwrap_or(untitled);
    Some(CatalogItem {
        subtitle: subtitle(kind, row),
        album: owned(&row["album"]).filter(|_| kind == CatalogItemKind::Track),
        duration_ms: row["duration"].as_u64().map(|s| s.saturating_mul(1000)),
        cover_url: cover_url(row),
        ..CatalogItem::new(PROVIDER_ID, kind, text(&row["id"])?, title)
    })
}

/// The items of `list`, an array of one kind.
pub fn parse_items(kind: CatalogItemKind, list: &Value) -> Vec<CatalogItem> {
    rows(list)
        .iter()
        .filter_map(|row| parse_item(kind, row))
        .collect()
}

/// The songs, albums and artists of a `search3` answer.
pub fn parse_search3(response: &Value) -> Vec<CatalogItem> {
    let found = &response["searchResult3"];
    [
        (CatalogItemKind::Track, "song"),
        (CatalogItemKind::Album, "album"),
        (CatalogItemKind::Artist, "artist"),
    ]
    .into_iter()
    .flat_map(|(kind, list)| parse_items(kind, &found[list]))
    .collect()
}

pub fn parse_genres_to_categories(response: &Value) -> Vec<BrowseCategory> {
    let shelves = SHELVES.map(|(id, title)| BrowseCategory::shelf(PROVIDER_ID, id, title));
    let genres = rows(&response["genres"]["genre"])
        .iter()
        .filter_map(|genre| text(&genre["value"]))
        .map(|name| BrowseCategory::genre(PROVIDER_ID, name, name));
    shelves.into_iter().chain(genres).collect()
}

/// The page of an album, playlist or artist from its `node` of an answer and its `tracks`.
pub fn parse_collection(
    kind: CatalogItemKind,
    node: &Value,
    tracks: &Value,
) -> Result<CollectionDetail, ProviderError> {
    let (label, subtitle) = match kind {
        CatalogItemKind::Album => ("Album", owned(&node["artist"])),
        CatalogItemKind::Playlist => ("Playlist", owned(&node["owner"])),
        CatalogItemKind::Artist => ("Artist", Some("Top songs".to_string())),
        CatalogItemKind::Track => return Err(crate::shared::track_is_no_collection()),
    };
    if node.is_null() {
        return Err(ProviderError::NotFound(format!("{label} not found")));
    }
    Ok(CollectionDetail {
        id: owned(&node["id"]).unwrap_or_default(),
        provider_id: PROVIDER_ID.to_string(),
        kind,
        title: name(node).unwrap_or(label).to_string(),
        subtitle,
        cover_url: cover_url(node),
        tracks: parse_items(CatalogItemKind::Track, tracks),
    })
}
