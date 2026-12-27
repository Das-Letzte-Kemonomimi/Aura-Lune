//! Search suggestions of all three sources. The YouTube answers keep the shape of real guest
//! answers: two layouts picked at random, with directly matched songs and artists in between.

mod common;

use common::{MockServer, Recorded, Reply};
use providers::model::{CatalogItem, CatalogItemKind};
use providers::provider::MusicProvider;
use providers::shared::{MAX_SUGGESTIONS, titles_as_suggestions};
use providers::youtube::innertube::InnerTubeClient;
use providers::youtube::parser::parse_search_suggestions;
use providers::youtube::{YouTubeConfig, YouTubeMusicProvider};
use providers::{
    JellyfinConfig, JellyfinProvider, NavidromeConfig, NavidromeProvider, ProviderError,
};
use serde_json::{Value, json};
use std::sync::Arc;

const COOKIE: &str = "SAPISID=abc123; SID=s1";
const START_PAGE: &str = r#"<script>ytcfg.set({"VISITOR_DATA":"visitor-1","INNERTUBE_API_KEY":"key-1","INNERTUBE_CLIENT_VERSION":"1.99"});</script>"#;

/// A text suggestion as YouTube Music sends it: the typed part of the shown words is bold.
fn suggestion(typed: &str, rest: &str) -> Value {
    let mut runs = vec![json!({ "text": typed, "bold": true })];
    if !rest.is_empty() {
        runs.push(json!({ "text": rest }));
    }
    json!({ "searchSuggestionRenderer": {
        "suggestion": { "runs": runs },
        "navigationEndpoint": {
            "clickTrackingParams": "CAAQ",
            "searchEndpoint": { "query": format!("{typed}{rest}") }
        },
        "trackingParams": "CAAQ",
        "icon": { "iconType": "SEARCH" }
    } })
}

/// A song matched directly, which sits in the same answer and is not a suggestion.
fn direct_match(title: &str) -> Value {
    json!({ "musicResponsiveListItemRenderer": {
        "flexColumns": [{ "musicResponsiveListItemFlexColumnRenderer": {
            "text": { "runs": [{
                "text": title,
                "navigationEndpoint": { "watchEndpoint": { "videoId": "qe8Q7mjxjig" } }
            }] }
        } }],
        "playlistItemData": { "videoId": "qe8Q7mjxjig" }
    } })
}

fn answer(contents: Value) -> Value {
    json!({
        "responseContext": { "visitorData": "visitor-1" },
        "contents": contents,
        "trackingParams": "CAAQ"
    })
}

/// The layout with one section for the texts and one for the direct matches.
fn two_sections() -> Value {
    answer(json!([
        { "searchSuggestionsSectionRenderer": { "contents": [
            suggestion("daft p", "unk"),
            suggestion("daft punk", " get lucky"),
        ] } },
        { "searchSuggestionsSectionRenderer": { "contents": [direct_match("Veridis Quo")] } }
    ]))
}

/// The other layout: both kinds in one shelf.
fn one_shelf() -> Value {
    answer(json!([{ "sectionListRenderer": {
        "contents": [{ "musicShelfRenderer": { "contents": [
            suggestion("daft p", "unk"),
            suggestion("daft punk", " get lucky"),
            direct_match("Veridis Quo"),
        ] } }],
        "trackingParams": "CAAQ"
    } }]))
}

const BOTH: [&str; 2] = ["daft punk", "daft punk get lucky"];

#[test]
fn both_youtube_layouts_give_the_texts_without_the_direct_matches() {
    assert_eq!(parse_search_suggestions(&two_sections(), 8), BOTH);
    assert_eq!(parse_search_suggestions(&one_shelf(), 8), BOTH);
}

#[test]
fn an_answer_without_suggestions_gives_none() {
    let no_match = answer(json!([{ "sectionListRenderer": { "trackingParams": "CAAQ" } }]));
    assert!(parse_search_suggestions(&no_match, 8).is_empty());
    // An empty input is answered without `contents`.
    let empty = json!({ "responseContext": {}, "trackingParams": "CAAQ" });
    assert!(parse_search_suggestions(&empty, 8).is_empty());
}

#[test]
fn youtube_suggestions_are_trimmed_unique_and_limited() {
    let shown_only = json!({ "searchSuggestionRenderer": {
        "suggestion": { "runs": [{ "text": "björk " }, { "text": "jóga " }] }
    } });
    let body = answer(json!([{ "searchSuggestionsSectionRenderer": { "contents": [
        shown_only,
        suggestion("Björk", " Jóga"),
        suggestion(" ", ""),
        suggestion("björk", " army of me"),
        suggestion("björk", " hyperballad"),
    ] } }]));
    assert_eq!(
        parse_search_suggestions(&body, 2),
        ["björk jóga", "björk army of me"]
    );
}

async fn youtube_server() -> MockServer {
    MockServer::start(|request| {
        if request.method == "GET" {
            Reply::ok(START_PAGE)
        } else {
            Reply::ok(one_shelf().to_string())
        }
    })
    .await
}

fn youtube(server: &MockServer, cookie: Option<&str>) -> YouTubeMusicProvider {
    let client = InnerTubeClient::with_base_urls(&server.url, format!("{}/web", server.url));
    YouTubeMusicProvider::new(YouTubeConfig {
        session_cookie: cookie.map(str::to_string),
        shared_innertube: Some(Arc::new(client)),
        ..YouTubeConfig::default()
    })
}

#[tokio::test]
async fn a_signed_in_youtube_account_asks_for_suggestions_as_a_guest() {
    let server = youtube_server().await;
    let provider = youtube(&server, Some(COOKIE));

    assert_eq!(provider.suggest("  daft p ").await.unwrap(), BOTH);

    let requests = server.requests();
    for request in &requests {
        assert_eq!(request.header("Cookie"), None, "{}", request.target);
        assert_eq!(request.header("Authorization"), None, "{}", request.target);
        assert!(!request.contains("abc123"), "{}", request.target);
    }
    let posts: Vec<&Recorded> = requests.iter().filter(|r| r.method == "POST").collect();
    assert_eq!(posts.len(), 1);
    assert!(
        posts[0]
            .target
            .starts_with("/youtubei/v1/music/get_search_suggestions?")
    );
    let body: Value = serde_json::from_str(&posts[0].body).unwrap();
    assert_eq!(body["input"], "daft p");
    assert_eq!(body["context"]["client"]["clientName"], "WEB_REMIX");
}

#[tokio::test]
async fn nothing_typed_is_not_sent_to_youtube() {
    let server = youtube_server().await;
    assert!(
        youtube(&server, None)
            .suggest("  ")
            .await
            .unwrap()
            .is_empty()
    );
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn a_refused_youtube_request_is_an_error_without_a_fallback() {
    let server = MockServer::start(|request| {
        if request.method == "GET" {
            Reply::ok(START_PAGE)
        } else {
            Reply::new(404, "not found")
        }
    })
    .await;

    let result = youtube(&server, None).suggest("daft").await;

    assert!(
        matches!(result, Err(ProviderError::Network(_))),
        "{result:?}"
    );
    let posts = server.requests();
    assert!(posts.iter().all(|r| !r.target.starts_with("/web/")));
}

fn item(kind: CatalogItemKind, title: &str) -> CatalogItem {
    CatalogItem {
        id: title.to_string(),
        provider_id: "navidrome".to_string(),
        kind,
        title: title.to_string(),
        subtitle: None,
        album: None,
        duration_ms: None,
        cover_url: None,
        explicit: false,
        browse_params: None,
    }
}

#[test]
fn found_names_become_suggestions_artists_and_albums_first() {
    use CatalogItemKind::{Album, Artist, Playlist, Track};
    let found = vec![
        item(Track, "Discovery"),
        item(Track, "  Digital Love "),
        item(Playlist, "Daft mix"),
        item(Track, ""),
        item(Album, "Discovery"),
        item(Artist, "Daft Punk"),
    ];
    assert_eq!(
        titles_as_suggestions(found),
        ["Daft Punk", "Discovery", "Daft mix", "Digital Love"]
    );

    let many = (0..20).map(|n| item(Track, &format!("Song {n}"))).collect();
    assert_eq!(titles_as_suggestions(many).len(), MAX_SUGGESTIONS);
}

fn query_of<'a>(request: &'a Recorded, name: &str) -> Option<&'a str> {
    let query = request.target.split_once('?')?.1;
    query
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
}

#[tokio::test]
async fn navidrome_suggests_from_one_small_search_without_the_playlists() {
    let server = MockServer::start(|_| {
        Reply::ok(
            json!({ "subsonic-response": {
                "status": "ok",
                "searchResult3": {
                    "artist": [{ "id": "ar-1", "name": "Daft Punk" }],
                    "album": [{ "id": "al-1", "name": "Discovery", "artist": "Daft Punk" }],
                    "song": [{ "id": "tr-1", "title": "Da Funk", "artist": "Daft Punk" }]
                }
            } })
            .to_string(),
        )
    })
    .await;
    let provider = NavidromeProvider::new(NavidromeConfig {
        server_url: server.url.clone(),
        username: "alice".to_string(),
        password: "secret".to_string(),
    });

    let texts = provider.suggest(" da ").await.unwrap();

    assert_eq!(texts, ["Daft Punk", "Discovery", "Da Funk"]);
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert!(requests[0].target.starts_with("/rest/search3.view?"));
    for (name, value) in [
        ("query", "da"),
        ("songCount", "4"),
        ("albumCount", "3"),
        ("artistCount", "3"),
    ] {
        assert_eq!(query_of(&requests[0], name), Some(value), "{name}");
    }
}

#[tokio::test]
async fn a_navidrome_failure_is_an_error() {
    let server = MockServer::start(|_| {
        Reply::ok(
            json!({ "subsonic-response": {
                "status": "failed",
                "error": { "code": 40, "message": "Wrong username or password." }
            } })
            .to_string(),
        )
    })
    .await;
    let provider = NavidromeProvider::new(NavidromeConfig {
        server_url: server.url.clone(),
        username: "alice".to_string(),
        password: "old".to_string(),
    });

    assert!(matches!(
        provider.suggest("da").await,
        Err(ProviderError::Auth(_))
    ));
}

#[tokio::test]
async fn jellyfin_suggests_the_names_of_its_first_matches() {
    let server = MockServer::start(|_| {
        Reply::ok(
            json!({ "Items": [
                { "Id": "t1", "Name": "Digital Love", "Type": "Audio" },
                { "Id": "a1", "Name": "Daft Punk", "Type": "MusicArtist" },
                { "Id": "t2", "Name": "digital love", "Type": "Audio" }
            ] })
            .to_string(),
        )
    })
    .await;
    let provider = JellyfinProvider::new(JellyfinConfig {
        server_url: server.url.clone(),
        user_id: "u1".to_string(),
        access_token: "token".to_string(),
        username: "alice".to_string(),
        ..Default::default()
    });

    let texts = provider.suggest("d").await.unwrap();

    assert_eq!(texts, ["Daft Punk", "Digital Love"]);
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    assert_eq!(query_of(&requests[0], "SearchTerm"), Some("d"));
    assert_eq!(query_of(&requests[0], "Limit"), Some("10"));
}
