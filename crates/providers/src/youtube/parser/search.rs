use super::helpers::{
    PROVIDER_ID, detect_kind_from_browse_id, find_renderer, largest_thumbnail,
    normalize_playlist_id, parse_responsive_item, runs_text, split_subtitle_runs, text_or_simple,
    text_runs, upscale_art_url,
};
use crate::model::{CatalogItem, CatalogItemKind, SearchPage};
use crate::shared::parse_duration_text_ms;
use domain::online_match::is_play_count;
use serde_json::Value;

/// Parses `WEB_REMIX` search results, falling back to `WEB` renderers if present.
pub fn parse_search_response(body: &Value, limit: usize) -> Vec<CatalogItem> {
    let mut items = Vec::new();
    collect_search_items(body, &mut items, limit);
    items
}

/// The token for the rest of a search under one kind, read from the shelf of its first page.
pub fn parse_search_continuation_token(body: &Value) -> Option<String> {
    find_renderer(body, &["musicShelfRenderer"]).and_then(shelf_token)
}

/// Parses the response to a search token: only the continued shelf counts.
pub fn parse_search_page(body: &Value) -> SearchPage {
    let Some(shelf) = find_renderer(body, &["musicShelfContinuation"]) else {
        return SearchPage::default();
    };
    let mut items = Vec::new();
    if let Some(contents) = shelf.get("contents") {
        collect_search_items(contents, &mut items, usize::MAX);
    }
    SearchPage {
        items,
        next_cursor: shelf_token(shelf),
    }
}

fn shelf_token(shelf: &Value) -> Option<String> {
    shelf
        .pointer("/continuations/0/nextContinuationData/continuation")
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn parse_card_shelf(r: &Value) -> Option<CatalogItem> {
    let title = r.get("title").and_then(runs_text)?;
    let subtitle = r.get("subtitle").and_then(runs_text);
    let cover_url = r
        .get("thumbnail")
        .and_then(|t| t.get("musicThumbnailRenderer"))
        .and_then(|m| m.get("thumbnail"))
        .and_then(largest_thumbnail);

    if let Some(vid) = r
        .get("onTap")
        .and_then(|t| t.get("watchEndpoint"))
        .and_then(|w| w.get("videoId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        // As in a row of the list, but without the number of views, which is not an artist.
        let mut line = r
            .get("subtitle")
            .map(|text| split_subtitle_runs(&text_runs(text)))
            .unwrap_or_default();
        line.artists.retain(|name| !is_play_count(name));
        return Some(CatalogItem {
            id: vid.to_string(),
            provider_id: PROVIDER_ID.to_string(),
            kind: CatalogItemKind::Track,
            title,
            subtitle: (!line.artists.is_empty()).then(|| line.artists.join(", ")),
            album: line.album,
            duration_ms: line.duration_ms,
            cover_url,
            explicit: false,
            browse_params: None,
        });
    }

    let browse_ep = r.get("onTap").and_then(|t| t.get("browseEndpoint"))?;
    let browse_id = browse_ep.get("browseId")?.as_str()?.trim();
    if browse_id.is_empty() {
        return None;
    }
    let kind = detect_kind_from_browse_id(browse_id);
    let id = if kind == CatalogItemKind::Playlist {
        normalize_playlist_id(browse_id)
    } else {
        browse_id.to_string()
    };
    Some(CatalogItem {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind,
        title,
        subtitle,
        album: None,
        duration_ms: None,
        cover_url: cover_url.map(upscale_art_url),
        explicit: false,
        browse_params: browse_ep
            .get("params")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

fn collect_search_items(node: &Value, out: &mut Vec<CatalogItem>, limit: usize) {
    if out.len() >= limit {
        return;
    }
    match node {
        Value::Object(map) => {
            if let Some(r) = map.get("musicResponsiveListItemRenderer")
                && let Some(item) = parse_responsive_item(r)
            {
                out.push(item);
                return;
            }
            if let Some(r) = map.get("musicCardShelfRenderer") {
                if let Some(item) = parse_card_shelf(r) {
                    out.push(item);
                }
                if let Some(contents) = r.get("contents") {
                    collect_search_items(contents, out, limit);
                }
                return;
            }
            if let Some(v) = map.get("videoRenderer")
                && let Some(item) = parse_web_video_renderer(v)
            {
                out.push(item);
                return;
            }
            if let Some(c) = map.get("channelRenderer")
                && let Some(item) = parse_web_channel_renderer(c)
            {
                out.push(item);
                return;
            }
            if let Some(p) = map.get("playlistRenderer")
                && let Some(item) = parse_web_playlist_renderer(p)
            {
                out.push(item);
                return;
            }
            for child in map.values() {
                if out.len() >= limit {
                    break;
                }
                collect_search_items(child, out, limit);
            }
        }
        Value::Array(arr) => {
            for child in arr {
                if out.len() >= limit {
                    break;
                }
                collect_search_items(child, out, limit);
            }
        }
        _ => {}
    }
}

fn parse_web_video_renderer(v: &Value) -> Option<CatalogItem> {
    let vid = v.get("videoId")?.as_str()?.trim();
    if vid.is_empty() {
        return None;
    }
    let title = text_or_simple(v.get("title")?)?;
    let artist = v
        .get("ownerText")
        .or_else(|| v.get("shortBylineText"))
        .and_then(text_or_simple);
    let duration_ms = v
        .get("lengthText")
        .and_then(text_or_simple)
        .and_then(|t| parse_duration_text_ms(&t));
    let cover_url = v.get("thumbnail").and_then(largest_thumbnail);
    Some(CatalogItem {
        id: vid.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Track,
        title,
        subtitle: artist,
        album: None,
        duration_ms,
        cover_url,
        explicit: false,
        browse_params: None,
    })
}

fn parse_web_channel_renderer(c: &Value) -> Option<CatalogItem> {
    let cid = c.get("channelId")?.as_str()?.trim();
    if cid.is_empty() {
        return None;
    }
    let title = text_or_simple(c.get("title")?)?;
    let cover_url = c.get("thumbnail").and_then(largest_thumbnail);
    Some(CatalogItem {
        id: cid.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Artist,
        title,
        subtitle: Some("Artist".to_string()),
        album: None,
        duration_ms: None,
        cover_url,
        explicit: false,
        browse_params: None,
    })
}

fn parse_web_playlist_renderer(p: &Value) -> Option<CatalogItem> {
    let pid = p.get("playlistId")?.as_str()?.trim();
    if pid.is_empty() {
        return None;
    }
    let title = text_or_simple(p.get("title")?)?;
    let subtitle = p
        .get("shortBylineText")
        .or_else(|| p.get("longBylineText"))
        .and_then(text_or_simple);
    let cover_url = p
        .get("thumbnails")
        .and_then(Value::as_array)
        .and_then(|arr| arr.first())
        .and_then(largest_thumbnail);
    Some(CatalogItem {
        id: pid.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Playlist,
        title,
        subtitle,
        album: None,
        duration_ms: None,
        cover_url,
        explicit: false,
        browse_params: None,
    })
}

/// Parses InnerTube `"player"` metadata (`videoDetails`) for async single-track enrichment.
pub fn parse_player_track_info(body: &Value, video_id: &str) -> Option<CatalogItem> {
    let details = body.get("videoDetails")?;
    let id = details
        .get("videoId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(video_id)
        .to_string();
    let title = details
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let author = details
        .get("author")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|a| a.strip_suffix(" - Topic").unwrap_or(a).to_string());
    let duration_ms = details
        .get("lengthSeconds")
        .and_then(|v| {
            v.as_str()
                .and_then(|s| s.parse::<u64>().ok())
                .or_else(|| v.as_u64())
        })
        .filter(|&s| s > 0)
        .map(|s| s.saturating_mul(1000));
    let cover_url = details
        .get("thumbnail")
        .and_then(largest_thumbnail)
        .or_else(|| {
            body.get("microformat")
                .and_then(|m| m.get("microformatDataRenderer"))
                .and_then(|r| r.get("thumbnail"))
                .and_then(largest_thumbnail)
        });

    Some(CatalogItem {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Track,
        title,
        subtitle: author,
        album: None,
        duration_ms,
        cover_url,
        explicit: false,
        browse_params: None,
    })
}

/// Extracts the signed-in account display name from `account/account_menu` JSON.
pub fn parse_account_name(body: &Value) -> Option<String> {
    find_account_header(body)
}

fn find_account_header(node: &Value) -> Option<String> {
    match node {
        Value::Object(map) => {
            if let Some(h) = map.get("activeAccountHeaderRenderer") {
                let name = h.get("accountName").and_then(text_or_simple);
                let handle = h.get("channelHandle").and_then(text_or_simple);
                return match (name, handle) {
                    (Some(n), Some(hdl)) => Some(format!("{n} ({hdl})")),
                    (Some(n), None) => Some(n),
                    (None, Some(hdl)) => Some(hdl),
                    (None, None) => None,
                };
            }
            for child in map.values() {
                if let Some(found) = find_account_header(child) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => arr.iter().find_map(find_account_header),
        _ => None,
    }
}
