use super::*;
use std::path::Path;

#[test]
fn audio_format_maps_supported_codecs_and_defaults_to_best() {
    assert_eq!(ytdlp_audio_format(None), "best");
    assert_eq!(ytdlp_audio_format(Some("original")), "best");
    assert_eq!(ytdlp_audio_format(Some("unknown")), "best");
    assert_eq!(ytdlp_audio_format(Some("FLAC")), "flac");
    assert_eq!(ytdlp_audio_format(Some(" mp3 ")), "mp3");
    assert_eq!(ytdlp_audio_format(Some("opus")), "opus");
    assert_eq!(ytdlp_audio_format(Some("m4a")), "m4a");
    assert_eq!(ytdlp_audio_format(Some("aac")), "m4a");
    assert_eq!(ytdlp_audio_format(Some("wav")), "wav");
    assert_eq!(ytdlp_audio_format(Some("ogg")), "vorbis");
}

#[test]
fn needs_ffmpeg_when_transcoding_and_for_anything_from_youtube() {
    let elsewhere = "https://soundcloud.com/artist/track";
    assert!(!needs_ffmpeg("best", elsewhere));
    for format in ["flac", "mp3", "opus", "m4a", "wav", "vorbis"] {
        assert!(needs_ffmpeg(format, elsewhere), "{format}");
    }
    // YouTube's audio comes in WebM, which even "Original" has to repackage.
    assert!(needs_ffmpeg("best", TRACK_URL));
}

#[test]
fn ffmpeg_advice_offers_original_only_where_it_would_work() {
    let elsewhere = "https://soundcloud.com/artist/track";
    assert!(ffmpeg_missing_message("mp3", elsewhere).contains("choose Original"));
    for format in ["best", "mp3"] {
        let message = ffmpeg_missing_message(format, TRACK_URL);
        assert!(message.contains("ffmpeg"), "{message}");
        assert!(!message.contains("Original"), "{message}");
    }
}

#[test]
fn every_audio_format_accepts_only_its_own_extension() {
    let cases = [
        (Some("flac"), "flac"),
        (Some("mp3"), "mp3"),
        (Some("opus"), "opus"),
        (Some("m4a"), "m4a"),
        (Some("wav"), "wav"),
        (Some("vorbis"), "ogg"),
    ];
    for (requested, extension) in cases {
        let format = ytdlp_audio_format(requested);
        let own = PathBuf::from(format!("/music/Song.{extension}"));
        assert!(is_expected_output(format, &own), "{format}");
        assert!(
            !is_expected_output(format, Path::new("/music/Song.webm")),
            "{format}"
        );
    }

    let original = ytdlp_audio_format(None);
    for name in [
        "a.opus", "a.M4A", "a.mp3", "a.flac", "a.aiff", "a.mka", "a.wma",
    ] {
        assert!(is_expected_output(original, Path::new(name)), "{name}");
    }
    assert!(!is_expected_output(original, Path::new("a.webm")));
    assert!(!is_expected_output(original, Path::new("a")));
}

#[test]
fn download_args_ask_for_progress_and_live_through_a_failed_song() {
    let args = build_download_args(&track_spec(TRACK_URL, None));

    // `--print` makes yt-dlp quiet, which would drop the progress lines.
    assert!(args.iter().any(|a| a == "--progress"));
    assert!(args.iter().any(|a| a == "--ignore-errors"));
    // The app embeds the cover: yt-dlp needs an extra module for most formats.
    assert!(!args.iter().any(|a| a == "--embed-thumbnail"));
    assert!(args.windows(2).any(|w| w == ["--print", AFTER_MOVE_PRINT]));
    assert!(
        args.windows(2)
            .any(|w| w == ["--progress-template", PROGRESS_TEMPLATE])
    );
    // The size of the list comes with both lines, and titles as ASCII JSON.
    assert!(PROGRESS_TEMPLATE.ends_with("\t%(info.n_entries)s"));
    assert!(PROGRESS_TEMPLATE.contains("\t%(info.title)j\t"));
    assert!(AFTER_MOVE_PRINT.ends_with("\t%(n_entries)s"));
    // `info.` is a prefix of the progress template only; in `--print` it gives `NA`.
    assert!(!AFTER_MOVE_PRINT.contains("info."));
    assert!(AFTER_MOVE_PRINT.contains(",duration}"));
}

#[test]
fn error_lines_name_their_video_when_yt_dlp_does() {
    let error = |video_id: Option<&str>, message: &str| {
        Some(YtDlpError {
            video_id: video_id.map(str::to_string),
            message: message.to_string(),
        })
    };
    assert_eq!(
        parse_error_line("ERROR: [youtube] abc-_1: Video unavailable"),
        error(Some("abc-_1"), "Video unavailable")
    );
    // An error about the list itself, one without a video and a post-processing failure.
    assert_eq!(
        parse_error_line("ERROR: [youtube:tab] PL1: Unable to download"),
        error(None, "[youtube:tab] PL1: Unable to download")
    );
    assert_eq!(
        parse_error_line("ERROR: [download] Got error: HTTP Error 403"),
        error(None, "[download] Got error: HTTP Error 403")
    );
    assert_eq!(
        parse_error_line("ERROR: module mutagen was not found."),
        error(None, "module mutagen was not found.")
    );
    assert_eq!(parse_error_line("WARNING: [youtube] abc: slow"), None);
}

#[test]
fn normalize_bitrate_handles_suffixes_and_defaults_to_zero() {
    assert_eq!(normalize_bitrate(None), "0");
    assert_eq!(normalize_bitrate(Some("320kbps")), "320");
    assert_eq!(normalize_bitrate(Some(" 192K ")), "192");
    assert_eq!(normalize_bitrate(Some("96")), "96");
    assert_eq!(normalize_bitrate(Some("999")), "0");
}

#[test]
fn output_template_is_relative_and_starts_with_the_video_folder() {
    assert_eq!(
        build_output_template(Some("flat")),
        "_/_/_/%(id).80B/%(title)s.%(ext)s"
    );
    assert!(
        build_output_template(Some("artist_album"))
            .starts_with("_/_/_/%(id).80B/%(album_artist,artists.0,")
    );
    assert!(
        build_output_template(Some("playlist")).starts_with("_/_/_/%(id).80B/%(playlist_title")
    );
}

#[test]
fn an_unset_layout_is_the_one_the_downloads_form_shows() {
    assert_eq!(normalize_folder_structure(None), "playlist");
    assert_eq!(normalize_folder_structure(Some("")), "playlist");
    assert_eq!(normalize_folder_structure(Some(" Flat ")), "flat");
}

#[test]
fn build_download_args_includes_ignore_config_and_playlist_selection() {
    let args = build_download_args(&DownloadArgsSpec {
        url: "https://music.youtube.com/playlist?list=PL123",
        output_template: "/tmp/out/%(title)s.%(ext)s",
        audio_fmt: "opus",
        bitrate: "192",
        is_playlist: true,
        max_items: Some(10),
        selected_indices: &[1, 3, 5],
        cookies_path: None,
        use_fallback_client: false,
        skip_config: None,
    });
    assert!(args.iter().any(|a| a == "--ignore-config"));
    assert!(args.iter().any(|a| a == "--yes-playlist"));
    assert!(args.windows(2).any(|w| w == ["--playlist-items", "1,3,5"]));
    assert!(args.windows(2).any(|w| w == ["--max-downloads", "10"]));
    assert!(args.windows(2).any(|w| w == ["--audio-format", "opus"]));
    assert_eq!(
        args.last().map(String::as_str),
        Some("https://music.youtube.com/playlist?list=PL123")
    );
}

#[test]
fn build_download_args_uses_no_playlist_for_single_track() {
    let args = build_download_args(&DownloadArgsSpec {
        url: "https://music.youtube.com/watch?v=abc",
        output_template: "/tmp/out/%(title)s.%(ext)s",
        audio_fmt: "best",
        bitrate: "0",
        is_playlist: false,
        max_items: Some(5),
        selected_indices: &[1, 2],
        cookies_path: None,
        use_fallback_client: false,
        skip_config: None,
    });
    assert!(args.iter().any(|a| a == "--no-playlist"));
    assert!(!args.iter().any(|a| a == "--playlist-items"));
    assert!(!args.iter().any(|a| a == "--max-downloads"));
}

fn track_spec<'a>(url: &'a str, cookies_path: Option<&'a Path>) -> DownloadArgsSpec<'a> {
    DownloadArgsSpec {
        url,
        output_template: "/tmp/out/%(title)s.%(ext)s",
        audio_fmt: "best",
        bitrate: "0",
        is_playlist: false,
        max_items: None,
        selected_indices: &[],
        cookies_path,
        use_fallback_client: false,
        skip_config: None,
    }
}

const TRACK_URL: &str = "https://music.youtube.com/watch?v=abc";

#[test]
fn guest_youtube_download_starts_with_the_client_playback_uses() {
    let args = build_download_args(&track_spec(TRACK_URL, None));

    assert!(
        args.windows(2)
            .any(|w| w == ["--extractor-args", "youtube:player_client=visionos"])
    );
    assert!(
        args.windows(2)
            .any(|w| w == ["--concurrent-fragments", "4"])
    );
    assert!(!args.iter().any(|a| a == "--cookies"));
}

#[test]
fn retry_leaves_the_player_clients_to_ytdlp() {
    let args = build_download_args(&DownloadArgsSpec {
        use_fallback_client: true,
        ..track_spec(TRACK_URL, None)
    });

    assert!(!args.iter().any(|a| a == "--extractor-args"));
}

#[test]
fn a_further_run_of_a_list_leaves_out_the_songs_that_are_there() {
    let ids = ["dQw4w9WgXcQ".to_string(), "-abc_def-12".to_string()];
    assert_eq!(
        skip_config(&ids),
        "--match-filters \"id!='dQw4w9WgXcQ' & id!='-abc_def-12'\"\n"
    );

    let args = build_download_args(&DownloadArgsSpec {
        is_playlist: true,
        skip_config: Some(Path::new("/tmp/out/2.conf")),
        ..track_spec("https://music.youtube.com/playlist?list=PL123", None)
    });
    assert!(
        args.windows(2)
            .any(|w| w == ["--config-locations", "/tmp/out/2.conf"])
    );
}

#[test]
fn the_first_run_of_a_playlist_keeps_ytdlp_clients_for_every_track() {
    let args = build_download_args(&DownloadArgsSpec {
        is_playlist: true,
        use_fallback_client: true,
        ..track_spec("https://music.youtube.com/playlist?list=PL123", None)
    });

    assert!(!args.iter().any(|a| a == "--extractor-args"));
    assert!(
        args.windows(2)
            .any(|w| w == ["--concurrent-fragments", "4"])
    );
}

#[test]
fn signed_in_youtube_download_passes_the_cookies_and_keeps_ytdlp_clients() {
    let cookies = Path::new("/data/providers/youtube/cookies.txt");
    let args = build_download_args(&track_spec(TRACK_URL, Some(cookies)));

    assert!(
        args.windows(2)
            .any(|w| w == ["--cookies", "/data/providers/youtube/cookies.txt"])
    );
    // The first client takes no cookies; naming it would cost the formats of a paid account.
    assert!(!args.iter().any(|a| a == "--extractor-args"));
}

#[test]
fn download_from_another_site_never_gets_the_youtube_session() {
    let cookies = Path::new("/data/providers/youtube/cookies.txt");
    for url in [
        "https://soundcloud.com/artist/track",
        "https://youtube.com.example.org/watch?v=abc",
        "http://music.youtube.com/watch?v=abc",
    ] {
        let args = build_download_args(&track_spec(url, Some(cookies)));
        assert!(!args.iter().any(|a| a == "--cookies"), "{url}");
        assert!(!args.iter().any(|a| a == "--extractor-args"), "{url}");
        assert_eq!(args.last().map(String::as_str), Some(url));
    }
}

#[test]
fn youtube_addresses_are_recognised_by_host() {
    assert!(is_youtube_url("https://music.youtube.com/watch?v=abc"));
    assert!(is_youtube_url("https://www.youtube.com/playlist?list=PL1"));
    assert!(is_youtube_url("https://youtube.com/watch?v=abc"));
    assert!(is_youtube_url("https://youtu.be/abc"));
    assert!(!is_youtube_url("https://notyoutube.com/watch?v=abc"));
    assert!(!is_youtube_url("not a url"));
}

#[test]
fn parse_stdout_line_reads_progress_lines() {
    let line = "AURALUNE_PROGRESS\tvid1\t\"Za\\u017c\\u00f3\\u0142\\u0107\"\t 45.2%\t1048576\t2319850\t524288.5\t3\t12";
    assert_eq!(
        parse_stdout_line(line),
        Some(YtDlpStdoutLine::Progress(ParsedProgress {
            video_id: Some("vid1".to_string()),
            title: Some("Zażółć".to_string()),
            percent: Some(45.2),
            downloaded_bytes: Some(1_048_576),
            total_bytes: Some(2_319_850),
            speed_bytes_per_sec: Some(524_288.5),
            eta_seconds: Some(3),
            listed_entries: Some(12),
        }))
    );

    let na_line = "AURALUNE_PROGRESS\tNA\tNA\t100%\tNA\tNone\tNA\tNA";
    assert_eq!(
        parse_stdout_line(na_line),
        Some(YtDlpStdoutLine::Progress(ParsedProgress {
            video_id: None,
            title: None,
            percent: Some(100.0),
            downloaded_bytes: None,
            total_bytes: None,
            speed_bytes_per_sec: None,
            eta_seconds: None,
            listed_entries: None,
        }))
    );

    assert_eq!(parse_stdout_line("[download] Destination: foo.opus"), None);
}

#[test]
fn parse_stdout_line_reads_done_lines() {
    let done_of = |filepath: &str, info: Option<YtDlpItemInfo>, listed_entries| {
        Some(YtDlpStdoutLine::ItemDone(YtDlpDoneLine {
            video_id: Some("vid1".to_string()),
            source_url: Some("https://music.youtube.com/watch?v=vid1".to_string()),
            filepath: PathBuf::from(filepath),
            info: info.map(Box::new),
            listed_entries,
        }))
    };
    let done = |filepath: &str, info| done_of(filepath, info, None);
    let head = "AURALUNE_DONE\tvid1\thttps://music.youtube.com/watch?v=vid1";

    assert_eq!(
        parse_stdout_line(&format!(
            "{head}\t\"/tmp/caf\\u00e9.opus\"\t{{\"title\": \"caf\\u00e9\", \"track\": \"Coffee\", \"playlist_index\": 1, \"duration\": 157.4}}"
        )),
        done(
            "/tmp/café.opus",
            Some(YtDlpItemInfo {
                title: Some("café".to_string()),
                track: Some("Coffee".to_string()),
                playlist_index: Some(1),
                duration: Some(157.4),
                ..YtDlpItemInfo::default()
            })
        )
    );
    // Extra details are optional: without them, or with bad ones, the song still counts.
    assert_eq!(
        parse_stdout_line(&format!("{head}\t\"/tmp/a.opus\"\t{{broken")),
        done("/tmp/a.opus", None)
    );
    assert_eq!(
        parse_stdout_line(&format!("{head}\t/tmp/a.opus")),
        done("/tmp/a.opus", None)
    );
    assert_eq!(
        parse_stdout_line(&format!("{head}\t\"/tmp/a.opus\"\t{{}}\t12")),
        done_of("/tmp/a.opus", Some(YtDlpItemInfo::default()), Some(12))
    );
}

#[test]
fn youtube_provider_item_url_maps_tracks_albums_and_playlists() {
    assert_eq!(
        youtube_provider_item_url(CatalogItemKind::Track, "dQw4w9WgXcQ").unwrap(),
        (
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ".to_string(),
            false
        )
    );
    assert_eq!(
        youtube_provider_item_url(CatalogItemKind::Playlist, "VLPL123").unwrap(),
        (
            "https://music.youtube.com/playlist?list=PL123".to_string(),
            true
        )
    );
    assert_eq!(
        youtube_provider_item_url(CatalogItemKind::Album, "MPREb_abc").unwrap(),
        (
            "https://music.youtube.com/browse/MPREb_abc".to_string(),
            true
        )
    );
    assert_eq!(
        youtube_provider_item_url(CatalogItemKind::Album, "OLAK5uy_xyz").unwrap(),
        (
            "https://music.youtube.com/playlist?list=OLAK5uy_xyz".to_string(),
            true
        )
    );
    assert!(youtube_provider_item_url(CatalogItemKind::Track, "   ").is_err());
    assert!(youtube_provider_item_url(CatalogItemKind::Artist, "UC123").is_err());
}
