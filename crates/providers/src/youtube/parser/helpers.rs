use crate::model::{CatalogItem, CatalogItemKind};
use crate::shared::parse_duration_text_ms;
use serde_json::Value;

/// The id of the YouTube Music provider.
pub const PROVIDER_ID: &str = "youtube";

/// Edge length requested for artwork that is shown large: cards and collection headers.
const LARGE_ART_PX: u32 = 544;

/// First object stored under any of `keys`, at any depth.
pub(super) fn find_renderer<'a>(node: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    match node {
        Value::Object(map) => keys
            .iter()
            .find_map(|key| map.get(*key))
            .or_else(|| map.values().find_map(|child| find_renderer(child, keys))),
        Value::Array(arr) => arr.iter().find_map(|child| find_renderer(child, keys)),
        _ => None,
    }
}

pub(super) fn runs_text(val: &Value) -> Option<String> {
    let runs = val.get("runs")?.as_array()?;
    let mut buf = String::new();
    for r in runs {
        if let Some(t) = r.get("text").and_then(Value::as_str) {
            buf.push_str(t);
        }
    }
    let trimmed = buf.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

pub(super) fn text_or_simple(val: &Value) -> Option<String> {
    if let Some(s) = val.get("simpleText").and_then(Value::as_str) {
        let trimmed = s.trim();
        return (!trimmed.is_empty()).then(|| trimmed.to_string());
    }
    runs_text(val)
}

pub(super) fn largest_thumbnail(val: &Value) -> Option<String> {
    let arr = val.get("thumbnails")?.as_array()?;
    arr.last()
        .and_then(|t| t.get("url"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(|u| {
            if u.starts_with("//") {
                format!("https:{u}")
            } else {
                u.to_string()
            }
        })
}

/// Asks Google's image host for a larger rendition of square artwork. Lists come with 120 px
/// thumbnails, which look soft on a card. Any other URL is returned unchanged.
pub(super) fn upscale_art_url(url: String) -> String {
    square_art_url(&url, LARGE_ART_PX).unwrap_or(url)
}

/// The address of the same square artwork with sides of `px`. None if it is not square artwork of
/// Google's image host, or not smaller than that. The size sits at the end of the URL as
/// `=w120-h120`, possibly followed by more flags.
pub fn square_art_url(url: &str, px: u32) -> Option<String> {
    let host = url.strip_prefix("https://")?.split('/').next()?;
    if !(host.ends_with(".googleusercontent.com") || host.ends_with(".ggpht.com")) {
        return None;
    }
    let (base, size) = url.rsplit_once("=w")?;
    let (width, rest) = size.split_once("-h")?;
    let digits = rest
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(rest.len());
    let (height, flags) = rest.split_at(digits);
    let width: u32 = width.parse().ok()?;
    let height: u32 = height.parse().ok()?;
    (width == height && width < px).then(|| format!("{base}=w{px}-h{px}{flags}"))
}

pub(super) fn responsive_thumb(item: &Value) -> Option<String> {
    largest_thumbnail(
        item.get("thumbnail")?
            .get("musicThumbnailRenderer")?
            .get("thumbnail")?,
    )
}

pub(super) fn two_row_thumb(item: &Value) -> Option<String> {
    largest_thumbnail(
        item.get("thumbnailRenderer")?
            .get("musicThumbnailRenderer")?
            .get("thumbnail")?,
    )
}

pub(super) fn flex_column_text(item: &Value, index: usize) -> Option<String> {
    let cols = item.get("flexColumns")?.as_array()?;
    let col = cols.get(index)?;
    runs_text(
        col.get("musicResponsiveListItemFlexColumnRenderer")?
            .get("text")?,
    )
}

pub(super) fn flex_column_runs(item: &Value, index: usize) -> Vec<(&Value, String)> {
    let Some(cols) = item.get("flexColumns").and_then(Value::as_array) else {
        return Vec::new();
    };
    cols.get(index)
        .and_then(|col| col.get("musicResponsiveListItemFlexColumnRenderer"))
        .and_then(|r| r.get("text"))
        .map(text_runs)
        .unwrap_or_default()
}

/// The non-empty runs of a text, each with its trimmed words.
pub(super) fn text_runs(text: &Value) -> Vec<(&Value, String)> {
    let Some(runs) = text.get("runs").and_then(Value::as_array) else {
        return Vec::new();
    };
    runs.iter()
        .filter_map(|r| {
            let text = r.get("text")?.as_str()?.trim();
            (!text.is_empty()).then(|| (r, text.to_string()))
        })
        .collect()
}

/// What a line of runs such as "Song • Artist • Album • 3:45" says.
#[derive(Default)]
pub(super) struct Subtitle {
    pub(super) artists: Vec<String>,
    pub(super) album: Option<String>,
    pub(super) duration_ms: Option<u64>,
}

pub(super) fn split_subtitle_runs(runs: &[(&Value, String)]) -> Subtitle {
    let mut artists = Vec::new();
    let mut album: Option<String> = None;
    let mut duration_ms: Option<u64> = None;

    for (run, text) in runs {
        // Separator runs, including the ones between several artists.
        if matches!(text.as_str(), "•" | "·" | "&" | ",") {
            continue;
        }
        if let Some(ms) = parse_duration_text_ms(text) {
            duration_ms = Some(ms);
            continue;
        }
        let page_type = run
            .get("navigationEndpoint")
            .and_then(|n| n.get("browseEndpoint"))
            .and_then(|b| b.get("browseEndpointContextSupportedConfigs"))
            .and_then(|c| c.get("browseEndpointContextMusicConfig"))
            .and_then(|m| m.get("pageType"))
            .and_then(Value::as_str)
            .unwrap_or("");
        if page_type.contains("ALBUM") {
            album = Some(text.clone());
        } else if !matches!(
            text.as_str(),
            "Song" | "Video" | "Album" | "EP" | "Single" | "Playlist" | "Artist"
        ) {
            artists.push(text.clone());
        }
    }
    Subtitle {
        artists,
        album,
        duration_ms,
    }
}

pub(super) fn detect_kind_from_browse_id(browse_id: &str) -> CatalogItemKind {
    if browse_id.starts_with("MPREb_") || browse_id.starts_with("OLAK") {
        CatalogItemKind::Album
    } else if browse_id.starts_with("UC") {
        CatalogItemKind::Artist
    } else {
        CatalogItemKind::Playlist
    }
}

pub(super) fn normalize_playlist_id(browse_id: &str) -> String {
    browse_id
        .strip_prefix("VL")
        .unwrap_or(browse_id)
        .to_string()
}

pub(super) fn parse_responsive_item(item: &Value) -> Option<CatalogItem> {
    let title = flex_column_text(item, 0)?;
    let cover_url = responsive_thumb(item);

    let video_id = item
        .get("playlistItemData")
        .and_then(|d| d.get("videoId"))
        .and_then(Value::as_str)
        .or_else(|| {
            item.get("overlay")
                .and_then(|o| o.get("musicItemThumbnailOverlayRenderer"))
                .and_then(|r| r.get("content"))
                .and_then(|c| c.get("musicPlayButtonRenderer"))
                .and_then(|b| b.get("playNavigationEndpoint"))
                .and_then(|e| e.get("watchEndpoint"))
                .and_then(|w| w.get("videoId"))
                .and_then(Value::as_str)
        })
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let browse_ep = item
        .get("navigationEndpoint")
        .and_then(|n| n.get("browseEndpoint"));
    let browse_id = browse_ep
        .and_then(|b| b.get("browseId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let Subtitle {
        artists: artist_parts,
        album,
        mut duration_ms,
    } = split_subtitle_runs(&flex_column_runs(item, 1));

    if duration_ms.is_none()
        && let Some(fixed_cols) = item.get("fixedColumns").and_then(Value::as_array)
    {
        for col in fixed_cols {
            if let Some(txt) = col
                .get("musicResponsiveListItemFixedColumnRenderer")
                .and_then(|f| f.get("text"))
                .and_then(runs_text)
                && let Some(ms) = parse_duration_text_ms(&txt)
            {
                duration_ms = Some(ms);
                break;
            }
        }
    }

    let explicit = item
        .get("badges")
        .and_then(Value::as_array)
        .is_some_and(|badges| {
            badges.iter().any(|b| {
                b.get("musicInlineBadgeRenderer")
                    .and_then(|r| r.get("icon"))
                    .and_then(|i| i.get("iconType"))
                    .and_then(Value::as_str)
                    == Some("MUSIC_EXPLICIT_BADGE")
            })
        });

    let subtitle = (!artist_parts.is_empty()).then(|| artist_parts.join(", "));

    if let Some(vid) = video_id {
        return Some(CatalogItem {
            id: vid.to_string(),
            provider_id: PROVIDER_ID.to_string(),
            kind: CatalogItemKind::Track,
            title,
            subtitle,
            album,
            duration_ms,
            cover_url,
            explicit,
            browse_params: None,
        });
    }

    if let Some(bid) = browse_id {
        let kind = detect_kind_from_browse_id(bid);
        let id = if kind == CatalogItemKind::Playlist {
            normalize_playlist_id(bid)
        } else {
            bid.to_string()
        };
        return Some(CatalogItem {
            id,
            provider_id: PROVIDER_ID.to_string(),
            kind,
            title,
            subtitle,
            album,
            duration_ms,
            cover_url: cover_url.map(upscale_art_url),
            explicit,
            browse_params: None,
        });
    }

    None
}

pub(super) fn parse_two_row_item(item: &Value) -> Option<CatalogItem> {
    let title = runs_text(item.get("title")?)?;
    let subtitle = item.get("subtitle").and_then(runs_text);
    let cover_url = two_row_thumb(item);
    let nav = item.get("navigationEndpoint")?;

    if let Some(vid) = nav
        .get("watchEndpoint")
        .and_then(|w| w.get("videoId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(CatalogItem {
            id: vid.to_string(),
            provider_id: PROVIDER_ID.to_string(),
            kind: CatalogItemKind::Track,
            title,
            subtitle,
            album: None,
            duration_ms: None,
            cover_url,
            explicit: false,
            browse_params: None,
        });
    }

    let browse_ep = nav.get("browseEndpoint")?;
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
