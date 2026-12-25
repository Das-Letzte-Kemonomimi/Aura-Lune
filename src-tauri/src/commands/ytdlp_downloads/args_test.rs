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
fn needs_ffmpeg_only_when_transcoding() {
    assert!(!needs_ffmpeg("best"));
    assert!(needs_ffmpeg("flac"));
    assert!(needs_ffmpeg("mp3"));
    assert!(needs_ffmpeg("opus"));
    assert!(needs_ffmpeg("m4a"));
    assert!(needs_ffmpeg("wav"));
    assert!(needs_ffmpeg("vorbis"));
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
fn output_template_escapes_percent_in_directory_and_formats_layouts() {
    let dir = Path::new("/home/user/100%Music");
    let prefix = format!("/home/user/100%%Music{}", std::path::MAIN_SEPARATOR);
    assert_eq!(
        build_output_template(dir, Some("flat")),
        format!("{prefix}%(title)s.%(ext)s")
    );
    assert!(
        build_output_template(dir, Some("artist_album"))
            .starts_with(format!("{prefix}%(artist").as_str())
    );
    assert!(
        build_output_template(dir, Some("playlist"))
            .starts_with(format!("{prefix}%(playlist_title").as_str())
    );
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
fn playlist_download_keeps_ytdlp_clients_for_every_track() {
    let args = build_download_args(&DownloadArgsSpec {
        is_playlist: true,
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
fn parse_stdout_line_parses_progress_and_done_lines() {
    let line = "AURALUNE_PROGRESS\tvid1\tSong Title\t 45.2%\t1048576\t2319850\t524288.5\t3";
    assert_eq!(
        parse_stdout_line(line),
        Some(YtDlpStdoutLine::Progress(ParsedProgress {
            video_id: Some("vid1".to_string()),
            title: Some("Song Title".to_string()),
            percent: Some(45.2),
            downloaded_bytes: Some(1_048_576),
            total_bytes: Some(2_319_850),
            speed_bytes_per_sec: Some(524_288.5),
            eta_seconds: Some(3),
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
        }))
    );

    let done_line =
        "AURALUNE_DONE\tvid1\thttps://music.youtube.com/watch?v=vid1\t/tmp/Song Title.opus";
    assert_eq!(
        parse_stdout_line(done_line),
        Some(YtDlpStdoutLine::ItemDone {
            video_id: Some("vid1".to_string()),
            source_url: Some("https://music.youtube.com/watch?v=vid1".to_string()),
            filepath: PathBuf::from("/tmp/Song Title.opus"),
        })
    );

    assert_eq!(parse_stdout_line("[download] Destination: foo.opus"), None);
}

#[test]
fn youtube_provider_item_url_maps_tracks_albums_and_playlists() {
    assert_eq!(
        youtube_provider_item_url("track", "dQw4w9WgXcQ").unwrap(),
        (
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ".to_string(),
            false
        )
    );
    assert_eq!(
        youtube_provider_item_url("playlist", "VLPL123").unwrap(),
        (
            "https://music.youtube.com/playlist?list=PL123".to_string(),
            true
        )
    );
    assert_eq!(
        youtube_provider_item_url("album", "MPREb_abc").unwrap(),
        (
            "https://music.youtube.com/browse/MPREb_abc".to_string(),
            true
        )
    );
    assert_eq!(
        youtube_provider_item_url("album", "OLAK5uy_xyz").unwrap(),
        (
            "https://music.youtube.com/playlist?list=OLAK5uy_xyz".to_string(),
            true
        )
    );
    assert!(youtube_provider_item_url("track", "   ").is_err());
    assert!(youtube_provider_item_url("artist", "UC123").is_err());
}
