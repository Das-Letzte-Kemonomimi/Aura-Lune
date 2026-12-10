use providers::model::{CatalogItemKind, CollectionDetail};
use providers::youtube::parser::{parse_collection_detail, parse_search_response};
use serde_json::{json, Value};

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
