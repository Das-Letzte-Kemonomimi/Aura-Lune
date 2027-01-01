//! Playlist files: which file each line names when a playlist is imported, and what is written
//! for each song when one is exported.

use domain::m3u::{M3uEntry, M3uPlaylist};
use std::path::Path;

fn paths(content: &str, base: Option<&str>) -> Vec<String> {
    M3uPlaylist::parse(content, "Mix", base.map(Path::new))
        .expect("parse")
        .entries
        .into_iter()
        .map(|e| e.path_or_uri)
        .collect()
}

fn entry(path: &str) -> M3uEntry {
    M3uEntry {
        path_or_uri: path.to_string(),
        title: Some("Title".to_string()),
        artist: Some("Artist".to_string()),
        duration_seconds: Some(60),
    }
}

/// The lines of an export that name a file, in order.
fn exported_paths(entries: &[M3uEntry], base: Option<&str>, relative: bool) -> Vec<String> {
    M3uPlaylist::export_to_m3u8("Mix", entries, base.map(Path::new).filter(|_| relative))
        .lines()
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(str::to_string)
        .collect()
}

#[test]
fn lines_that_point_out_of_the_playlist_folder_are_resolved() {
    let found = paths(
        "../Albums/a.flac\n./b.flac\nsub/../c.flac\nsub/./deeper/../../d.flac\n",
        Some("/music/playlists"),
    );

    assert_eq!(
        found,
        [
            "/music/Albums/a.flac",
            "/music/playlists/b.flac",
            "/music/playlists/c.flac",
            "/music/playlists/d.flac",
        ]
    );
}

#[test]
fn a_line_cannot_climb_above_the_root() {
    let found = paths("../../../../x.flac\n", Some("/music"));

    assert_eq!(found, ["/x.flac"]);
}

#[test]
fn lines_that_name_a_whole_address_are_kept_and_not_joined_to_the_folder() {
    let found = paths(
        concat!(
            "/other/disk/a.flac\n",
            "file:///other/disk/b%20c.flac\n",
            "http://radio.example/stream\n",
            "https://radio.example/stream.mp3\n",
            "C:\\Music\\Rock\\d.flac\n",
            "d:/Music/e.flac\n",
        ),
        Some("/music/playlists"),
    );

    assert_eq!(
        found,
        [
            "/other/disk/a.flac",
            "file:///other/disk/b%20c.flac",
            "http://radio.example/stream",
            "https://radio.example/stream.mp3",
            "C:/Music/Rock/d.flac",
            "d:/Music/e.flac",
        ]
    );
}

#[test]
fn windows_separators_in_a_relative_line_become_folders() {
    let found = paths(
        "Albums\\Rock\\a.flac\n..\\b.flac\n",
        Some("/music/playlists"),
    );

    assert_eq!(
        found,
        ["/music/playlists/Albums/Rock/a.flac", "/music/b.flac"]
    );
}

#[test]
fn without_a_folder_a_relative_line_stays_as_written() {
    let found = paths("Albums\\a.flac\n../b.flac\n", None);

    assert_eq!(found, ["Albums/a.flac", "../b.flac"]);
}

#[test]
fn comments_blank_lines_and_windows_line_ends_are_not_songs() {
    let content = "#EXTM3U\r\n#PLAYLIST:Mix\r\n\r\n   \r\n# a note\r\n#EXTALB:Album\r\n  a.flac  \r\n\r\nb.flac\r\n";

    let found = paths(content, Some("/m"));

    assert_eq!(found, ["/m/a.flac", "/m/b.flac"]);
}

#[test]
fn song_details_belong_to_the_next_line_only() {
    let content = "#EXTINF:215,Aiko - Drizzle\na.flac\nb.flac\n";

    let playlist = M3uPlaylist::parse(content, "Mix", None).unwrap();

    assert_eq!(playlist.entries[0].artist.as_deref(), Some("Aiko"));
    assert_eq!(playlist.entries[0].title.as_deref(), Some("Drizzle"));
    assert_eq!(playlist.entries[0].duration_seconds, Some(215));
    assert_eq!(
        playlist.entries[1],
        M3uEntry {
            path_or_uri: "b.flac".to_string(),
            title: None,
            artist: None,
            duration_seconds: None,
        }
    );
}

#[test]
fn song_details_are_read_as_far_as_they_make_sense() {
    let content = concat!(
        // Only the first dash splits artist and title.
        "#EXTINF:10,Simon - Garfunkel - Live\na.flac\n",
        // No dash: a title alone.
        "#EXTINF:20,Just A Title\nb.flac\n",
        // A length that is not a number is dropped, the names are kept.
        "#EXTINF:3:25,Aiko - Drizzle\nc.flac\n",
        // Nothing after the dash.
        "#EXTINF:30,Aiko - \nd.flac\n",
        // No comma at all: nothing can be told apart.
        "#EXTINF:40\ne.flac\n",
        // A dash without spaces belongs to the name.
        "#EXTINF: 50 , AC-DC\nf.flac\n",
    );

    let e = M3uPlaylist::parse(content, "Mix", None).unwrap().entries;

    assert_eq!(
        (e[0].artist.as_deref(), e[0].title.as_deref()),
        (Some("Simon"), Some("Garfunkel - Live"))
    );
    assert_eq!(
        (e[1].artist.as_deref(), e[1].title.as_deref()),
        (None, Some("Just A Title"))
    );
    assert_eq!(e[1].duration_seconds, Some(20));
    assert_eq!(
        (e[2].artist.as_deref(), e[2].title.as_deref()),
        (Some("Aiko"), Some("Drizzle"))
    );
    assert_eq!(e[2].duration_seconds, None);
    assert_eq!(
        (e[3].artist.as_deref(), e[3].title.as_deref()),
        (None, Some("Aiko -"))
    );
    assert_eq!(
        (
            e[4].artist.as_deref(),
            e[4].title.as_deref(),
            e[4].duration_seconds
        ),
        (None, None, None)
    );
    assert_eq!(
        (
            e[5].artist.as_deref(),
            e[5].title.as_deref(),
            e[5].duration_seconds
        ),
        (None, Some("AC-DC"), Some(50))
    );
}

#[test]
fn an_empty_file_is_an_empty_playlist() {
    let playlist = M3uPlaylist::parse("", "Empty", Some(Path::new("/m"))).unwrap();

    assert_eq!(playlist.name, "Empty");
    assert!(playlist.entries.is_empty());
    assert!(
        M3uPlaylist::parse("#EXTM3U\n#EXTINF:1,A - B\n", "Mix", None)
            .unwrap()
            .entries
            .is_empty()
    );
}

#[test]
fn songs_inside_the_playlist_folder_are_written_relative_to_it() {
    let written = exported_paths(
        &[
            entry("/music/Albums/Rock/a.flac"),
            entry("file:///music/b.flac"),
            entry("file://localhost/music/Live/c.flac"),
        ],
        Some("/music"),
        true,
    );

    assert_eq!(written, ["Albums/Rock/a.flac", "b.flac", "Live/c.flac"]);
}

#[test]
fn songs_outside_the_playlist_folder_keep_their_whole_path() {
    let written = exported_paths(
        &[
            entry("/other/a.flac"),
            // The same letters at the start, but another folder.
            entry("/music2/b.flac"),
            entry("/musi/c.flac"),
        ],
        Some("/music"),
        true,
    );

    assert_eq!(written, ["/other/a.flac", "/music2/b.flac", "/musi/c.flac"]);
}

#[test]
fn stations_are_written_as_their_address_whatever_the_folder() {
    let written = exported_paths(
        &[
            entry("https://radio.example/music/stream"),
            entry("http://radio.example/stream"),
        ],
        Some("/music"),
        true,
    );

    assert_eq!(
        written,
        [
            "https://radio.example/music/stream",
            "http://radio.example/stream"
        ]
    );
}

#[test]
fn whole_paths_are_written_when_relative_ones_were_not_asked_for_or_no_folder_is_known() {
    let songs = [entry("/music/Albums/a.flac"), entry("file:///music/b.flac")];

    assert_eq!(
        exported_paths(&songs, Some("/music"), false),
        ["/music/Albums/a.flac", "file:///music/b.flac"]
    );
    assert_eq!(
        exported_paths(&songs, None, true),
        ["/music/Albums/a.flac", "file:///music/b.flac"]
    );
}

#[test]
fn a_windows_folder_matches_whatever_the_case_or_separator_but_only_as_a_whole_name() {
    let written = exported_paths(
        &[
            entry(r"C:\Music\Rock\a.flac"),
            entry("c:/music/Pop/b.flac"),
            entry(r"C:\MusicOld\c.flac"),
            entry(r"D:\Music\d.flac"),
            // The folder itself is not a song inside it.
            entry(r"C:\Music"),
        ],
        Some(r"c:\MUSIC\"),
        true,
    );

    assert_eq!(
        written,
        [
            r"Rock\a.flac",
            r"Pop\b.flac",
            r"C:\MusicOld\c.flac",
            r"D:\Music\d.flac",
            r"C:\Music",
        ]
    );
}

#[test]
fn a_song_without_details_is_written_with_placeholders_and_no_length() {
    let exported = M3uPlaylist::export_to_m3u8(
        "Road Trip",
        &[M3uEntry {
            path_or_uri: "/music/a.flac".to_string(),
            title: None,
            artist: None,
            duration_seconds: None,
        }],
        None,
    );

    assert_eq!(
        exported,
        "#EXTM3U\n#PLAYLIST:Road Trip\n\n#EXTINF:-1,Unknown Artist - Unknown Title\n/music/a.flac\n"
    );
}

#[test]
fn an_exported_playlist_reads_back_as_the_same_songs() {
    let songs = vec![
        M3uEntry {
            path_or_uri: "/music/Albums/Rock/a b.flac".to_string(),
            title: Some("Drizzle - Live".to_string()),
            artist: Some("Aiko".to_string()),
            duration_seconds: Some(215),
        },
        M3uEntry {
            path_or_uri: "https://radio.example/stream".to_string(),
            title: Some("Night Radio".to_string()),
            artist: Some("Station".to_string()),
            duration_seconds: Some(-1),
        },
    ];

    let exported = M3uPlaylist::export_to_m3u8("Mix", &songs, Some(Path::new("/music")));
    let read_back = M3uPlaylist::parse(&exported, "Mix", Some(Path::new("/music"))).unwrap();

    assert_eq!(read_back.entries, songs);
}

#[test]
fn a_song_whose_name_starts_with_a_hash_survives_a_relative_export() {
    let songs = [entry("/music/#1 Crush.mp3"), entry("/music/#Mixes/a.mp3")];
    let text = M3uPlaylist::export_to_m3u8("Mix", &songs, Some(Path::new("/music")));

    assert_eq!(
        paths(&text, Some("/music")),
        ["/music/#1 Crush.mp3", "/music/#Mixes/a.mp3"]
    );
}

#[test]
fn a_byte_order_mark_is_not_part_of_the_first_line() {
    assert_eq!(paths("\u{feff}#EXTM3U\n/a.mp3\n", None), ["/a.mp3"]);
    assert_eq!(paths("\u{feff}/a.mp3\n", None), ["/a.mp3"]);
}

#[test]
fn a_windows_song_outside_the_folder_with_letters_of_several_bytes_is_exported() {
    let song = r"C:\Users\Zoé\a.mp3";
    // The folder is as long as the song's path up to the middle of the é.
    let folder = r"C:\Users\Ala";

    assert_eq!(exported_paths(&[entry(song)], Some(folder), true), [song]);
}

#[test]
fn a_line_break_in_a_tag_does_not_become_another_song() {
    let song = M3uEntry {
        title: Some("First line\r\nsecond line".to_string()),
        ..entry("/music/a.flac")
    };

    let exported = M3uPlaylist::export_to_m3u8("My\nmix", &[song], None);

    let read = M3uPlaylist::parse(&exported, "Mix", None).unwrap();
    assert_eq!(read.entries.len(), 1);
    assert_eq!(read.entries[0].path_or_uri, "/music/a.flac");
}
