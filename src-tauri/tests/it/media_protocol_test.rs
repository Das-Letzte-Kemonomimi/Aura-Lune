#[cfg(not(windows))]
use auralune_desktop::media_protocol::serve_background;
use auralune_desktop::media_protocol::{
    AUDIO_CHUNK_BYTES, ByteRange, CoverVersions, MAX_FULL_AUDIO_BYTES, MAX_FULL_IMAGE_BYTES,
    MAX_FULL_VIDEO_BYTES, MediaRequest, MediaRoute, answer_limit, capped_range, current_cover_url,
    etag_matches, media_origin, parse_media_route, parse_range, radio_cover_url, response_options,
    serve_audio_file, serve_media_file, track_cover_url,
};
use auralune_desktop::platform::TargetOs;

#[cfg(not(windows))]
fn ranged(range: &str) -> MediaRequest {
    MediaRequest {
        range: Some(range.to_string()),
        ..MediaRequest::default()
    }
}

fn if_none_match(etag: &str) -> MediaRequest {
    MediaRequest {
        if_none_match: Some(etag.to_string()),
        ..MediaRequest::default()
    }
}

fn head() -> MediaRequest {
    MediaRequest {
        head_only: true,
        ..MediaRequest::default()
    }
}

#[test]
fn parses_album_track_and_current_cover_routes() {
    assert_eq!(
        parse_media_route("auralune-media://localhost/cover/album/42?s=256&v=0123abcd"),
        Some(MediaRoute::AlbumCover {
            album_id: 42,
            size: 256,
        })
    );
    assert_eq!(
        parse_media_route("/cover/album/7?s=768"),
        Some(MediaRoute::AlbumCover {
            album_id: 7,
            size: 768,
        })
    );
    assert_eq!(
        parse_media_route("/cover/track/99"),
        Some(MediaRoute::TrackCover {
            track_id: 99,
            size: 256,
        })
    );
    assert_eq!(
        parse_media_route("auralune-media://localhost/cover/current?s=768&v=ff"),
        Some(MediaRoute::CurrentCover { size: 768 })
    );
}

#[test]
fn parses_valid_background_routes_and_rejects_traversal() {
    let sha = "a".repeat(64);
    assert_eq!(
        parse_media_route(&format!("auralune-media://localhost/bg/{sha}.mp4")),
        Some(MediaRoute::Background {
            file_name: format!("{sha}.mp4"),
        })
    );
    assert_eq!(
        parse_media_route("/bg/deadbeef.WEBM"),
        Some(MediaRoute::Background {
            file_name: "deadbeef.WEBM".to_string(),
        })
    );
    assert_eq!(parse_media_route("/bg/../etc/passwd"), None);
    assert_eq!(parse_media_route("/bg/foo.svg"), None);
    assert_eq!(parse_media_route("/bg/foo.bar.png"), None);
    assert_eq!(
        parse_media_route(&radio_cover_url(&format!("{sha}.png"))),
        Some(MediaRoute::RadioCover {
            file_name: format!("{sha}.png"),
        })
    );
    assert_eq!(parse_media_route("/radio-cover/deadbeef.mp4"), None);
    assert_eq!(parse_media_route("/radio-cover/../secret.png"), None);
    assert_eq!(parse_media_route("/cover/album/0?s=256"), None);
    assert_eq!(parse_media_route("/cover/album/-5?s=256"), None);
    assert_eq!(parse_media_route("/cover/album/1?s=1024"), None);
}

#[test]
fn parses_http_byte_ranges() {
    assert_eq!(
        parse_range("bytes=0-1023", 4096),
        Some(ByteRange {
            start: 0,
            end: 1023
        })
    );
    assert_eq!(
        parse_range("bytes=1000-", 4096),
        Some(ByteRange {
            start: 1000,
            end: 4095,
        })
    );
    assert_eq!(
        parse_range("bytes=0-999999", 4096),
        Some(ByteRange {
            start: 0,
            end: 4095
        })
    );
    assert_eq!(
        parse_range("bytes=-512", 4096),
        Some(ByteRange {
            start: 3584,
            end: 4095,
        })
    );
    assert_eq!(parse_range("bytes=5000-", 4096), None);
    assert_eq!(parse_range("bytes=200-100", 4096), None);
    assert_eq!(parse_range("bytes=0-1,2-3", 4096), None);
    assert_eq!(parse_range("bytes=0-0", 0), None);
}

#[test]
fn url_builders_carry_ids_and_cache_bust_versions() {
    let origin = media_origin();
    let covers = CoverVersions::default();
    let url = covers.url(12, "/home/music/Album/cover.jpg");
    assert!(url.starts_with(&format!("{origin}/cover/album/12?s=256&v=")));
    assert!(!url.contains("/home/music"));

    covers.bump(12);
    let busted = covers.url(12, "/home/music/Album/cover.jpg");
    covers.bump(12);
    assert_ne!(url, busted);
    assert_ne!(busted, covers.url(12, "/home/music/Album/cover.jpg"));
    assert_eq!(covers.url_opt(12, Some(" ")), None);

    assert_eq!(
        covers.url(12, "https://coverartarchive.org/release/1/front"),
        "https://coverartarchive.org/release/1/front"
    );
    assert_eq!(
        track_cover_url(55, "abc"),
        format!("{origin}/cover/track/55?s=256&v=abc")
    );
    assert_eq!(
        current_cover_url("def"),
        format!("{origin}/cover/current?s=256&v=def")
    );
}

#[test]
fn parses_track_audio_route_and_rejects_bad_ids() {
    assert_eq!(
        parse_media_route("auralune-media://localhost/audio/track/12"),
        Some(MediaRoute::TrackAudio { track_id: 12 })
    );
    assert_eq!(parse_media_route("/audio/track/0"), None);
    assert_eq!(parse_media_route("/audio/track/-3"), None);
    assert_eq!(parse_media_route("/audio/track/abc"), None);
    assert_eq!(parse_media_route("/audio/track/1/extra"), None);
    assert_eq!(parse_media_route("/audio/track/../1"), None);
}

#[test]
fn parses_windows_https_media_origin_and_rejects_plain_http() {
    let sha = "b".repeat(64);
    assert_eq!(
        parse_media_route("https://auralune-media.localhost/cover/album/42?s=768&v=1"),
        Some(MediaRoute::AlbumCover {
            album_id: 42,
            size: 768,
        })
    );
    assert_eq!(
        parse_media_route("https://auralune-media.localhost/cover/track/7?s=256"),
        Some(MediaRoute::TrackCover {
            track_id: 7,
            size: 256,
        })
    );
    assert_eq!(
        parse_media_route(&format!("https://auralune-media.localhost/bg/{sha}.webm")),
        Some(MediaRoute::Background {
            file_name: format!("{sha}.webm"),
        })
    );
    assert_eq!(
        parse_media_route(&format!(
            "https://auralune-media.localhost/radio-cover/{sha}.png"
        )),
        Some(MediaRoute::RadioCover {
            file_name: format!("{sha}.png"),
        })
    );
    assert_eq!(
        parse_media_route(&format!(
            "https://auralune-media.localhost/playlist-cover/{sha}.jpg"
        )),
        Some(MediaRoute::PlaylistCover {
            file_name: format!("{sha}.jpg"),
        })
    );
    assert_eq!(
        parse_media_route("https://auralune-media.localhost/provider-cover/navidrome/al-1%2Fcover"),
        Some(MediaRoute::ProviderCover {
            provider_id: "navidrome".to_string(),
            cover_id: "al-1/cover".to_string(),
        })
    );
    assert_eq!(
        parse_media_route("https://auralune-media.localhost/audio/track/12"),
        Some(MediaRoute::TrackAudio { track_id: 12 })
    );
    assert_eq!(
        parse_media_route("http://auralune-media.localhost/audio/track/12"),
        None
    );
    assert_eq!(
        parse_media_route("https://auralune-media.localhost/bg/../secret.png"),
        None
    );
}

#[test]
fn audio_chunks_are_capped_and_follow_the_asked_range() {
    let total = AUDIO_CHUNK_BYTES * 5;
    // No Range header: the first chunk.
    assert_eq!(
        capped_range(None, total, AUDIO_CHUNK_BYTES),
        Some(ByteRange {
            start: 0,
            end: AUDIO_CHUNK_BYTES - 1
        })
    );
    // An open-ended range is capped at one chunk.
    assert_eq!(
        capped_range(Some("bytes=100-"), total, AUDIO_CHUNK_BYTES),
        Some(ByteRange {
            start: 100,
            end: 100 + AUDIO_CHUNK_BYTES - 1
        })
    );
    // A small asked range is answered as asked.
    assert_eq!(
        capped_range(Some("bytes=10-19"), total, AUDIO_CHUNK_BYTES),
        Some(ByteRange { start: 10, end: 19 })
    );
    // A small file fits in one chunk.
    assert_eq!(
        capped_range(None, 1000, AUDIO_CHUNK_BYTES),
        Some(ByteRange { start: 0, end: 999 })
    );
    assert_eq!(
        capped_range(Some("bytes=5000-"), 1000, AUDIO_CHUNK_BYTES),
        None
    );
    assert_eq!(capped_range(None, 0, AUDIO_CHUNK_BYTES), None);
}

#[test]
fn preflight_head_and_range_cap_set_cors_and_lengths() {
    let preflight = response_options();
    assert_eq!(preflight.status(), 204);
    assert_eq!(
        preflight
            .headers()
            .get("access-control-allow-origin")
            .unwrap(),
        "*"
    );

    let tmp = std::env::temp_dir().join(format!("auralune_proto_test_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let img_path = tmp.join("bg.png");
    std::fs::write(&img_path, vec![0x89u8, 0x50, 0x4E, 0x47, 1, 2, 3, 4]).unwrap();

    let get_resp = serve_media_file(&tmp.join("bg.png"), &["png"], &MediaRequest::default());
    assert_eq!(get_resp.status(), 200);
    assert_eq!(
        get_resp
            .headers()
            .get("access-control-allow-origin")
            .unwrap(),
        "*"
    );
    assert_eq!(get_resp.body().len(), 8);

    let etag = get_resp.headers()["etag"].to_str().unwrap();
    let unchanged = serve_media_file(&tmp.join("bg.png"), &["png"], &if_none_match(etag));
    assert_eq!(unchanged.status(), 304);
    assert!(unchanged.body().is_empty());

    let head_resp = serve_media_file(&tmp.join("bg.png"), &["png"], &head());
    assert_eq!(head_resp.status(), 200);
    assert_eq!(head_resp.headers().get("content-length").unwrap(), "8");
    assert!(head_resp.body().is_empty());

    let large_img_path = tmp.join("wallpaper.png");
    let large_img_len = (AUDIO_CHUNK_BYTES + 1024) as usize;
    std::fs::write(&large_img_path, vec![0x42u8; large_img_len]).unwrap();
    let full_img = serve_media_file(
        &tmp.join("wallpaper.png"),
        &["png"],
        &MediaRequest::default(),
    );
    assert_eq!(full_img.status(), 200);
    assert_eq!(full_img.body().len(), large_img_len);
    assert_eq!(
        full_img.headers().get("content-length").unwrap(),
        &large_img_len.to_string()
    );

    let _ = std::fs::remove_dir_all(&tmp);
}

fn sparse_file(path: &std::path::Path, len: u64) {
    let file = std::fs::File::create(path).unwrap();
    file.set_len(len).unwrap();
}

#[test]
fn a_huge_image_without_a_range_is_answered_in_chunks_not_read_whole() {
    let tmp = std::env::temp_dir().join(format!("auralune-media-huge-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let total = MAX_FULL_IMAGE_BYTES + 1;
    sparse_file(&tmp.join("huge.png"), total);

    let resp = serve_media_file(&tmp.join("huge.png"), &["png"], &MediaRequest::default());

    assert_eq!(resp.status(), 206);
    assert_eq!(resp.body().len(), AUDIO_CHUNK_BYTES as usize);
    assert_eq!(
        resp.headers().get("content-range").unwrap(),
        &format!("bytes 0-{}/{total}", AUDIO_CHUNK_BYTES - 1)
    );
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn an_image_up_to_the_cap_is_still_answered_whole() {
    let tmp = std::env::temp_dir().join(format!("auralune-media-cap-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let len = AUDIO_CHUNK_BYTES * 3;
    std::fs::write(tmp.join("wallpaper.webp"), vec![0x42u8; len as usize]).unwrap();

    let resp = serve_media_file(
        &tmp.join("wallpaper.webp"),
        &["webp"],
        &MediaRequest::default(),
    );

    assert_eq!(resp.status(), 200);
    assert_eq!(resp.body().len(), len as usize);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn only_webviews_that_read_the_total_get_a_video_in_chunks() {
    let normal = 8 * 1024 * 1024;
    assert_eq!(
        answer_limit(TargetOs::Linux, normal, MAX_FULL_VIDEO_BYTES),
        normal
    );
    assert_eq!(
        answer_limit(TargetOs::Linux, MAX_FULL_VIDEO_BYTES, MAX_FULL_VIDEO_BYTES),
        MAX_FULL_VIDEO_BYTES
    );
    // Larger than any wallpaper the app stores: never read into memory at once.
    assert_eq!(
        answer_limit(
            TargetOs::Linux,
            MAX_FULL_VIDEO_BYTES + 1,
            MAX_FULL_VIDEO_BYTES
        ),
        AUDIO_CHUNK_BYTES
    );
    assert_eq!(
        answer_limit(TargetOs::Windows, normal, MAX_FULL_VIDEO_BYTES),
        AUDIO_CHUNK_BYTES
    );
}

/// WebKitGTK takes the length of an answer, plus the offset it asked for, as the size of the
/// whole video. A shorter answer hides an index at the end of an mp4 and stops playback early.
#[cfg(not(windows))]
#[test]
fn every_answer_for_a_video_reaches_the_end_of_the_file() {
    let tmp = std::env::temp_dir().join(format!("auralune-media-video-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let total = AUDIO_CHUNK_BYTES * 4;
    let serve = |name: &str, range: Option<&str>| {
        serve_background(
            &tmp.join(name),
            &range.map_or_else(MediaRequest::default, ranged),
            (1920, 1080),
        )
    };

    for name in ["loop.mp4", "loop.webm"] {
        sparse_file(&tmp.join(name), total);

        let whole = serve(name, None);
        assert_eq!(whole.status(), 200, "{name}");
        assert_eq!(whole.body().len() as u64, total, "{name}");
        assert_eq!(whole.headers().get("accept-ranges").unwrap(), "bytes");

        let rest = serve(name, Some("bytes=1000-"));
        assert_eq!(rest.status(), 206, "{name}");
        assert_eq!(1000 + rest.body().len() as u64, total, "{name}");
        assert_eq!(
            rest.headers().get("content-range").unwrap(),
            &format!("bytes 1000-{}/{total}", total - 1)
        );

        // A closed range is still answered as asked.
        let part = serve(name, Some("bytes=10-19"));
        assert_eq!(part.body().len(), 10, "{name}");
    }
    let _ = std::fs::remove_dir_all(&tmp);
}

/// The Recap soundtrack seeks to the chorus, so on WebKitGTK it needs answers that reach the end
/// of the song, up to a size that is still safe to hold in memory.
#[test]
fn only_webviews_that_read_the_total_get_a_song_in_chunks() {
    let song = 40 * 1024 * 1024;
    assert_eq!(
        answer_limit(TargetOs::Linux, song, MAX_FULL_AUDIO_BYTES),
        song
    );
    assert_eq!(
        answer_limit(TargetOs::Linux, MAX_FULL_AUDIO_BYTES, MAX_FULL_AUDIO_BYTES),
        MAX_FULL_AUDIO_BYTES
    );
    assert_eq!(
        answer_limit(
            TargetOs::Linux,
            MAX_FULL_AUDIO_BYTES + 1,
            MAX_FULL_AUDIO_BYTES
        ),
        AUDIO_CHUNK_BYTES
    );
    assert_eq!(
        answer_limit(TargetOs::Windows, song, MAX_FULL_AUDIO_BYTES),
        AUDIO_CHUNK_BYTES
    );
}

#[cfg(not(windows))]
#[test]
fn an_answer_for_a_large_song_reaches_the_end_of_the_file() {
    let tmp = std::env::temp_dir().join(format!("auralune-media-song-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    let total = AUDIO_CHUNK_BYTES * 3;
    let path = tmp.join("song.flac");
    sparse_file(&path, total);

    let whole = serve_audio_file(&path, &MediaRequest::default());
    assert_eq!(whole.status(), 206);
    assert_eq!(whole.body().len() as u64, total);

    let rest = serve_audio_file(&path, &ranged("bytes=1000-"));
    assert_eq!(1000 + rest.body().len() as u64, total);
    assert_eq!(
        rest.headers().get("content-range").unwrap(),
        &format!("bytes 1000-{}/{total}", total - 1)
    );

    // A closed range is still answered as asked.
    let part = serve_audio_file(&path, &ranged("bytes=10-19"));
    assert_eq!(part.body().len(), 10);
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn a_head_request_for_a_huge_image_reads_nothing() {
    let tmp = std::env::temp_dir().join(format!("auralune-media-head-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();
    sparse_file(&tmp.join("huge.jpg"), MAX_FULL_IMAGE_BYTES * 2);

    let resp = serve_media_file(&tmp.join("huge.jpg"), &["jpg"], &head());

    assert!(resp.body().is_empty());
    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn if_none_match_accepts_lists_and_weak_tags() {
    assert!(etag_matches(Some("\"a-1\""), "\"a-1\""));
    assert!(etag_matches(Some("\"x\", W/\"a-1\""), "\"a-1\""));
    assert!(etag_matches(Some("*"), "\"a-1\""));
    assert!(!etag_matches(Some("\"a-2\""), "\"a-1\""));
    assert!(!etag_matches(None, "\"a-1\""));
}

#[test]
fn unchanged_audio_is_not_sent_again() {
    let dir = std::env::temp_dir().join(format!("auralune_audio_etag_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("song.flac");
    std::fs::write(&path, b"first version").unwrap();

    let first = serve_audio_file(&path, &MediaRequest::default());
    assert_eq!(first.status(), 206);
    let etag = first.headers()["etag"].to_str().unwrap().to_string();

    let again = serve_audio_file(&path, &if_none_match(&etag));
    assert_eq!(again.status(), 304);
    assert!(again.body().is_empty());

    std::fs::write(&path, b"a longer second version").unwrap();
    let edited = serve_audio_file(&path, &if_none_match(&etag));
    assert_eq!(edited.status(), 206);
    assert_eq!(edited.body(), b"a longer second version");
    let _ = std::fs::remove_dir_all(&dir);
}
