use super::helpers::{
    PROVIDER_ID, Subtitle, find_renderer, largest_thumbnail, linked_item, music_thumbnail,
    new_item, parse_responsive_item, runs_text, text_or_simple,
};
use crate::json::{owned, text, walk};
use crate::model::{CatalogItem, CatalogItemKind, SearchPage};
use crate::shared::parse_duration_text_ms;
use domain::online_match::is_play_count;
use serde_json::Value;
use std::collections::HashSet;

/// Parses `WEB_REMIX` search results, falling back to `WEB` renderers if present.
pub fn parse_search_response(body: &Value, limit: usize) -> Vec<CatalogItem> {
    let mut items = Vec::new();
    collect_search_items(body, &mut items, limit);
    items
}

/// The token for the rest of a search under one kind, read from the shelf of its first page.
pub fn parse_search_continuation_token(body: &Value) -> Option<String> {
    shelf_token(find_renderer(body, &["musicShelfRenderer"])?)
}

/// Parses the response to a search token: only the continued shelf counts.
pub fn parse_search_page(body: &Value) -> SearchPage {
    let Some(shelf) = find_renderer(body, &["musicShelfContinuation"]) else {
        return SearchPage::default();
    };
    SearchPage {
        items: parse_search_response(&shelf["contents"], usize::MAX),
        next_cursor: shelf_token(shelf),
    }
}

fn shelf_token(shelf: &Value) -> Option<String> {
    shelf["continuations"][0]["nextContinuationData"]["continuation"]
        .as_str()
        .map(str::to_string)
}

fn collect_search_items(node: &Value, out: &mut Vec<CatalogItem>, limit: usize) {
    walk(node, &mut |map| {
        if out.len() >= limit {
            return true;
        }
        if let Some(card) = map.get("musicCardShelfRenderer") {
            out.extend(parse_card_shelf(card));
            collect_search_items(&card["contents"], out, limit);
            return true;
        }
        let item = map.iter().find_map(|(name, renderer)| match name.as_str() {
            "musicResponsiveListItemRenderer" => parse_responsive_item(renderer),
            "videoRenderer" => parse_web_video(renderer),
            "channelRenderer" => parse_web_channel(renderer),
            "playlistRenderer" => parse_web_playlist(renderer),
            _ => None,
        });
        let is_item = item.is_some();
        out.extend(item);
        is_item
    });
}

/// The best match, shown large above the lists.
fn parse_card_shelf(card: &Value) -> Option<CatalogItem> {
    let item = linked_item(
        &card["onTap"],
        runs_text(&card["title"])?,
        runs_text(&card["subtitle"]),
        music_thumbnail(&card["thumbnail"]),
    )?;
    if item.kind != CatalogItemKind::Track {
        return Some(item);
    }
    // As in a row of the list, but without the number of views, which is not an artist.
    let mut line = Subtitle::parse(&card["subtitle"]);
    line.artists.retain(|name| !is_play_count(name));
    Some(CatalogItem {
        subtitle: line.artist_line(),
        album: line.album,
        duration_ms: line.duration_ms,
        ..item
    })
}

fn parse_web_video(video: &Value) -> Option<CatalogItem> {
    let title = text_or_simple(&video["title"])?;
    Some(CatalogItem {
        subtitle: text_or_simple(&video["ownerText"])
            .or_else(|| text_or_simple(&video["shortBylineText"])),
        duration_ms: text_or_simple(&video["lengthText"])
            .and_then(|length| parse_duration_text_ms(&length)),
        cover_url: largest_thumbnail(&video["thumbnail"]),
        ..new_item(CatalogItemKind::Track, text(&video["videoId"])?, title)
    })
}

fn parse_web_channel(channel: &Value) -> Option<CatalogItem> {
    let title = text_or_simple(&channel["title"])?;
    Some(CatalogItem {
        subtitle: Some("Artist".to_string()),
        cover_url: largest_thumbnail(&channel["thumbnail"]),
        ..new_item(CatalogItemKind::Artist, text(&channel["channelId"])?, title)
    })
}

fn parse_web_playlist(playlist: &Value) -> Option<CatalogItem> {
    let title = text_or_simple(&playlist["title"])?;
    let id = text(&playlist["playlistId"])?;
    Some(CatalogItem {
        subtitle: text_or_simple(&playlist["shortBylineText"])
            .or_else(|| text_or_simple(&playlist["longBylineText"])),
        cover_url: largest_thumbnail(&playlist["thumbnails"][0]),
        ..new_item(CatalogItemKind::Playlist, id, title)
    })
}

/// Parses InnerTube `"player"` metadata (`videoDetails`) for async single-track enrichment.
pub fn parse_player_track_info(body: &Value, video_id: &str) -> Option<CatalogItem> {
    let details = &body["videoDetails"];
    let length = &details["lengthSeconds"];
    let seconds = length
        .as_u64()
        .or_else(|| length.as_str()?.parse().ok())
        .filter(|&seconds| seconds > 0);
    let author = text(&details["author"]);
    let microformat = &body["microformat"]["microformatDataRenderer"];
    Some(CatalogItem {
        subtitle: author.map(|name| name.strip_suffix(" - Topic").unwrap_or(name).to_string()),
        duration_ms: seconds.map(|s| s.saturating_mul(1000)),
        cover_url: largest_thumbnail(&details["thumbnail"])
            .or_else(|| largest_thumbnail(&microformat["thumbnail"])),
        ..CatalogItem::new(
            PROVIDER_ID,
            CatalogItemKind::Track,
            text(&details["videoId"]).unwrap_or(video_id),
            text(&details["title"])?,
        )
    })
}

/// Extracts the signed-in account display name from `account/account_menu` JSON.
pub fn parse_account_name(body: &Value) -> Option<String> {
    let header = find_renderer(body, &["activeAccountHeaderRenderer"])?;
    let name = text_or_simple(&header["accountName"]);
    let handle = text_or_simple(&header["channelHandle"]);
    match (name, handle) {
        (Some(name), Some(handle)) => Some(format!("{name} ({handle})")),
        (name, handle) => name.or(handle),
    }
}

/// The text suggestions of a `music/get_search_suggestions` answer, at most `limit`.
///
/// YouTube Music lays the same answer out in one of two ways, picked anew for every request, so
/// the whole tree is walked. The songs and artists it matches directly are left out.
pub fn parse_search_suggestions(body: &Value, limit: usize) -> Vec<String> {
    let mut texts = Vec::new();
    walk(body, &mut |map| {
        let Some(renderer) = map.get("searchSuggestionRenderer") else {
            return false;
        };
        // What a suggestion searches for, or else the words it shows.
        let query = owned(&renderer["navigationEndpoint"]["searchEndpoint"]["query"]);
        texts.extend(query.or_else(|| runs_text(&renderer["suggestion"])));
        true
    });
    let mut seen = HashSet::new();
    texts.retain(|text| seen.insert(text.to_lowercase()));
    texts.truncate(limit);
    texts
}
