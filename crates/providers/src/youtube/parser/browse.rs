use super::helpers::{
    PROVIDER_ID, find_renderer, largest_thumbnail, music_thumbnail, parse_responsive_item,
    parse_two_row_item, runs_text, text_or_simple, upscale_art_url,
};
use crate::json::{owned, rows, walk};
use crate::model::{BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail};
use serde_json::Value;

/// The color of a tile as `#rrggbb`. It is sent as a number with the opacity in front, which some
/// answers write as a negative one.
fn stripe_color(button: &Value) -> Option<String> {
    let color = &button["solid"]["leftStripeColor"];
    let argb = color
        .as_u64()
        .or_else(|| color.as_i64().map(i64::cast_unsigned))?;
    Some(format!("#{:06x}", argb & 0x00FF_FFFF))
}

fn section_title(shelf: &Value) -> Option<String> {
    let header = &shelf["header"];
    text_or_simple(&header["gridHeaderRenderer"]["title"])
        .or_else(|| text_or_simple(&header["musicCarouselShelfBasicHeaderRenderer"]["title"]))
}

/// Parses `"Browse all"` mood and genre tiles from `FEmusic_moods_and_genres` with section headlines.
pub fn parse_moods_and_genres(body: &Value) -> Vec<BrowseCategory> {
    let mut categories = Vec::new();
    collect_categories(body, None, &mut categories);
    categories
}

fn collect_categories(node: &Value, section: Option<&str>, out: &mut Vec<BrowseCategory>) {
    walk(node, &mut |map| {
        let shelf = map
            .get("gridRenderer")
            .map(|grid| (grid, &grid["items"]))
            .or_else(|| {
                let shelf = map.get("musicCarouselShelfRenderer")?;
                Some((shelf, &shelf["contents"]))
            });
        if let Some((shelf, entries)) = shelf {
            let title = section_title(shelf);
            collect_categories(entries, title.as_deref().or(section), out);
            return true;
        }
        let tile = map.get("musicNavigationButtonRenderer").and_then(mood_tile);
        let card = || {
            let item = parse_two_row_item(map.get("musicTwoRowItemRenderer")?)?;
            Some(BrowseCategory {
                id: item.browse_params.clone().unwrap_or(item.id),
                provider_id: item.provider_id,
                title: item.title,
                params: item.browse_params,
                cover_url: item.cover_url,
                section: None,
                accent_color: None,
            })
        };
        let Some(category) = tile.or_else(card) else {
            return false;
        };
        out.push(BrowseCategory {
            section: section.map(str::to_string),
            ..category
        });
        true
    });
}

fn mood_tile(button: &Value) -> Option<BrowseCategory> {
    let title = runs_text(&button["buttonText"])?;
    let endpoint = button["clickCommand"].get("browseEndpoint")?;
    let params = endpoint["params"].as_str().map(str::to_string);
    let browse_id = endpoint["browseId"]
        .as_str()
        .unwrap_or("FEmusic_moods_and_genres_category");
    Some(BrowseCategory {
        id: params
            .clone()
            .unwrap_or_else(|| format!("{browse_id}:{title}")),
        provider_id: PROVIDER_ID.to_string(),
        title,
        params,
        cover_url: None,
        section: None,
        accent_color: stripe_color(button),
    })
}

/// A cover for a category page: that of its first playlist, or else of any item.
pub fn parse_first_playlist_cover(body: &Value) -> Option<String> {
    let sections = parse_category_sections(body);
    let covers = || {
        sections
            .iter()
            .flat_map(|section| section.items.iter().map(move |item| (section, item)))
            .filter_map(|(section, item)| Some((section, item, item.cover_url.as_ref()?)))
    };
    covers()
        .find(|(section, ..)| section.title.to_ascii_lowercase().contains("playlist"))
        .or_else(|| covers().find(|(_, item, _)| item.kind == CatalogItemKind::Playlist))
        .or_else(|| covers().next())
        .map(|(.., cover)| cover.clone())
}

/// Parses horizontal carousel sections (`Songs`, `Featured playlists`, `Community playlists`, …)
/// from `FEmusic_moods_and_genres_category`.
pub fn parse_category_sections(body: &Value) -> Vec<BrowseSection> {
    let mut sections = Vec::new();
    walk(body, &mut |map| {
        let Some(shelf) = map.get("musicCarouselShelfRenderer") else {
            return false;
        };
        let items: Vec<CatalogItem> = rows(&shelf["contents"])
            .iter()
            .filter_map(|entry| match entry.get("musicTwoRowItemRenderer") {
                Some(card) => parse_two_row_item(card),
                None => parse_responsive_item(entry.get("musicResponsiveListItemRenderer")?),
            })
            .collect();
        if !items.is_empty() {
            let title = &shelf["header"]["musicCarouselShelfBasicHeaderRenderer"]["title"];
            sections.push(BrowseSection {
                id: format!("ytm-sec-{}", sections.len()),
                title: runs_text(title).unwrap_or_else(|| "Recommended".to_string()),
                items,
            });
        }
        true
    });
    sections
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
    )
    .unwrap_or(&Value::Null);
    let title = runs_text(&header["title"]).unwrap_or_else(|| external_id.to_string());
    let picture = &header["thumbnail"];
    let cover_url = music_thumbnail(picture)
        .or_else(|| largest_thumbnail(&picture["croppedSquareThumbnailRenderer"]["thumbnail"]))
        .map(upscale_art_url);
    // Rows of an album page do not repeat its name. A playlist or artist name is not an album.
    let album_name = (kind == CatalogItemKind::Album).then_some(title.as_str());
    let tracks = listed_tracks(body, album_name, cover_url.as_deref());

    CollectionDetail {
        id: external_id.to_string(),
        provider_id: PROVIDER_ID.to_string(),
        kind,
        title,
        subtitle: collection_subtitle(header),
        cover_url,
        tracks,
    }
}

/// Second line of a collection page: who made it, then details such as the year. Albums name their
/// artist in `straplineTextOne`, playlists name their owner next to the avatar.
fn collection_subtitle(header: &Value) -> Option<String> {
    let author = runs_text(&header["straplineTextOne"])
        .or_else(|| owned(&header["facepile"]["avatarStackViewModel"]["text"]["content"]));
    let details = runs_text(&header["subtitle"]).unwrap_or_default();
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
    let shelf = find_renderer(body, &["musicPlaylistShelfRenderer"])?;
    continuation_token(&shelf["contents"])
}

/// Parses the response to a continuation token.
pub fn parse_playlist_page(body: &Value, fallback_cover: Option<&str>) -> PlaylistPage {
    let action = &body["onResponseReceivedActions"][0]["appendContinuationItemsAction"];
    let entries = &action["continuationItems"];
    PlaylistPage {
        tracks: listed_tracks(entries, None, fallback_cover),
        next_token: continuation_token(entries),
    }
}

fn continuation_token(entries: &Value) -> Option<String> {
    let endpoint = &rows(entries).last()?["continuationItemRenderer"]["continuationEndpoint"];
    endpoint["continuationCommand"]["token"]
        .as_str()
        .map(str::to_string)
}

/// The songs in the rows below `node`. Rows may leave out what the page says once.
fn listed_tracks(
    node: &Value,
    album_name: Option<&str>,
    fallback_cover: Option<&str>,
) -> Vec<CatalogItem> {
    let mut tracks = Vec::new();
    walk(node, &mut |map| {
        let Some(row) = map.get("musicResponsiveListItemRenderer") else {
            return false;
        };
        let track = parse_responsive_item(row).filter(|item| item.kind == CatalogItemKind::Track);
        tracks.extend(track.map(|track| {
            CatalogItem {
                album: track.album.or_else(|| album_name.map(str::to_string)),
                cover_url: track
                    .cover_url
                    .or_else(|| fallback_cover.map(str::to_string)),
                ..track
            }
        }));
        true
    });
    tracks
}
