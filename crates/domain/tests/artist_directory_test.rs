use domain::artist_credit::CreditRole::{self, Featured, Primary, Voice};
use domain::artist_directory::{ArtistAlias, ArtistDirectory};

fn directory(tags: &[(&str, usize)]) -> ArtistDirectory {
    ArtistDirectory::build(tags.iter().copied(), [], &[])
}

/// Display names and roles credited for a raw tag.
fn names<'a>(dir: &'a ArtistDirectory, raw: &str) -> Vec<(&'a str, CreditRole)> {
    dir.credits(raw)
        .iter()
        .map(|c| (dir.display_name(&c.key).unwrap(), c.role))
        .collect()
}

fn alias(alias_name: &str, target_name: &str) -> ArtistAlias {
    ArtistAlias {
        alias_name: alias_name.into(),
        target_name: target_name.into(),
    }
}

#[test]
fn a_comma_or_dot_list_splits_when_one_name_is_known() {
    let dir = directory(&[
        ("Keiichi Okabe", 79),
        ("Keiichi Okabe, Takanori Goto", 6),
        ("岡部啓一", 54),
        ("帆足圭吾・岡部啓一", 5),
    ]);
    assert_eq!(
        names(&dir, "Keiichi Okabe, Takanori Goto"),
        [("Keiichi Okabe", Primary), ("Takanori Goto", Primary)]
    );
    assert_eq!(
        names(&dir, "帆足圭吾・岡部啓一"),
        [("帆足圭吾", Primary), ("岡部啓一", Primary)]
    );
}

#[test]
fn an_ampersand_splits_only_when_every_name_is_known() {
    let dir = directory(&[
        ("Keigo Hoashi", 43),
        ("Keiichi Okabe", 79),
        ("Keiichi Okabe & Keigo Hoashi", 1),
        ("Florence", 3),
        ("Florence & The Machine", 12),
    ]);
    assert_eq!(
        names(&dir, "Keiichi Okabe & Keigo Hoashi"),
        [("Keiichi Okabe", Primary), ("Keigo Hoashi", Primary)]
    );
    assert_eq!(
        names(&dir, "Florence & The Machine"),
        [("Florence & The Machine", Primary)]
    );
}

#[test]
fn acts_with_unknown_parts_stay_whole() {
    for act in [
        "TENMON & Eiichiro Yanagi",
        "Rozen, Reven",
        "Tyler, The Creator",
        "10,000 Maniacs",
        "AC/DC",
    ] {
        let dir = directory(&[(act, 3), ("10", 1), ("AC", 1)]);
        assert_eq!(names(&dir, act), [(act, Primary)]);
    }
}

#[test]
fn guests_and_voices_split_by_the_same_rule() {
    let dir = directory(&[("A feat. B & C", 1), ("B", 1), ("C", 1), ("X (cv: Y)", 1)]);
    assert_eq!(
        names(&dir, "A feat. B & C"),
        [("A", Primary), ("B", Featured), ("C", Featured)]
    );
    assert_eq!(names(&dir, "X (cv: Y)"), [("X", Primary), ("Y", Voice)]);
}

#[test]
fn a_person_named_twice_is_credited_once() {
    let dir = directory(&[("岡部啓一", 2), ("岡部 啓一, 岡部啓一", 1)]);
    assert_eq!(names(&dir, "岡部 啓一, 岡部啓一"), [("岡部啓一", Primary)]);
}

#[test]
fn the_most_frequent_spelling_names_the_artist_everywhere() {
    let dir = ArtistDirectory::build(
        [
            ("TENMON & Eiichiro Yanagi", 101),
            ("Tenmon & Eiichirou Yanagi", 72),
        ],
        [("Tenmon & Eiichirou Yanagi", 75), ("Nier", 2), ("NieR", 9)],
        &[],
    );
    assert_eq!(dir.merged_spellings(), 1);
    let album = dir.canonical("Tenmon & Eiichirou Yanagi");
    assert_eq!(album.name, "TENMON & Eiichiro Yanagi");
    // No track credits this one, so the album artist tags decide.
    assert_eq!(dir.canonical("Nier").name, "NieR");
    assert_eq!(dir.canonical("  Unseen  ").name, "Unseen");
}

#[test]
fn an_album_artist_alone_is_not_a_track_artist() {
    let dir = ArtistDirectory::build([("Aimer", 1)], [("NieR", 9)], &[]);
    let artists: Vec<_> = dir.artists().map(|(_, name)| name).collect();
    assert_eq!(artists, ["Aimer"]);
}

#[test]
fn various_artists_spellings_are_one_album_artist() {
    let dir = directory(&[]);
    for name in ["VA", "V.A.", "V/A", "Various", "various artists"] {
        assert_eq!(dir.canonical(name).name, "Various Artists", "{name}");
    }
    assert_eq!(dir.canonical("").name, "Unknown Artist");
}

#[test]
fn an_alias_merges_two_artists_under_the_target_name() {
    let tags = [
        ("岡部啓一", 78),
        ("Keiichi Okabe", 5),
        ("帆足圭吾・岡部 啓一", 1),
    ];
    let dir = ArtistDirectory::build(tags, [], &[alias("岡部啓一", "Keiichi Okabe")]);
    // The chosen name wins over the more frequent one, and other spellings of the alias follow.
    assert_eq!(names(&dir, "岡部 啓一"), [("Keiichi Okabe", Primary)]);
    assert_eq!(names(&dir, "岡部啓一"), [("Keiichi Okabe", Primary)]);
    assert_eq!(
        names(&dir, "帆足圭吾・岡部 啓一"),
        [("帆足圭吾", Primary), ("Keiichi Okabe", Primary)]
    );
    assert_eq!(dir.canonical("岡部啓一").name, "Keiichi Okabe");
}

#[test]
fn alias_chains_end_at_the_last_target_and_loops_are_harmless() {
    let chain = [alias("A", "B"), alias("B", "C")];
    let dir = ArtistDirectory::build([("A", 1), ("C", 1)], [], &chain);
    assert_eq!(names(&dir, "A"), [("C", Primary)]);

    let dir = ArtistDirectory::build([("A", 1)], [], &[alias("A", "B"), alias("B", "A")]);
    assert_eq!(dir.credits("A").len(), 1);
}
