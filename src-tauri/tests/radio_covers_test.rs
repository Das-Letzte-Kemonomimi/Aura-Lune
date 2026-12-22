use auralune_desktop::commands::playback::{
    detect_station_api, normalize_gensokyo_album_art, parse_gensokyo_playing, parse_icy_tag,
    parse_nightwave_plaza_status, StationApiKind,
};
use auralune_desktop::commands::themes::{store_playlist_cover_file, store_radio_cover_file};
use auralune_desktop::media_protocol::{
    media_origin, parse_media_route, playlist_covers_dir, radio_covers_dir, MediaRoute,
};
use serde_json::json;

#[test]
fn detects_rest_enabled_stations_by_id_or_url() {
    assert_eq!(
        detect_station_api("gensokyo-radio", "https://stream.gensokyoradio.net/3/"),
        StationApiKind::GensokyoRadio
    );
    assert_eq!(
        detect_station_api("custom-1", "https://stream.gensokyoradio.net/1/"),
        StationApiKind::GensokyoRadio
    );
    assert_eq!(
        detect_station_api("nightwave-plaza", "https://radio.plaza.one/mp3"),
        StationApiKind::NightwavePlaza
    );
    assert_eq!(
        detect_station_api("listen-moe-jpop", "https://listen.moe/stream"),
        StationApiKind::None
    );
}

#[test]
fn parses_icy_tags_and_station_fallbacks() {
    assert_eq!(
        parse_icy_tag("Yoasobi - Idol", "LISTEN.moe J-Pop"),
        ("Yoasobi".to_string(), "Idol".to_string())
    );
    assert_eq!(
        parse_icy_tag("LISTEN.moe J-Pop", "LISTEN.moe J-Pop"),
        (
            "LISTEN.moe J-Pop".to_string(),
            "LISTEN.moe J-Pop".to_string()
        )
    );
}

#[test]
fn normalizes_gensokyo_album_art_paths() {
    assert_eq!(normalize_gensokyo_album_art(""), None);
    assert_eq!(
        normalize_gensokyo_album_art("CK-0022P_76c42a7a7e.jpg"),
        Some("https://cdn.gensokyoradio.net/images/albums/500/CK-0022P_76c42a7a7e.jpg".to_string())
    );
    assert_eq!(
        normalize_gensokyo_album_art("200/album_123.png"),
        Some("https://cdn.gensokyoradio.net/images/albums/200/album_123.png".to_string())
    );
    assert_eq!(
        normalize_gensokyo_album_art("http://cdn.gensokyoradio.net/images/albums/500/a.jpg"),
        Some("https://cdn.gensokyoradio.net/images/albums/500/a.jpg".to_string())
    );
}

#[test]
fn parses_nightwave_plaza_and_gensokyo_json_payloads() {
    let plaza_json = json!({
        "song": {
            "artist": "ECHOWRG",
            "album": "when they benefit",
            "title": "Hippity",
            "artwork_src": "https://i.plaza.one/artwork_b12c.jpg",
            "artwork_sm_src": "https://i.plaza.one/artwork_b12c.sm.jpg"
        }
    });
    let plaza = parse_nightwave_plaza_status(&plaza_json).expect("valid nightwave plaza JSON");
    assert_eq!(plaza.artist, "ECHOWRG");
    assert_eq!(plaza.title, "Hippity");
    assert_eq!(plaza.album, "when they benefit");
    assert_eq!(
        plaza.art_url.as_deref(),
        Some("https://i.plaza.one/artwork_b12c.jpg")
    );

    let gensokyo_json = json!({
        "SONGINFO": {
            "TITLE": "esoteria",
            "ARTIST": "Cororo",
            "ALBUM": "Edis revir"
        },
        "MISC": {
            "ALBUMART": "GR-001.jpg"
        }
    });
    let gensokyo = parse_gensokyo_playing(&gensokyo_json).expect("valid gensokyo JSON");
    assert_eq!(gensokyo.artist, "Cororo");
    assert_eq!(gensokyo.title, "esoteria");
    assert_eq!(gensokyo.album, "Edis revir");
    assert_eq!(
        gensokyo.art_url.as_deref(),
        Some("https://cdn.gensokyoradio.net/images/albums/500/GR-001.jpg")
    );
}

struct TestTempDir(std::path::PathBuf);

impl TestTempDir {
    fn new(prefix: &str) -> Self {
        let unique = format!(
            "auralune_{prefix}_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).expect("create temp test dir");
        Self(dir)
    }

    fn path(&self) -> &std::path::Path {
        &self.0
    }
}

impl Drop for TestTempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn stores_custom_radio_cover_as_content_addressed_file() {
    let tmp = TestTempDir::new("radio_cover");
    let data_dir = tmp.path().join("data");
    let src_img = tmp.path().join("cover.png");
    let png_stub = b"\x89PNG\r\n\x1a\ncustom-cover-bytes";
    std::fs::write(&src_img, png_stub).expect("write source png");

    let url = store_radio_cover_file(&data_dir, &src_img).expect("store radio cover");
    assert!(url.starts_with(&format!("{}/radio-cover/", media_origin())));
    assert!(url.ends_with(".png"));

    let MediaRoute::RadioCover { file_name } = parse_media_route(&url).expect("parse radio route")
    else {
        panic!("expected RadioCover route");
    };
    let stored_path = radio_covers_dir(&data_dir).join(file_name);
    assert_eq!(std::fs::read(&stored_path).expect("read stored"), png_stub);
}

#[test]
fn stores_custom_playlist_cover_as_content_addressed_file() {
    let tmp = TestTempDir::new("playlist_cover");
    let data_dir = tmp.path().join("data");
    let src_img = tmp.path().join("playlist.png");
    let png_stub = b"\x89PNG\r\n\x1a\nplaylist-cover-bytes";
    std::fs::write(&src_img, png_stub).expect("write source png");

    let (stored_name, url) =
        store_playlist_cover_file(&data_dir, &src_img).expect("store playlist cover");
    assert!(url.starts_with(&format!("{}/playlist-cover/", media_origin())));
    assert!(url.ends_with(".png"));

    let MediaRoute::PlaylistCover { file_name } =
        parse_media_route(&url).expect("parse playlist cover route")
    else {
        panic!("expected PlaylistCover route");
    };
    assert_eq!(file_name, stored_name);
    let stored_path = playlist_covers_dir(&data_dir).join(file_name);
    assert_eq!(std::fs::read(&stored_path).expect("read stored"), png_stub);
}

#[test]
fn recognizes_and_restores_radio_sessions_instead_of_demo_track() {
    use auralune_desktop::setup::app_init::{
        is_radio_session_state, restore_radio_session_item, SavedSessionState,
    };

    let radio_json = json!({
        "uri": "https://radio.plaza.one/mp3",
        "track_id": null,
        "title": "Nightwave Plaza",
        "artist": "Nightwave Plaza",
        "album": "Internet Radio",
        "position_ms": 0,
        "radio_station": {
            "id": "custom_1",
            "name": "My Vaporwave Station",
            "url": "https://radio.plaza.one/mp3",
            "genre": "Vaporwave",
            "coverUrl": "auralune-media://localhost/radio-cover/abc123.png",
            "discordCoverUrl": "https://cdn.example/cover.jpg"
        }
    });
    let session: SavedSessionState =
        serde_json::from_value(radio_json).expect("deserialize radio session");
    let uri = session.uri.as_deref().unwrap_or("");
    assert!(is_radio_session_state(&session, uri));

    let (item, ctx) = restore_radio_session_item(&session, uri);
    assert!(item.id.starts_with("radio-"));
    assert_eq!(item.track_id, None);
    assert_eq!(item.title, "My Vaporwave Station");
    assert_eq!(item.artist, "My Vaporwave Station");
    assert_eq!(item.album.as_deref(), Some("Internet Radio"));
    assert_eq!(item.duration_ms, 0);
    assert_eq!(ctx.station_id, "custom_1");
    assert_eq!(ctx.station_name, "My Vaporwave Station");
    assert_eq!(
        ctx.default_cover_url.as_deref(),
        Some("auralune-media://localhost/radio-cover/abc123.png")
    );
    assert_eq!(
        ctx.default_discord_cover_url.as_deref(),
        Some("https://cdn.example/cover.jpg")
    );

    let legacy_http_session: SavedSessionState = serde_json::from_value(json!({
        "uri": "https://listen.moe/stream",
        "track_id": null,
        "title": "Some Old Song"
    }))
    .expect("deserialize legacy stream session");
    assert!(is_radio_session_state(
        &legacy_http_session,
        "https://listen.moe/stream"
    ));

    let demo_session: SavedSessionState = serde_json::from_value(json!({
        "uri": "/tmp/Skrzydła Białe.flac",
        "track_id": null,
        "title": "Skrzydła Białe"
    }))
    .expect("deserialize demo session");
    assert!(!is_radio_session_state(
        &demo_session,
        "/tmp/Skrzydła Białe.flac"
    ));
}
