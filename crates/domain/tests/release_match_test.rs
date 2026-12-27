use domain::release_match::{StoreRegion, StoreSong, WantedRelease};

fn song(title: &str, artist: &str, album: &str, duration_ms: u64) -> StoreSong {
    StoreSong {
        title: title.to_string(),
        artist: artist.to_string(),
        album: album.to_string(),
        duration_ms,
        ..StoreSong::default()
    }
}

fn is_match(wanted: (&str, &str, u64), store: (&str, &str, u64)) -> bool {
    WantedRelease::new(wanted.0, wanted.1, wanted.2)
        .is_some_and(|w| w.pick(&[song(store.0, store.1, "", store.2)]).is_some())
}

#[test]
fn upload_titles_match_their_releases() {
    let cases = [
        (
            "暴飲暴食P 「うそつきマカロン」feat. 重音テト",
            "暴飲暴食P",
            "うそつきマカロン (feat. 重音テト)",
            "暴飲暴食P",
        ),
        (
            "『アンコールダンス』/ feat. 重音テトSV",
            "MIMI / よるつむぎ",
            "アンコールダンス (feat. 重音テト)",
            "MIMI",
        ),
        (
            "退廃的人生讃歌 / 重音テト",
            "Ro2noki",
            "退廃的人生讃歌",
            "Ro2noki",
        ),
        (
            "ブレインロット feat. 重音テト",
            "東京真中",
            "ブレインロット",
            "東京真中",
        ),
        (
            "처형박수 (Execution Clap) / 카사네 테토",
            "TRAP CHICK 트랩칙",
            "Execution Clap",
            "TRAP CHICK",
        ),
        (
            "バゥムクゥヘン・エンドロゥル / 雨良 feat.初音ミクVS重音テトVS亞北ネル(Baumkuchen End Credits / Amala ft.Miku vs Teto vs Neru)",
            "雨良 Amala",
            "バゥムクゥヘン・エンドロゥル",
            "雨良",
        ),
        (
            "Spoken For ft. Kasane Teto",
            "FLAVOR FOLEY",
            "Spoken For",
            "FLAVOR FOLEY",
        ),
        (
            "ぴーなた-アンタに言ってんの！！！ feat.重音テト",
            "ぴーなた",
            "アンタに言ってんの! (feat. Kasane Teto)",
            "ぴーなた",
        ),
        (
            "Problems (Kasane Teto ver.)",
            "Alterclad",
            "Problems (Kasane Teto ver.)",
            "Alterclad",
        ),
        (
            "車窓 feat. 重音テトSV / Window View ft. Kasane Teto",
            "Farewell225",
            "Window View",
            "Farewell225",
        ),
        (
            "ぴーなた-求＆影(Q&A) 重音テト",
            "ぴーなた",
            "求&影",
            "ぴーなた",
        ),
        (
            "ライアーダンサー／重音テトSV",
            "マサラダ",
            "ライアーダンサー",
            "マサラダ",
        ),
        (
            "Chenomio -フィクションです。feat.重音テト",
            "Chenomio",
            "フィクションです。",
            "Chenomio",
        ),
        ("サイエンス (feat.重音テトSV)", "MIMI", "サイエンス", "MIMI"),
        // Titles of streams, which nothing has cleaned.
        (
            "東京真中 - ドゥーマー feat. 重音テト",
            "Tokyo Manaka",
            "ドゥーマー",
            "東京真中",
        ),
        (
            "マジック・メイド - magic maid",
            "MIMI",
            "マジック・メイド",
            "MIMI",
        ),
        (
            "a-ha - Take On Me (Official Video) [4K]",
            "a-ha",
            "Take On Me",
            "a-ha",
        ),
    ];
    for (title, artist, store_title, store_artist) in cases {
        assert!(
            is_match(
                (title, artist, 200_000),
                (store_title, store_artist, 202_000)
            ),
            "{title}"
        );
    }
}

#[test]
fn other_recordings_do_not_match() {
    let cases = [
        ("Take On Me (Live)", "a-ha", "Take On Me", "a-ha"),
        ("Take On Me", "a-ha", "Take On Me (Live)", "a-ha"),
        (
            "Blinding Lights (Chromatics Remix)",
            "The Weeknd",
            "Blinding Lights",
            "The Weeknd",
        ),
        (
            "Blinding Lights (Slowed + Reverb)",
            "The Weeknd",
            "Blinding Lights",
            "The Weeknd",
        ),
        ("Nightcore - Take On Me", "a-ha", "Take On Me", "a-ha"),
        (
            "うそつきマカロン カラオケ",
            "暴飲暴食P",
            "うそつきマカロン",
            "暴飲暴食P",
        ),
        (
            "ライアーダンサー 歌ってみた",
            "マサラダ",
            "ライアーダンサー",
            "マサラダ",
        ),
        (
            "ライアーダンサー",
            "Someone Else",
            "ライアーダンサー",
            "マサラダ",
        ),
        (
            "ブレインロット",
            "東京真中",
            "ブレインロット (Instrumental)",
            "東京真中",
        ),
        (
            "Problems (feat. Kasane Teto)",
            "Alterclad",
            "Problems (feat. Lili)",
            "Alterclad",
        ),
        (
            "Problems (Kasane Teto ver.)",
            "Alterclad",
            "Problems (feat. Lili)",
            "Alterclad",
        ),
        ("Song (Part 2)", "Auralune", "Song", "Auralune"),
    ];
    for (title, artist, store_title, store_artist) in cases {
        assert!(
            !is_match(
                (title, artist, 200_000),
                (store_title, store_artist, 200_000)
            ),
            "{title} / {store_title}"
        );
    }
}

#[test]
fn the_length_has_to_be_known_and_close() {
    let store = ("Song", "Auralune", 200_000);
    assert!(is_match(("Song", "Auralune", 210_000), store));
    assert!(!is_match(("Song", "Auralune", 216_000), store));
    assert!(!is_match(("Song", "Auralune", 0), store));
    assert!(!is_match(
        ("Song", "Auralune", 200_000),
        ("Song", "Auralune", 0)
    ));
}

#[test]
fn songs_without_a_name_or_an_artist_are_not_looked_up() {
    assert!(WantedRelease::new("\u{200d}", "sasaki", 68_734).is_none());
    assert!(WantedRelease::new("Song", "Unknown Artist", 200_000).is_none());
}

#[test]
fn the_same_length_wins_over_the_single_and_the_single_over_a_compilation() {
    let wanted = WantedRelease::new("Song", "Auralune", 200_000).unwrap();
    let far_single = song("Song", "Auralune", "Song - Single", 214_000);
    let hits = song("Song", "Auralune", "Greatest Hits", 200_000);
    let single = song("Song", "Auralune", "Song - Single", 201_000);
    let live = song("Song", "Auralune", "Live in Oslo", 200_000);

    let album_of = |songs: &[StoreSong]| wanted.pick(songs).map(|song| song.duration_ms);
    assert_eq!(album_of(&[far_single.clone(), hits.clone()]), Some(200_000));
    assert_eq!(album_of(&[hits, single]), Some(201_000));
    assert_eq!(album_of(&[live]), None);
}

#[test]
fn searches_are_few_and_go_to_the_store_of_the_language() {
    let japanese = WantedRelease::new("車窓 / Window View / Third", "Farewell225", 1).unwrap();
    let titles: Vec<&str> = japanese
        .queries()
        .iter()
        .map(|q| q.title.as_str())
        .collect();
    assert_eq!(titles, ["車窓", "Window View"]);
    assert_eq!(japanese.region(), StoreRegion::Japan);

    let korean = WantedRelease::new("처형박수", "TRAP CHICK", 1).unwrap();
    assert_eq!(korean.region(), StoreRegion::Korea);
    let other = WantedRelease::new("Take On Me", "a-ha", 1).unwrap();
    assert_eq!(other.region(), StoreRegion::Other);
}
