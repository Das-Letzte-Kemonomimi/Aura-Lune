use domain::album_grouping::{
    UNKNOWN_ALBUM, VARIOUS_ARTISTS, album_dir_key, album_title_key, is_placeholder_album,
    is_various_artists, resolve_album_artist, split_disc_suffix,
};
use domain::artist_credit::{artist_match_key, primary_artist_name};
use domain::library_dedupe::{
    DedupeFacts, DuplicateKind, KeeperFacts, MissingKind, classify_missing, is_identical,
    is_relink_match, missing_anchor, pick_keeper, sort_duplicates,
};
use std::path::{Path, PathBuf};

fn primaries(spec: &[(&str, usize)]) -> Vec<(String, String)> {
    spec.iter()
        .flat_map(|(raw, n)| {
            let name = primary_artist_name(raw);
            std::iter::repeat_n((artist_match_key(&name), name), *n)
        })
        .collect()
}

#[test]
fn test_felice_resolves_to_majority_artist() {
    let group = primaries(&[
        ("TENMON & Eiichiro Yanagi", 27),
        ("ELISA", 4),
        ("Mizuki Hayama (cv: Mai Goto)", 2),
        ("Yuko Amamiya (cv: Yumiko Nakajima)", 1),
    ]);
    assert_eq!(
        resolve_album_artist(&vec![None; group.len()], false, &group),
        "TENMON & Eiichiro Yanagi"
    );
}

#[test]
fn test_spelling_variants_count_as_one_artist() {
    let group = primaries(&[
        ("TENMON & Eiichiro Yanagi", 2),
        ("Tenmon & Eiichirou Yanagi", 1),
        ("ELISA", 2),
    ]);
    assert_eq!(
        resolve_album_artist(&[], false, &group),
        "TENMON & Eiichiro Yanagi"
    );
}

#[test]
fn test_even_split_and_minority_give_various_artists() {
    let split = primaries(&[("A", 2), ("B", 2)]);
    assert_eq!(resolve_album_artist(&[], false, &split), VARIOUS_ARTISTS);
    let minority = primaries(&[("A", 2), ("B", 1), ("C", 1), ("D", 1)]);
    assert_eq!(resolve_album_artist(&[], false, &minority), VARIOUS_ARTISTS);
}

#[test]
fn test_compilation_explicit_tag_and_single_artist() {
    let single = primaries(&[("YOASOBI", 5)]);
    assert_eq!(resolve_album_artist(&[], false, &single), "YOASOBI");
    assert_eq!(resolve_album_artist(&[], true, &single), VARIOUS_ARTISTS);
    assert_eq!(
        resolve_album_artist(
            &[None, Some("Tagged"), Some(" Tagged "), Some("Other")],
            true,
            &single
        ),
        "Tagged"
    );
}

#[test]
fn test_album_dir_key_collapses_disc_folders() {
    assert_eq!(album_dir_key("/m/Album/CD1/01.flac"), "/m/Album");
    assert_eq!(album_dir_key("/m/Album/Disc 2/01.flac"), "/m/Album");
    assert_eq!(album_dir_key("/m/Album/disk03/01.flac"), "/m/Album");
    assert_eq!(album_dir_key("/m/Album/01.flac"), "/m/Album");
    assert_eq!(
        album_dir_key("/m/Album/CD Extras/01.flac"),
        "/m/Album/CD Extras"
    );
    assert_eq!(album_dir_key("file:///m/Album/01.flac"), "/m/Album");
}

#[test]
fn test_album_title_key_normalizes() {
    assert_eq!(
        album_title_key("  ef - a tale of  melodies.  "),
        album_title_key("EF - A Tale Of Melodies.")
    );
    assert_eq!(album_title_key("ＡＢＣ"), "abc");
}

#[test]
fn test_split_disc_suffix_needs_a_disc_number() {
    for (title, base, disc) in [
        ("OST Alato [Disc 1]", "OST Alato", 1),
        ("Album (CD 2)", "Album", 2),
        ("Album (cd2)", "Album", 2),
        ("Album - Disc 03", "Album", 3),
        ("Album, Disk 4", "Album", 4),
        ("Album Disc 12", "Album", 12),
        ("Album ［Disc 2］", "Album", 2),
    ] {
        assert_eq!(split_disc_suffix(title), Some((base, disc)), "{title}");
    }
    for title in [
        "Orchestral Arrangement Special Disc",
        "Disc 1",
        "[Disc 1]",
        "Album [Disc]",
        "Album [Disc 0]",
        "Album 2",
        "Compact cd1x",
        "ABCD 2",
    ] {
        assert_eq!(split_disc_suffix(title), None, "{title}");
    }
}

#[test]
fn test_is_various_artists() {
    for name in [
        "Various Artists",
        "VARIOUS",
        "V.A.",
        "va",
        "V/A",
        "Various Artist",
    ] {
        assert!(is_various_artists(name), "{name}");
    }
    for name in ["", "Vanessa", "Various Production", "Unknown Artist"] {
        assert!(!is_various_artists(name), "{name}");
    }
}

fn facts(md5: Option<&str>, track_no: Option<i64>, duration_ms: i64) -> DedupeFacts {
    DedupeFacts {
        audio_md5: md5.map(str::to_string),
        title_key: "yuusha".into(),
        primary_artist_key: "yoasobi".into(),
        album_key: "the book 3".into(),
        disc_no: Some(1),
        track_no,
        duration_ms,
        format: "FLAC".into(),
        sample_rate: 44_100,
        channels: 2,
        file_stem: "01 yuusha".into(),
    }
}

#[test]
fn test_equal_md5_is_identical_despite_track_number() {
    assert!(is_identical(
        &facts(Some("abc"), Some(1), 194_000),
        &facts(Some("ABC"), Some(7), 194_000)
    ));
}

#[test]
fn test_different_md5_is_never_identical() {
    assert!(!is_identical(
        &facts(Some("abc"), Some(1), 194_000),
        &facts(Some("def"), Some(1), 194_000)
    ));
}

#[test]
fn test_strict_metadata_match_without_md5() {
    assert!(is_identical(
        &facts(None, Some(1), 194_000),
        &facts(None, None, 194_900)
    ));
    assert!(!is_identical(
        &facts(None, Some(1), 194_000),
        &facts(None, Some(1), 195_300)
    ));
    assert!(!is_identical(
        &facts(None, Some(1), 194_000),
        &facts(None, Some(2), 194_000)
    ));
    let mut mp3 = facts(None, Some(1), 194_000);
    mp3.format = "MP3".into();
    assert!(!is_identical(&facts(None, Some(1), 194_000), &mp3));
    let mut other_album = facts(None, Some(1), 194_000);
    other_album.album_key = "single".into();
    assert!(!is_identical(&facts(None, Some(1), 194_000), &other_album));
}

#[test]
fn test_relink_match_rules() {
    let missing = facts(None, Some(1), 194_000);
    let mut moved = facts(None, Some(3), 195_500);
    moved.album_key = "best of".into();
    assert!(is_relink_match(&missing, &moved), "same stem, Δ 1.5 s");
    moved.file_stem = "03 yuusha".into();
    assert!(
        !is_relink_match(&missing, &moved),
        "different album and stem"
    );
    let mut far = facts(None, Some(1), 197_000);
    far.file_stem = "x".into();
    assert!(!is_relink_match(&missing, &far));
    assert!(is_relink_match(
        &facts(Some("m"), None, 0),
        &DedupeFacts {
            audio_md5: Some("m".into()),
            ..DedupeFacts::default()
        }
    ));
}

fn keeper(id: i64, exists: bool, bit_depth: Option<i64>, format: &str, size: i64) -> KeeperFacts {
    KeeperFacts {
        id,
        file_exists: exists,
        bit_depth,
        sample_rate: 44_100,
        format: format.into(),
        file_size: size,
    }
}

#[test]
fn test_pick_keeper_order() {
    assert_eq!(
        pick_keeper(&[
            keeper(1, false, Some(24), "FLAC", 9),
            keeper(2, true, Some(16), "MP3", 1)
        ]),
        1
    );
    assert_eq!(
        pick_keeper(&[
            keeper(1, true, Some(16), "FLAC", 9),
            keeper(2, true, Some(24), "FLAC", 1)
        ]),
        1
    );
    assert_eq!(
        pick_keeper(&[
            keeper(1, true, None, "MP3", 9),
            keeper(2, true, None, "FLAC", 1)
        ]),
        1
    );
    assert_eq!(
        pick_keeper(&[
            keeper(5, true, None, "FLAC", 1),
            keeper(3, true, None, "FLAC", 1)
        ]),
        1,
        "lower id wins a full tie"
    );
    assert_eq!(
        pick_keeper(&[
            KeeperFacts {
                sample_rate: 48_000,
                ..keeper(1, true, Some(16), "MP3", 9)
            },
            keeper(2, true, Some(16), "FLAC", 1)
        ]),
        1,
        "lossless before a higher sample rate"
    );
    assert_eq!(pick_keeper(&[]), 0);
}

fn on_album(facts: DedupeFacts, album: &str) -> DedupeFacts {
    DedupeFacts {
        album_key: album.into(),
        ..facts
    }
}

fn as_mp3(facts: DedupeFacts) -> DedupeFacts {
    DedupeFacts {
        format: "MP3".into(),
        ..facts
    }
}

/// The kinds and sorted members of the sets.
fn sorted(rows: &[DedupeFacts]) -> Vec<(DuplicateKind, Vec<usize>)> {
    sort_duplicates(rows)
        .into_iter()
        .map(|mut set| {
            set.members.sort_unstable();
            (set.kind, set.members)
        })
        .collect()
}

#[test]
fn copies_are_sorted_by_how_sure_they_are() {
    let song = || facts(None, Some(1), 194_000);
    use DuplicateKind::{Identical, Uncertain, Versions};
    assert_eq!(sorted(&[song(), song()]), [(Identical, vec![0, 1])]);
    assert_eq!(
        sorted(&[song(), as_mp3(song()), song()]),
        [(Versions, vec![0, 1, 2])],
        "one other format makes the whole set versions"
    );
    assert_eq!(
        sorted(&[song(), on_album(song(), "best of")]),
        [(Uncertain, vec![0, 1])]
    );
    assert_eq!(
        sorted(&[song(), as_mp3(facts(None, Some(9), 194_000))]),
        [(Uncertain, vec![0, 1])],
        "an intro that is on the album twice"
    );
    assert_eq!(
        sorted(&[
            facts(Some("a"), Some(1), 194_000),
            facts(Some("b"), Some(1), 194_000)
        ]),
        [(Versions, vec![0, 1])],
        "a remaster is not the same recording"
    );
    assert_eq!(
        sorted(&[
            facts(Some("a"), Some(1), 194_000),
            on_album(facts(Some("a"), Some(7), 194_000), "best of")
        ]),
        [(Identical, vec![0, 1])],
        "the same audio on two albums"
    );
}

#[test]
fn a_single_live_version_is_no_duplicate_but_two_leftovers_are_shown() {
    let song = || facts(None, Some(1), 194_000);
    let live = || on_album(facts(None, Some(4), 251_000), "live");
    use DuplicateKind::{Identical, Uncertain};
    assert_eq!(sorted(&[live(), song(), song()]), [(Identical, vec![1, 2])]);
    assert_eq!(
        sorted(&[live(), song(), song(), on_album(song(), "best of")]),
        [(Identical, vec![1, 2]), (Uncertain, vec![0, 3])]
    );
    assert!(sorted(&[song()]).is_empty());
    assert!(sorted(&[]).is_empty());
}

#[test]
fn a_root_in_another_case_is_the_same_folder_only_on_windows() {
    let (root, path) = if cfg!(windows) {
        (
            r"C:\Users\kamu\Music\Archive",
            r"C:\Users\kamu\Music\archive\b.flac",
        )
    } else {
        (
            "/home/kamu/Music/Archive",
            "/home/kamu/Music/archive/b.flac",
        )
    };
    let anchor = missing_anchor(Path::new(path), &[PathBuf::from(root)]);
    assert_eq!(anchor == Path::new(root), cfg!(windows));
}

#[test]
fn test_missing_anchor_prefers_longest_root() {
    let roots = vec![PathBuf::from("/data"), PathBuf::from("/data/music")];
    assert_eq!(
        missing_anchor(Path::new("/data/music/a/b.flac"), &roots),
        PathBuf::from("/data/music")
    );
    assert_eq!(
        missing_anchor(Path::new("/home/kamu/Music/a/b.flac"), &[]),
        PathBuf::from("/home/kamu/Music")
    );
    assert_eq!(
        missing_anchor(Path::new("/run/media/kamu/USB/a/b.flac"), &[]),
        PathBuf::from("/run/media/kamu/USB")
    );
    assert_eq!(
        missing_anchor(Path::new("/mnt/nas/a/b.flac"), &[]),
        PathBuf::from("/mnt/nas")
    );
    assert_eq!(
        missing_anchor(Path::new("/home/b.flac"), &[]),
        PathBuf::from("/home")
    );
}

#[test]
fn test_classify_missing_guards_unmounted_drives() {
    let present = ["/home/kamu/Music", "/home/kamu/Music/x.flac"];
    let exists = |p: &Path| present.iter().any(|e| Path::new(e) == p);
    assert_eq!(
        classify_missing(Path::new("/home/kamu/Music/x.flac"), &[], exists),
        MissingKind::Present
    );
    assert_eq!(
        classify_missing(Path::new("/home/kamu/Music/gone.flac"), &[], exists),
        MissingKind::Missing
    );
    assert_eq!(
        classify_missing(Path::new("/run/media/kamu/USB/a.flac"), &[], exists),
        MissingKind::Unavailable
    );
    assert_eq!(
        classify_missing(Path::new("https://radio/stream"), &[], exists),
        MissingKind::Present
    );
}

#[test]
fn only_the_unknown_album_is_a_placeholder() {
    for title in [UNKNOWN_ALBUM, "unknown album", "  Unknown Album "] {
        assert!(is_placeholder_album(title), "{title:?}");
    }
    for title in [
        "",
        "÷",
        "( )",
        "?",
        "Unknown",
        "Unknown Albums",
        "The Unknown Album",
    ] {
        assert!(!is_placeholder_album(title), "{title:?}");
    }
}
