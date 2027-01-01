use crate::json::{owned, rows, text};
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

/// The words of a text, whose runs are its differently styled or linked parts.
pub(super) fn runs_text(text: &Value) -> Option<String> {
    let joined: String = rows(&text["runs"])
        .iter()
        .filter_map(|run| run["text"].as_str())
        .collect();
    let trimmed = joined.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

/// [`runs_text`] for the answers of youtube.com, which also have plain texts.
pub(super) fn text_or_simple(text: &Value) -> Option<String> {
    owned(&text["simpleText"]).or_else(|| runs_text(text))
}

/// The last and largest picture of `{ "thumbnails": [...] }`.
pub(super) fn largest_thumbnail(picture: &Value) -> Option<String> {
    let url = text(&rows(&picture["thumbnails"]).last()?["url"])?;
    Some(match url.strip_prefix("//") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    })
}

/// The picture of a `thumbnail` or `thumbnailRenderer`.
pub(super) fn music_thumbnail(holder: &Value) -> Option<String> {
    largest_thumbnail(&holder["musicThumbnailRenderer"]["thumbnail"])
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

/// The text in column `index` of a list row.
fn flex_column(item: &Value, index: usize) -> &Value {
    &item["flexColumns"][index]["musicResponsiveListItemFlexColumnRenderer"]["text"]
}

/// What a line of runs such as "Song • Artist • Album • 3:45" says.
#[derive(Default)]
pub(super) struct Subtitle {
    pub(super) artists: Vec<String>,
    pub(super) album: Option<String>,
    pub(super) duration_ms: Option<u64>,
}

impl Subtitle {
    pub(super) fn parse(line: &Value) -> Self {
        let mut subtitle = Self::default();
        for run in rows(&line["runs"]) {
            // Separator runs, including the ones between several artists.
            let Some(text) =
                text(&run["text"]).filter(|text| !matches!(*text, "•" | "·" | "&" | ","))
            else {
                continue;
            };
            let page = &run["navigationEndpoint"]["browseEndpoint"]["browseEndpointContextSupportedConfigs"]
                ["browseEndpointContextMusicConfig"];
            let page_type = page["pageType"].as_str().unwrap_or_default();
            if let Some(ms) = parse_duration_text_ms(text) {
                subtitle.duration_ms = Some(ms);
            } else if page_type.contains("ALBUM") {
                subtitle.album = Some(text.to_string());
            } else if !matches!(
                text,
                "Song" | "Video" | "Album" | "EP" | "Single" | "Playlist" | "Artist"
            ) {
                subtitle.artists.push(text.to_string());
            }
        }
        subtitle
    }

    pub(super) fn artist_line(&self) -> Option<String> {
        (!self.artists.is_empty()).then(|| self.artists.join(", "))
    }
}

/// An item of YouTube of which nothing but the title is known.
pub(super) fn new_item(kind: CatalogItemKind, id: &str, title: String) -> CatalogItem {
    CatalogItem::new(PROVIDER_ID, kind, id, title)
}

/// The album, artist or playlist that a link opens.
fn linked_collection(link: &Value, title: String) -> Option<CatalogItem> {
    let endpoint = &link["browseEndpoint"];
    let browse_id = text(&endpoint["browseId"])?;
    let (kind, id) = if browse_id.starts_with("MPREb_") || browse_id.starts_with("OLAK") {
        (CatalogItemKind::Album, browse_id)
    } else if browse_id.starts_with("UC") {
        (CatalogItemKind::Artist, browse_id)
    } else {
        let id = browse_id.strip_prefix("VL").unwrap_or(browse_id);
        (CatalogItemKind::Playlist, id)
    };
    Some(CatalogItem {
        browse_params: endpoint["params"].as_str().map(str::to_string),
        ..new_item(kind, id, title)
    })
}

/// The song or collection that the link of a card opens.
pub(super) fn linked_item(
    link: &Value,
    title: String,
    subtitle: Option<String>,
    cover_url: Option<String>,
) -> Option<CatalogItem> {
    if let Some(video_id) = text(&link["watchEndpoint"]["videoId"]) {
        return Some(CatalogItem {
            subtitle,
            cover_url,
            ..new_item(CatalogItemKind::Track, video_id, title)
        });
    }
    Some(CatalogItem {
        subtitle,
        cover_url: cover_url.map(upscale_art_url),
        ..linked_collection(link, title)?
    })
}

/// A row of a list: a song, or else the collection it leads to.
pub(super) fn parse_responsive_item(item: &Value) -> Option<CatalogItem> {
    let title = runs_text(flex_column(item, 0))?;
    let cover_url = music_thumbnail(&item["thumbnail"]);
    let play_button = &item["overlay"]["musicItemThumbnailOverlayRenderer"]["content"]["musicPlayButtonRenderer"]
        ["playNavigationEndpoint"];
    let video_id = text(&item["playlistItemData"]["videoId"])
        .or_else(|| text(&play_button["watchEndpoint"]["videoId"]));
    let (linked, cover_url) = match video_id {
        Some(id) => (new_item(CatalogItemKind::Track, id, title), cover_url),
        None => (
            linked_collection(&item["navigationEndpoint"], title)?,
            cover_url.map(upscale_art_url),
        ),
    };

    let line = Subtitle::parse(flex_column(item, 1));
    let fixed_column_ms = || {
        rows(&item["fixedColumns"]).iter().find_map(|column| {
            let text = &column["musicResponsiveListItemFixedColumnRenderer"]["text"];
            parse_duration_text_ms(&runs_text(text)?)
        })
    };
    Some(CatalogItem {
        subtitle: line.artist_line(),
        duration_ms: line.duration_ms.or_else(fixed_column_ms),
        album: line.album,
        cover_url,
        explicit: rows(&item["badges"]).iter().any(|badge| {
            badge["musicInlineBadgeRenderer"]["icon"]["iconType"] == "MUSIC_EXPLICIT_BADGE"
        }),
        browse_params: None,
        ..linked
    })
}

/// A card: a picture with two lines of text below it.
pub(super) fn parse_two_row_item(item: &Value) -> Option<CatalogItem> {
    linked_item(
        &item["navigationEndpoint"],
        runs_text(&item["title"])?,
        runs_text(&item["subtitle"]),
        music_thumbnail(&item["thumbnailRenderer"]),
    )
}
