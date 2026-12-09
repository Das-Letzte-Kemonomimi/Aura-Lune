use super::helpers::{
    largest_thumbnail, parse_responsive_item, parse_two_row_item, runs_text, text_or_simple,
    PROVIDER_ID,
};
use crate::model::{BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail};
use serde_json::Value;

fn parse_left_stripe_color(btn: &Value) -> Option<String> {
    let raw = btn
        .get("solid")
        .and_then(|s| s.get("leftStripeColor"))
        .and_then(|v| v.as_u64().or_else(|| v.as_i64().map(|i| i as u64)))?;
    let rgb = (raw & 0x00FF_FFFF) as u32;
    Some(format!("#{rgb:06x}"))
}

fn grid_section_title(map: &serde_json::Map<String, Value>) -> Option<String> {
    map.get("header")
        .and_then(|h| {
            h.get("gridHeaderRenderer")
                .and_then(|r| r.get("title"))
                .or_else(|| {
                    h.get("musicCarouselShelfBasicHeaderRenderer")
                        .and_then(|r| r.get("title"))
                })
        })
        .and_then(text_or_simple)
}

/// Parses `"Browse all"` mood and genre tiles from `FEmusic_moods_and_genres` with section headlines.
pub fn parse_moods_and_genres(body: &Value) -> Vec<BrowseCategory> {
    let mut categories = Vec::new();
    collect_categories(body, None, &mut categories);
    categories
}

fn collect_categories(node: &Value, current_section: Option<&str>, out: &mut Vec<BrowseCategory>) {
    match node {
        Value::Object(map) => {
            if let Some(grid) = map.get("gridRenderer") {
                let section = grid
                    .as_object()
                    .and_then(grid_section_title)
                    .or_else(|| current_section.map(str::to_string));
                if let Some(items) = grid.get("items") {
                    collect_categories(items, section.as_deref(), out);
                }
                return;
            }
            if let Some(shelf) = map.get("musicCarouselShelfRenderer") {
                let section = shelf
                    .as_object()
                    .and_then(grid_section_title)
                    .or_else(|| current_section.map(str::to_string));
                if let Some(contents) = shelf.get("contents") {
                    collect_categories(contents, section.as_deref(), out);
                }
                return;
            }
            if let Some(btn) = map.get("musicNavigationButtonRenderer") {
                if let Some(title) = btn.get("buttonText").and_then(runs_text) {
                    if let Some(ep) = btn
                        .get("clickCommand")
                        .and_then(|c| c.get("browseEndpoint"))
                    {
                        let browse_id = ep
                            .get("browseId")
                            .and_then(Value::as_str)
                            .unwrap_or("FEmusic_moods_and_genres_category");
                        let params = ep.get("params").and_then(Value::as_str).map(str::to_string);
                        let id = params
                            .clone()
                            .unwrap_or_else(|| format!("{browse_id}:{title}"));
                        out.push(BrowseCategory {
                            id,
                            provider_id: PROVIDER_ID.to_string(),
                            title,
                            params,
                            cover_url: None,
                            section: current_section.map(str::to_string),
                            accent_color: parse_left_stripe_color(btn),
                        });
                        return;
                    }
                }
            }
            if let Some(two) = map.get("musicTwoRowItemRenderer") {
                if let Some(item) = parse_two_row_item(two) {
                    out.push(BrowseCategory {
                        id: item
                            .browse_params
                            .clone()
                            .unwrap_or_else(|| item.id.clone()),
                        provider_id: PROVIDER_ID.to_string(),
                        title: item.title,
                        params: item.browse_params,
                        cover_url: item.cover_url,
                        section: current_section.map(str::to_string),
                        accent_color: None,
                    });
                    return;
                }
            }
            for child in map.values() {
                collect_categories(child, current_section, out);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_categories(child, current_section, out);
            }
        }
        _ => {}
    }
}

/// Extracts a cover image URL from the first playlist (or fallback item) inside a category page.
pub fn parse_first_playlist_cover(body: &Value) -> Option<String> {
    let sections = parse_category_sections(body);
    if let Some(cover) = sections
        .iter()
        .filter(|s| s.title.to_ascii_lowercase().contains("playlist"))
        .flat_map(|s| s.items.iter())
        .find_map(|item| item.cover_url.as_ref())
    {
        return Some(cover.clone());
    }
    if let Some(cover) = sections
        .iter()
        .flat_map(|s| s.items.iter())
        .filter(|item| item.kind == CatalogItemKind::Playlist)
        .find_map(|item| item.cover_url.as_ref())
    {
        return Some(cover.clone());
    }
    sections
        .iter()
        .flat_map(|s| s.items.iter())
        .find_map(|item| item.cover_url.as_ref())
        .cloned()
}

/// Parses horizontal carousel sections (`Songs`, `Featured playlists`, `Community playlists`, …)
/// from `FEmusic_moods_and_genres_category`.
pub fn parse_category_sections(body: &Value) -> Vec<BrowseSection> {
    let mut sections = Vec::new();
    collect_sections(body, &mut sections);
    sections
}

fn collect_sections(node: &Value, out: &mut Vec<BrowseSection>) {
    match node {
        Value::Object(map) => {
            if let Some(shelf) = map.get("musicCarouselShelfRenderer") {
                let title = shelf
                    .get("header")
                    .and_then(|h| h.get("musicCarouselShelfBasicHeaderRenderer"))
                    .and_then(|r| r.get("title"))
                    .and_then(runs_text)
                    .unwrap_or_else(|| "Recommended".to_string());
                let mut items = Vec::new();
                if let Some(contents) = shelf.get("contents").and_then(Value::as_array) {
                    for entry in contents {
                        if let Some(two) = entry.get("musicTwoRowItemRenderer") {
                            if let Some(item) = parse_two_row_item(two) {
                                items.push(item);
                            }
                        } else if let Some(resp) = entry.get("musicResponsiveListItemRenderer") {
                            if let Some(item) = parse_responsive_item(resp) {
                                items.push(item);
                            }
                        }
                    }
                }
                if !items.is_empty() {
                    out.push(BrowseSection {
                        id: format!("ytm-sec-{}", out.len()),
                        title,
                        items,
                    });
                }
                return;
            }
            for child in map.values() {
                collect_sections(child, out);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_sections(child, out);
            }
        }
        _ => {}
    }
}

/// Parses an album, playlist, or artist browse response into `CollectionDetail`.
pub fn parse_collection_detail(
    body: &Value,
    kind: CatalogItemKind,
    external_id: &str,
) -> CollectionDetail {
    let header = find_header_renderer(body);
    let title = header
        .as_ref()
        .and_then(|h| h.get("title"))
        .and_then(runs_text)
        .unwrap_or_else(|| external_id.to_string());
    let subtitle = header
        .as_ref()
        .and_then(|h| h.get("subtitle").or_else(|| h.get("straplineTextOne")))
        .and_then(runs_text);
    let cover_url = header.as_ref().and_then(|h| {
        h.get("thumbnail")
            .and_then(|t| t.get("musicThumbnailRenderer"))
            .and_then(|m| m.get("thumbnail"))
            .or_else(|| {
                h.get("thumbnail")
                    .and_then(|t| t.get("croppedSquareThumbnailRenderer"))
                    .and_then(|c| c.get("thumbnail"))
            })
            .and_then(largest_thumbnail)
    });

    let mut tracks = Vec::new();
    collect_responsive_tracks(body, &mut tracks, &title, cover_url.as_deref());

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

fn find_header_renderer(node: &Value) -> Option<&Value> {
    match node {
        Value::Object(map) => {
            for key in [
                "musicResponsiveHeaderRenderer",
                "musicDetailHeaderRenderer",
                "musicImmersiveHeaderRenderer",
            ] {
                if let Some(h) = map.get(key) {
                    return Some(h);
                }
            }
            for child in map.values() {
                if let Some(found) = find_header_renderer(child) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => arr.iter().find_map(find_header_renderer),
        _ => None,
    }
}

fn collect_responsive_tracks(
    node: &Value,
    out: &mut Vec<CatalogItem>,
    collection_title: &str,
    fallback_cover: Option<&str>,
) {
    match node {
        Value::Object(map) => {
            if let Some(r) = map.get("musicResponsiveListItemRenderer") {
                if let Some(mut item) = parse_responsive_item(r) {
                    if item.kind == CatalogItemKind::Track {
                        if item.album.is_none() {
                            item.album = Some(collection_title.to_string());
                        }
                        if item.cover_url.is_none() {
                            item.cover_url = fallback_cover.map(str::to_string);
                        }
                        out.push(item);
                    }
                }
                return;
            }
            for child in map.values() {
                collect_responsive_tracks(child, out, collection_title, fallback_cover);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_responsive_tracks(child, out, collection_title, fallback_cover);
            }
        }
        _ => {}
    }
}
