use providers::model::{CatalogItemKind, CollectionDetail};
use providers::youtube::paging::{append_remaining_pages, MAX_PLAYLIST_PAGES};
use providers::youtube::parser::{
    parse_collection_detail, parse_playlist_continuation_token, parse_search_response,
};
use providers::ProviderError;
use serde_json::{json, Value};
use std::cell::RefCell;

fn text(runs: &[&str]) -> Value {
    let runs: Vec<Value> = runs.iter().map(|t| json!({ "text": t })).collect();
    json!({ "runs": runs })
}

fn column(runs: &[&str]) -> Value {
    json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": text(runs) } })
}

fn thumbnail(url: &str) -> Value {
    json!({ "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [{ "url": url }] } } })
}

/// A collection page with the given header and one track by two artists.
fn collection(kind: CatalogItemKind, header: Value) -> CollectionDetail {
    let body = json!({
        "header": { "musicResponsiveHeaderRenderer": header },
        "contents": [{
            "musicResponsiveListItemRenderer": {
                "playlistItemData": { "videoId": "vid1" },
                "flexColumns": [column(&["APT."]), column(&["ROSÉ", " & ", "Bruno Mars"])]
            }
        }]
    });
    parse_collection_detail(&body, kind, "id1")
}

#[test]
fn album_page_names_its_artist_and_fills_in_the_album() {
    let detail = collection(
        CatalogItemKind::Album,
        json!({
            "title": text(&["rosie"]),
            "straplineTextOne": text(&["ROSÉ"]),
            "subtitle": text(&["Album", " • ", "2024"]),
        }),
    );

    assert_eq!(detail.subtitle.as_deref(), Some("ROSÉ • 2024"));
    assert_eq!(detail.tracks[0].album.as_deref(), Some("rosie"));
    assert_eq!(
        detail.tracks[0].subtitle.as_deref(),
        Some("ROSÉ, Bruno Mars")
    );
}

#[test]
fn playlist_page_names_its_owner_and_leaves_the_album_empty() {
    let detail = collection(
        CatalogItemKind::Playlist,
        json!({
            "title": text(&["Today's Hits"]),
            "subtitle": text(&["Playlist", " • ", "2026"]),
            "facepile": { "avatarStackViewModel": { "text": { "content": "YouTube Music" } } },
        }),
    );

    assert_eq!(detail.subtitle.as_deref(), Some("YouTube Music • 2026"));
    assert_eq!(detail.tracks[0].album, None);
}

#[test]
fn small_artwork_of_a_playlist_result_is_requested_larger() {
    let result = |url: &str| {
        json!({
            "musicResponsiveListItemRenderer": {
                "navigationEndpoint": { "browseEndpoint": { "browseId": "VLPL1" } },
                "thumbnail": thumbnail(url),
                "flexColumns": [column(&["Mix"])]
            }
        })
    };
    let cover = |url: &str| parse_search_response(&result(url), 1).remove(0).cover_url;

    assert_eq!(
        cover("https://yt3.googleusercontent.com/art=w120-h120-l90-rj").as_deref(),
        Some("https://yt3.googleusercontent.com/art=w544-h544-l90-rj")
    );
    // Already large, or not from Google's image host: left alone.
    for url in [
        "https://yt3.googleusercontent.com/art=s1200",
        "https://yt3.googleusercontent.com/art=w1200-h1200",
        "https://img.example/art=w120-h120",
    ] {
        assert_eq!(cover(url).as_deref(), Some(url));
    }
}

fn row(video_id: &str) -> Value {
    json!({
        "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": video_id },
            "flexColumns": [column(&[video_id])]
        }
    })
}

fn next_page_entry(token: &str) -> Value {
    json!({
        "continuationItemRenderer": {
            "continuationEndpoint": { "continuationCommand": { "token": token } }
        }
    })
}

/// The response to a continuation token: more rows, and the next token unless it is the last page.
fn later_page(video_id: &str, next: Option<&str>) -> Value {
    let mut items = vec![row(video_id)];
    items.extend(next.map(next_page_entry));
    json!({
        "onResponseReceivedActions": [{
            "appendContinuationItemsAction": { "continuationItems": items }
        }]
    })
}

fn track_ids(detail: &CollectionDetail) -> Vec<&str> {
    detail.tracks.iter().map(|t| t.id.as_str()).collect()
}

#[tokio::test]
async fn long_playlist_is_loaded_page_by_page() {
    let first = json!({
        "contents": [{
            "musicPlaylistShelfRenderer": { "contents": [row("vid1"), next_page_entry("t2")] }
        }]
    });
    let mut detail = parse_collection_detail(&first, CatalogItemKind::Playlist, "PL1");
    let requested = RefCell::new(Vec::new());

    append_remaining_pages(
        &mut detail,
        parse_playlist_continuation_token(&first),
        |token| {
            requested.borrow_mut().push(token.clone());
            let page = match token.as_str() {
                "t2" => later_page("vid2", Some("t3")),
                _ => later_page("vid3", None),
            };
            async move { Ok(page) }
        },
    )
    .await;

    assert_eq!(*requested.borrow(), ["t2", "t3"]);
    assert_eq!(track_ids(&detail), ["vid1", "vid2", "vid3"]);
}

#[tokio::test]
async fn failed_page_keeps_the_tracks_already_loaded() {
    let mut detail = collection(CatalogItemKind::Playlist, json!({}));

    append_remaining_pages(&mut detail, Some("t2".into()), |_| async {
        Err(ProviderError::Network("offline".into()))
    })
    .await;

    assert_eq!(track_ids(&detail), ["vid1"]);
}

#[tokio::test]
async fn endless_playlist_stops_at_the_page_limit() {
    let mut detail = collection(CatalogItemKind::Playlist, json!({}));

    append_remaining_pages(&mut detail, Some("again".into()), |_| async {
        Ok(later_page("more", Some("again")))
    })
    .await;

    // The first page counts toward the limit.
    assert_eq!(detail.tracks.len(), MAX_PLAYLIST_PAGES);
}
