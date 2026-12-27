use domain::cue::CueSheet;
use domain::m3u::{M3uEntry, M3uPlaylist};
use std::path::Path;

#[test]
fn test_cue_parser_full_album_with_pregap() {
    let cue_text = r#"
REM GENRE "Progressive Rock"
REM DATE 2024
PERFORMER "Aura Band"
TITLE "Celestial Horizons"
FILE "album.flac" WAVE
  TRACK 01 AUDIO
    TITLE "Dawn Overture"
    PERFORMER "Aura Band"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Solar Flares"
    PERFORMER "Guest Guitarist"
    INDEX 00 03:45:00
    INDEX 01 03:48:50
  TRACK 03 AUDIO
    TITLE "Lunar Solitude"
    INDEX 01 07:12:00
"#;

    let cue = CueSheet::parse(cue_text).expect("CUE sheet should parse successfully");
    assert_eq!(cue.file_path, "album.flac");
    assert_eq!(cue.album_title.as_deref(), Some("Celestial Horizons"));
    assert_eq!(cue.album_artist.as_deref(), Some("Aura Band"));
    assert_eq!(cue.genre.as_deref(), Some("Progressive Rock"));
    assert_eq!(cue.date.as_deref(), Some("2024"));
    assert_eq!(cue.tracks.len(), 3);

    // Track 1
    assert_eq!(cue.tracks[0].number, 1);
    assert_eq!(cue.tracks[0].title, "Dawn Overture");
    assert_eq!(cue.tracks[0].performer.as_deref(), Some("Aura Band"));
    assert_eq!(cue.tracks[0].start_offset_ms, 0);

    // Track 2 with INDEX 00 pregap and INDEX 01
    assert_eq!(cue.tracks[1].number, 2);
    assert_eq!(cue.tracks[1].title, "Solar Flares");
    assert_eq!(cue.tracks[1].performer.as_deref(), Some("Guest Guitarist"));
    // 03:48.50 -> 3*60*1000 + 48*1000 + 50*(1000/75) = 180000 + 48000 + 666 = 228666 ms
    assert_eq!(cue.tracks[1].start_offset_ms, 228_666);

    // Duration calculation of track 1: next_start - cur_start
    assert!(cue.tracks[0].duration_ms.is_some());
    assert_eq!(
        cue.tracks[0].duration_ms.unwrap(),
        cue.tracks[1].start_offset_ms
    );

    // Track 3
    assert_eq!(cue.tracks[2].number, 3);
    assert_eq!(cue.tracks[2].title, "Lunar Solitude");
    assert_eq!(
        cue.tracks[2].end_offset_ms, None,
        "Last track has unknown end until file duration is known"
    );
}

#[test]
fn test_m3u_extended_parsing_and_export_roundtrip() {
    let m3u_content = r#"#EXTM3U
#EXTINF:180,Artist One - Song Alpha
track1.flac
#EXTINF:240,Artist Two - Song Beta
subfolder\track2.mp3
#EXTINF:-1,Live Radio Stream
https://stream.example.com/live
"#;

    let base = Path::new("/home/user/music");
    let playlist =
        M3uPlaylist::parse(m3u_content, "Favorite Mix", Some(base)).expect("M3U should parse");

    assert_eq!(playlist.name, "Favorite Mix");
    assert_eq!(playlist.entries.len(), 3);

    // Entry 1: relative path resolved with base
    assert_eq!(playlist.entries[0].title.as_deref(), Some("Song Alpha"));
    assert_eq!(playlist.entries[0].artist.as_deref(), Some("Artist One"));
    assert_eq!(playlist.entries[0].duration_seconds, Some(180));
    assert_eq!(
        playlist.entries[0].path_or_uri,
        "/home/user/music/track1.flac"
    );

    // Entry 2: Windows backslash normalized
    assert_eq!(playlist.entries[1].title.as_deref(), Some("Song Beta"));
    assert!(
        playlist.entries[1]
            .path_or_uri
            .contains("subfolder/track2.mp3")
    );

    // Entry 3: HTTP Stream (not prepended with base path)
    assert_eq!(
        playlist.entries[2].path_or_uri,
        "https://stream.example.com/live"
    );
    assert_eq!(
        playlist.entries[2].title.as_deref(),
        Some("Live Radio Stream")
    );
    assert_eq!(playlist.entries[2].duration_seconds, Some(-1));

    // Export round-trip
    let entries = vec![M3uEntry {
        path_or_uri: "/music/track1.flac".to_string(),
        title: Some("Song Alpha".to_string()),
        artist: Some("Artist One".to_string()),
        duration_seconds: Some(180),
    }];
    let exported = M3uPlaylist::export_to_m3u8("My Mix", &entries, None, false);
    assert!(exported.starts_with("#EXTM3U\n"));
    assert!(exported.contains("#PLAYLIST:My Mix\n"));
    assert!(exported.contains("#EXTINF:180,Artist One - Song Alpha\n"));
    assert!(exported.contains("/music/track1.flac\n"));
}

#[test]
fn test_cue_without_tracks_is_a_parse_error() {
    use domain::{CueSheet, DomainError};
    let err = CueSheet::parse("TITLE \"Pusty album\"\n").unwrap_err();
    assert!(matches!(err, DomainError::Parse(_)), "{err:?}");
}

#[test]
fn test_cue_lowercase_keywords_and_rem_tokens() {
    use domain::CueSheet;
    let cue = r#"rem genre "Genre Fiction"
rem date 2025
performer "Album Artist"
title "Lowercase Album"
file "album.flac" WAVE
  track 01 AUDIO
    title "First Track"
    performer "Track Artist"
    index 01 00:00:00
"#;
    let sheet = CueSheet::parse(cue).expect("Lowercase CUE should parse");
    assert_eq!(sheet.genre.as_deref(), Some("Genre Fiction"));
    assert_eq!(sheet.date.as_deref(), Some("2025"));
    assert_eq!(sheet.album_artist.as_deref(), Some("Album Artist"));
    assert_eq!(sheet.album_title.as_deref(), Some("Lowercase Album"));
    assert_eq!(sheet.file_path, "album.flac");
    assert_eq!(sheet.tracks.len(), 1);
    assert_eq!(sheet.tracks[0].title, "First Track");
    assert_eq!(sheet.tracks[0].performer.as_deref(), Some("Track Artist"));
}

#[test]
fn test_m3u_export_relative_windows_file_uri() {
    let entries = vec![
        M3uEntry {
            path_or_uri: "file:///C:/Users/Alice/Music/Album/01.flac".to_string(),
            title: Some("One".to_string()),
            artist: Some("Artist".to_string()),
            duration_seconds: Some(120),
        },
        M3uEntry {
            path_or_uri: r"c:\users\alice\music\02.mp3".to_string(),
            title: Some("Two".to_string()),
            artist: Some("Artist".to_string()),
            duration_seconds: Some(130),
        },
    ];
    let exported = M3uPlaylist::export_to_m3u8(
        "WinMix",
        &entries,
        Some(Path::new(r"C:\Users\Alice\Music")),
        true,
    );
    assert!(exported.contains("Album\\01.flac\n"), "got:\n{exported}");
    assert!(exported.contains("02.mp3\n"), "got:\n{exported}");
}

#[test]
fn test_cue_with_one_file_per_track_keeps_each_file() {
    let sheet = CueSheet::parse(
        r#"FILE "01.flac" WAVE
  TRACK 01 AUDIO
    INDEX 01 00:00:00
FILE "02.flac" WAVE
  TRACK 02 AUDIO
    INDEX 01 00:00:00
"#,
    )
    .expect("CUE should parse");

    let files: Vec<&str> = sheet.tracks.iter().map(|t| t.audio_file.as_str()).collect();
    assert_eq!(files, ["01.flac", "02.flac"]);
    assert_eq!(sheet.tracks[0].duration_ms, None);
    assert_eq!(sheet.tracks[0].end_offset_ms, None);
}

#[test]
fn test_cue_lengths_stay_within_one_file() {
    let sheet = CueSheet::parse(
        r#"FILE "side-a.flac" WAVE
  TRACK 01 AUDIO
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    INDEX 01 03:00:00
FILE "side-b.flac" WAVE
  TRACK 03 AUDIO
    INDEX 01 04:00:00
"#,
    )
    .expect("CUE should parse");

    let lengths: Vec<Option<u64>> = sheet.tracks.iter().map(|t| t.duration_ms).collect();
    assert_eq!(lengths, [Some(180_000), None, None]);
    assert_eq!(sheet.tracks[1].end_offset_ms, None);
}

#[test]
fn test_cue_gap_in_the_previous_file_does_not_move_the_track_there() {
    let sheet = CueSheet::parse(
        r#"FILE "01.flac" WAVE
  TRACK 01 AUDIO
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    INDEX 00 03:58:00
FILE "02.flac" WAVE
    INDEX 01 00:00:00
"#,
    )
    .expect("CUE should parse");

    assert_eq!(sheet.tracks[1].audio_file, "02.flac");
    assert_eq!(sheet.tracks[1].start_offset_ms, 0);
}

#[test]
fn test_cue_with_the_file_line_after_the_tracks_still_names_the_file() {
    let sheet = CueSheet::parse(
        "TRACK 01 AUDIO\nINDEX 01 00:00:00\nTRACK 02 AUDIO\nINDEX 01 01:00:00\nFILE \"album.flac\" WAVE\n",
    )
    .expect("CUE should parse");

    assert!(sheet.tracks.iter().all(|t| t.audio_file == "album.flac"));
}
