use domain::online_match::{
    LibrarySong, ONLINE_MAX_DURATION_DELTA_MS, WantedAlbum, WantedSong, is_play_count,
    online_artists, pick_library_song, song_title_key, strip_noise, wanted_pairs,
};

/// A library song as the scanner leaves it, without sorted-out artists.
fn song(id: i64, title: &str, artist: &str, album: &str, duration_ms: i64) -> LibrarySong {
    LibrarySong::new(id, title, artist, None, Some(album), duration_ms)
}

/// Whether a library song of this title, by Queen and 5:55 long, is the online one.
fn matches(online_title: &str, library_title: &str) -> bool {
    let wanted = WantedSong::new(online_title, Some("Queen"), None, Some(355_000));
    let library = song(1, library_title, "Queen", "A Night at the Opera", 354_600);
    pick_library_song(&wanted, [&library]).is_some()
}

#[test]
fn words_that_only_describe_the_upload_are_ignored() {
    for noise in [
        "(Official Video)",
        "(Official Music Video)",
        "[Official Audio]",
        "(Official Video Remastered)",
        "(Official Lyric Video)",
        "(Lyrics)",
        "(Visualizer)",
        "(Audio)",
        "[MV]",
        "【Official M/V】",
        "（Official HD Video）",
        "[4K]",
        "(HQ)",
        "(Explicit)",
        "(Remastered 2011)",
        "(2011 Remaster)",
        "[Remastered]",
        "- Remastered 2011",
        "– Official Video",
        "- 2011 Remaster - Official Audio",
        "(feat. David Bowie)",
        "[ft. David Bowie]",
        "(featuring David Bowie)",
        "- feat. David Bowie",
    ] {
        let title = format!("Under Pressure {noise}");
        assert_eq!(song_title_key(&title), "under pressure", "{title}");
        assert!(matches(&title, "Under Pressure"), "online {title}");
        assert!(matches("Under Pressure", &title), "library {title}");
    }
}

#[test]
fn another_version_of_a_song_is_never_the_song() {
    for version in [
        "(Live)",
        "(Live at Wembley '86)",
        "- Live Aid 1985",
        "(Remix)",
        "(David Guetta Remix)",
        "(Sped Up)",
        "(Slowed + Reverb)",
        "(Instrumental)",
        "- Instrumental",
        "(Karaoke)",
        "[Karaoke Version]",
        "(Cover)",
        "(Radio Edit)",
        "(Acoustic)",
        "(Demo)",
        "(Remastered Live)",
        "(Official Live Video)",
        "(feat. Someone) [Remix]",
        "(feat. Someone Remix)",
        "(feat. Someone Pt. 2)",
        "(feat. Someone (Stripped))",
        "- feat. Someone (Ao Vivo)",
        "- feat. Someone [Nightcore]",
        "- feat. Someone (A Cappella)",
        "- feat. Someone Remixed",
        "- feat. Someone Unplugged",
        "- ft. Someone, Pt. 2",
        "- featuring Someone, Part 2",
        "(Video Version)",
        "(2011)",
        "(Official)",
    ] {
        let title = format!("Bohemian Rhapsody {version}");
        assert!(!matches(&title, "Bohemian Rhapsody"), "online {title}");
        assert!(!matches("Bohemian Rhapsody", &title), "library {title}");
        assert!(matches(&title, &title), "both {title}");
    }
}

#[test]
fn titles_are_compared_without_case_accents_and_punctuation_but_in_order() {
    assert!(matches("Don’t Stop Me Now", "don't stop me now"));
    assert!(matches("Déjà Vu!", "Deja Vu"));
    assert!(!matches("Me Stop Now Don't", "Don't Stop Me Now"));
    // Symbols only, and a bracket that never closes.
    assert!(matches("???", "???"));
    assert!(!matches("???", "!!!"));
    assert_eq!(strip_noise("Song (Official Video"), "Song (Official Video");
    assert_eq!(strip_noise("(Audio)"), "");
    assert_eq!(song_title_key("(Audio)"), "(audio)");
    assert_eq!(strip_noise("Video - Audio"), "Video");
    // Noise beside symbols goes too.
    assert!(matches("??? (feat. X)", "???"));
    assert!(matches("÷ (Official Video)", "÷"));
}

#[test]
fn vowel_and_tone_signs_make_another_title() {
    for (one, other) in [("काला", "कली"), ("दिल", "दल"), ("ไม่", "ไม"), ("ดี", "ดู")]
    {
        assert_ne!(song_title_key(one), song_title_key(other), "{one} {other}");
        assert!(!matches(one, other), "{one} {other}");
        assert!(matches(one, one), "{one}");
    }
    // Punctuation of those scripts is still punctuation.
    assert_eq!(song_title_key("दिल।"), song_title_key("दिल"));
}

#[test]
fn japanese_titles_keep_their_voicing_marks_and_ignore_spaces() {
    let wanted = WantedSong::new(
        "残酷な天使のテーゼ (Official Video)",
        Some("高橋洋子"),
        None,
        Some(246_000),
    );
    let library = song(1, "残酷な 天使の テーゼ", "高橋 洋子", "NEON", 245_700);
    assert_eq!(pick_library_song(&wanted, [&library]), Some(1));
    assert_ne!(song_title_key("ドア"), song_title_key("トア"));
}

#[test]
fn the_artist_line_is_taken_apart() {
    let names = online_artists("Video • Ed Sheeran • 4.2B views • 4:42");
    assert!(names.contains(&"Ed Sheeran".to_string()), "{names:?}");
    for dropped in ["Video", "4.2B views"] {
        assert!(!names.contains(&dropped.to_string()), "{names:?}");
    }
    let names = online_artists("Queen, David Bowie");
    for name in ["Queen, David Bowie", "Queen", "David Bowie"] {
        assert!(names.contains(&name.to_string()), "{names:?}");
    }
    // A name that holds a separator itself, with other things after it.
    for (line, name) in [
        ("Simon & Garfunkel, 1970", "Simon & Garfunkel"),
        ("Album • Simon & Garfunkel • 1970", "Simon & Garfunkel"),
        ("Mumford & Sons, 324M views", "Mumford & Sons"),
        ("Earth, Wind & Fire, 1975", "Earth, Wind & Fire"),
        ("Tyler, The Creator, Kali Uchis", "Tyler, The Creator"),
    ] {
        let names = online_artists(line);
        assert!(names.contains(&name.to_string()), "{line}: {names:?}");
    }
    assert_eq!(online_artists("Album • 2018"), ["Album • 2018"]);
    assert!(online_artists("  ").is_empty());
    assert!(is_play_count("713K plays"));
    assert!(!is_play_count("Views"));
    assert!(!is_play_count("21 Pilots"));
}

#[test]
fn one_of_the_artists_has_to_be_the_songs_first_artist() {
    let library = song(
        1,
        "Under Pressure",
        "Queen & David Bowie",
        "Hot Space",
        248_000,
    );
    let by = |artist: &str| {
        let wanted = WantedSong::new("Under Pressure", Some(artist), None, Some(248_000));
        pick_library_song(&wanted, [&library])
    };
    // YouTube and Jellyfin join the artists with commas.
    assert_eq!(by("Queen, David Bowie"), Some(1));
    assert_eq!(by("Queen & David Bowie"), Some(1));
    assert_eq!(by("Vanilla Ice"), None);

    // The primary artist of a tag with a guest, and the one the library sorted the song under.
    let tagged = song(2, "Perfect", "Ed Sheeran feat. Beyoncé", "Divide", 263_000);
    let credited = LibrarySong::new(3, "Perfect", "ES", Some("Ed Sheeran"), None, 263_000);
    let wanted = WantedSong::new("Perfect", Some("Ed Sheeran"), None, Some(263_000));
    assert_eq!(pick_library_song(&wanted, [&tagged]), Some(2));
    assert_eq!(pick_library_song(&wanted, [&credited]), Some(3));
}

#[test]
fn unknown_and_various_artists_match_nothing() {
    for artist in ["Unknown Artist", "Various Artists", "VA", "<unknown>"] {
        let wanted = WantedSong::new("Intro", Some(artist), None, Some(100_000));
        let library = song(1, "Intro", artist, "Mix", 100_000);
        assert!(!wanted.can_match(), "{artist}");
        assert_eq!(pick_library_song(&wanted, [&library]), None, "{artist}");
    }
}

#[test]
fn a_video_upload_names_its_artist_in_the_title() {
    let pairs = wanted_pairs(
        "Queen - Bohemian Rhapsody (Official Video Remastered)",
        Some("Queen Official"),
    );
    assert!(
        pairs.contains(&("queen".to_string(), "bohemian rhapsody".to_string())),
        "{pairs:?}"
    );
    let library = song(1, "Bohemian Rhapsody", "Queen", "Opera", 355_000);
    let wanted = WantedSong::new(
        "Queen – Bohemian Rhapsody",
        Some("Some Channel"),
        None,
        Some(356_000),
    );
    assert_eq!(pick_library_song(&wanted, [&library]), Some(1));
    // A download keeps the video's title, so its file matches the video again.
    let download = song(
        2,
        "Queen - Bohemian Rhapsody (Official Video Remastered)",
        "Queen Official",
        "",
        359_800,
    );
    let wanted = WantedSong::new(
        "Queen - Bohemian Rhapsody",
        Some("Queen Official"),
        None,
        Some(360_000),
    );
    assert_eq!(pick_library_song(&wanted, [&download]), Some(2));
}

#[test]
fn both_lengths_are_needed_and_have_to_be_close() {
    let at = |online: Option<u64>, library: i64| {
        let wanted = WantedSong::new("Perfect", Some("Ed Sheeran"), None, online);
        let library = song(1, "Perfect", "Ed Sheeran", "Divide", library);
        pick_library_song(&wanted, [&library])
    };
    let delta = ONLINE_MAX_DURATION_DELTA_MS as i64;
    assert_eq!(at(Some(263_000), 263_000 + delta), Some(1));
    assert_eq!(at(Some(263_000), 263_000 - delta), Some(1));
    assert_eq!(at(Some(263_000), 263_001 + delta), None);
    assert_eq!(at(None, 263_000), None);
    assert_eq!(at(Some(0), 0), None);
    assert_eq!(at(Some(2_000), 0), None);
}

#[test]
fn a_song_of_a_live_or_similar_album_is_not_the_studio_one() {
    let pick = |online: Option<&str>, library: &str| {
        let wanted = WantedSong::new("Creep", Some("Radiohead"), online, Some(238_000));
        let library = song(1, "Creep", "Radiohead", library, 238_000);
        pick_library_song(&wanted, [&library])
    };
    for album in [
        "Live in Berlin",
        "MTV Unplugged",
        "Karaoke Hits",
        "Pablo Honey (Instrumental)",
        "Pablo Honey Instrumentals",
        "Pablo Honey (Acappella)",
        "Pablo Honey (Acapella)",
        "Pablo Honey (A Cappella)",
        "Pablo Honey (Ao Vivo)",
        "A Tribute to Radiohead",
    ] {
        assert_eq!(pick(Some("Pablo Honey"), album), None, "library {album}");
        assert_eq!(pick(None, album), None, "no online album, library {album}");
        assert_eq!(pick(Some(album), "Pablo Honey"), None, "online {album}");
        assert_eq!(pick(Some(album), album), Some(1), "both {album}");
    }
    // Only the whole word counts.
    assert_eq!(pick(Some("Pablo Honey"), "Alive"), Some(1));
}

#[test]
fn of_several_copies_the_same_album_wins_then_the_closest_length() {
    let copies = [
        song(5, "Creep", "Radiohead", "The Best Of", 238_100),
        song(9, "Creep", "Radiohead", "Pablo Honey", 236_000),
        song(2, "Creep", "Radiohead", "Another", 239_000),
        song(3, "Creep", "Radiohead", "Another", 239_000),
    ];
    let pick = |album: Option<&str>| {
        let wanted = WantedSong::new("Creep", Some("Radiohead"), album, Some(238_000));
        pick_library_song(&wanted, &copies)
    };
    assert_eq!(pick(Some("Pablo Honey")), Some(9));
    assert_eq!(pick(Some("Not There")), Some(5));
    assert_eq!(pick(None), Some(5));
    assert_eq!(
        pick_library_song(
            &WantedSong::new("Creep", Some("Radiohead"), None, Some(241_000)),
            &copies
        ),
        Some(2)
    );
}

#[test]
fn an_album_is_looked_up_by_title_and_artist() {
    let wanted = WantedAlbum::new(
        " A Night at the Opera (2011 Remaster) ",
        Some("Album • Queen • 1975"),
    );
    assert_eq!(
        wanted.titles(),
        [
            "a night at the opera (2011 remaster)",
            "a night at the opera"
        ]
    );
    assert!(wanted.is_by("Queen"));
    assert!(wanted.is_by("Queen feat. David Bowie"));
    assert!(!wanted.is_by("Various Artists"));
    assert!(!wanted.is_by("Muse"));
    assert!(!WantedAlbum::new("Now 50", Some("Various Artists")).is_by("Various Artists"));
    assert!(!WantedAlbum::new("Opera", None).is_by("Queen"));
    for library in [
        "A Night at the Opera",
        "a night at the opera [2011 Remaster]",
    ] {
        assert!(wanted.is_titled(&song_title_key(library)), "{library}");
    }
    assert!(!wanted.is_titled(&song_title_key("A Night at the Opera (Live)")));
    // As SQLite lowers it.
    assert_eq!(WantedAlbum::new("ÉTÉ", None).titles()[0], "ÉtÉ");
}

#[test]
fn a_video_title_gives_the_artist_and_the_song() {
    use domain::online_match::{channel_artist, video_song};
    let cases = [
        (
            "a-ha - Take On Me (Official Video) [4K]",
            "a-ha",
            Some("a-ha"),
            "Take On Me",
        ),
        (
            "Starship - Nothing's Gonna Stop Us Now (Official Music Video) [HD]",
            "RHINO",
            Some("Starship"),
            "Nothing's Gonna Stop Us Now",
        ),
        (
            "Whitney Houston - I Wanna Dance With Somebody (Who Loves Me) (Official 4K Video)",
            "Whitney Houston",
            Some("Whitney Houston"),
            "I Wanna Dance With Somebody (Who Loves Me)",
        ),
        // What says which recording it is, or who else sings, stays.
        (
            "Queen – Bohemian Rhapsody (2011 Remaster)",
            "Queen",
            Some("Queen"),
            "Bohemian Rhapsody (2011 Remaster)",
        ),
        (
            "Toto - Africa [4K Remaster] (Live)",
            "Toto",
            Some("Toto"),
            "Africa (Live)",
        ),
        (
            "Eminem - Stan (feat. Dido) (Official Video)",
            "Eminem",
            Some("Eminem"),
            "Stan (feat. Dido)",
        ),
        // The channel tells which side is the artist.
        ("Take On Me - a-ha", "a-ha", Some("a-ha"), "Take On Me"),
        // What follows the dash is no song.
        (
            "Blinding Lights - Official Video",
            "The Weeknd",
            None,
            "Blinding Lights",
        ),
        (
            "Toto - Africa - Official HD Video",
            "Toto",
            Some("Toto"),
            "Africa",
        ),
        (
            "Song - Live at Wembley",
            "Band",
            None,
            "Song - Live at Wembley",
        ),
        (
            "Song - Remastered 2011",
            "Band",
            None,
            "Song - Remastered 2011",
        ),
        ("Song - Radio Edit", "Band", None, "Song - Radio Edit"),
        ("Pearl Jam - Alive", "Label", Some("Pearl Jam"), "Alive"),
        // No artist in the title.
        (
            "One More Time (Official Audio)",
            "Daft Punk",
            None,
            "One More Time",
        ),
        ("03 - Aerodynamic", "Daft Punk", None, "03 - Aerodynamic"),
        ("(Official Video)", "X", None, "(Official Video)"),
        ("Jay-Z interview", "X", None, "Jay-Z interview"),
    ];
    for (title, uploader, artist, song) in cases {
        let got = video_song(title, Some(uploader));
        assert_eq!(
            (got.0.as_deref(), got.1.as_str()),
            (artist, song),
            "{title}"
        );
    }
    assert_eq!(channel_artist("Daft Punk - Topic"), "Daft Punk");
    assert_eq!(channel_artist("Topic"), "Topic");
}
