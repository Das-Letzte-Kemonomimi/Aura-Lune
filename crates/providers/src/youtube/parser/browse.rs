use super::helpers::{
    largest_thumbnail, parse_responsive_item, parse_two_row_item, runs_text, text_or_simple,
    upscale_art_url, PROVIDER_ID,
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
    let header = find_renderer(
        body,
        &[
            "musicResponsiveHeaderRenderer",
            "musicDetailHeaderRenderer",
            "musicImmersiveHeaderRenderer",
        ],
    );
    let title = header
        .as_ref()
        .and_then(|h| h.get("title"))
        .and_then(runs_text)
        .unwrap_or_else(|| external_id.to_string());
    let subtitle = header.and_then(collection_subtitle);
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
            .map(upscale_art_url)
    });

    let mut tracks = Vec::new();
    // Rows of an album page do not repeat its name. A playlist or artist name is not an album.
    let album_name = (kind == CatalogItemKind::Album).then_some(title.as_str());
    collect_responsive_tracks(body, &mut tracks, album_name, cover_url.as_deref());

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

/// Second line of a collection page: who made it, then details such as the year. Albums name their
/// artist in `straplineTextOne`, playlists name their owner next to the avatar.
fn collection_subtitle(header: &Value) -> Option<String> {
    let author = header
        .get("straplineTextOne")
        .and_then(runs_text)
        .or_else(|| {
            header
                .pointer("/facepile/avatarStackViewModel/text/content")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .map(str::to_string)
        });
    let details = header
        .get("subtitle")
        .and_then(runs_text)
        .unwrap_or_default();
    let parts: Vec<&str> = author
        .as_deref()
        .into_iter()
        .chain(
            details
                .split('•')
                .map(str::trim)
                // The page already says what kind of collection it is.
                .filter(|part| !matches!(*part, "" | "Album" | "EP" | "Single" | "Playlist")),
        )
        .collect();
    (!parts.is_empty()).then(|| parts.join(" • "))
}

/// A further batch of a long playlist.
pub struct PlaylistPage {
    pub tracks: Vec<CatalogItem>,
    pub next_token: Option<String>,
}

/// Token for the rest of a long playlist, read from its first page. YouTube Music sends 100 tracks
/// at a time and ends each batch with an entry that points at the next one.
pub fn parse_playlist_continuation_token(body: &Value) -> Option<String> {
    find_renderer(body, &["musicPlaylistShelfRenderer"])
        .and_then(|shelf| shelf.get("contents"))
        .and_then(continuation_token)
}

/// Parses the response to a continuation token.
pub fn parse_playlist_page(body: &Value, fallback_cover: Option<&str>) -> PlaylistPage {
    let entries = body
        .pointer("/onResponseReceivedActions/0/appendContinuationItemsAction/continuationItems");
    let mut tracks = Vec::new();
    if let Some(entries) = entries {
        collect_responsive_tracks(entries, &mut tracks, None, fallback_cover);
    }
    PlaylistPage {
        tracks,
        next_token: entries.and_then(continuation_token),
    }
}

fn continuation_token(entries: &Value) -> Option<String> {
    entries
        .as_array()?
        .last()?
        .pointer("/continuationItemRenderer/continuationEndpoint/continuationCommand/token")
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// First object stored under any of `keys`, at any depth.
fn find_renderer<'a>(node: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    match node {
        Value::Object(map) => keys
            .iter()
            .find_map(|key| map.get(*key))
            .or_else(|| map.values().find_map(|child| find_renderer(child, keys))),
        Value::Array(arr) => arr.iter().find_map(|child| find_renderer(child, keys)),
        _ => None,
    }
}

fn collect_responsive_tracks(
    node: &Value,
    out: &mut Vec<CatalogItem>,
    album_name: Option<&str>,
    fallback_cover: Option<&str>,
) {
    match node {
        Value::Object(map) => {
            if let Some(r) = map.get("musicResponsiveListItemRenderer") {
                if let Some(mut item) = parse_responsive_item(r) {
                    if item.kind == CatalogItemKind::Track {
                        if item.album.is_none() {
                            item.album = album_name.map(str::to_string);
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
                collect_responsive_tracks(child, out, album_name, fallback_cover);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                collect_responsive_tracks(child, out, album_name, fallback_cover);
            }
        }
        _ => {}
    }
}
