//! Matching song credits to the user's library (`domain::credits`).

use domain::credits::{
    ConnectionKind, LibrarySong, SongConnection, SongCredits, SongPerson, SongRole,
    link_to_library, title_key,
};

fn song(id: i64, title: &str, artist: &str) -> LibrarySong {
    LibrarySong {
        id,
        title: title.to_string(),
        artist: artist.to_string(),
        ..Default::default()
    }
}

fn connection(kind: ConnectionKind, title: &str, artist: &str) -> SongConnection {
    SongConnection {
        kind,
        title: title.to_string(),
        artist: artist.to_string(),
    }
}

fn person(name: &str, role: SongRole) -> SongPerson {
    SongPerson {
        name: name.to_string(),
        role,
        details: Vec::new(),
    }
}

#[test]
fn title_key_ignores_pressing_notes_but_keeps_different_recordings_apart() {
    let plain = title_key("Harder, Better, Faster, Stronger");
    assert_eq!(
        title_key("Harder Better Faster Stronger (Remastered 2011)"),
        plain
    );
    assert_eq!(
        title_key("Harder, Better, Faster, Stronger - 2009 Remaster"),
        plain
    );
    assert_eq!(title_key("Don’t Stop (feat. X)"), title_key("Dont Stop"));
    assert_ne!(title_key("Stronger (Remix)"), title_key("Stronger"));
    assert_ne!(title_key("Stronger [Live]"), title_key("Stronger"));
}

#[test]
fn title_key_survives_unbalanced_brackets_and_japanese() {
    assert_eq!(title_key("Open (ended"), "open ended");
    assert_eq!(
        title_key("残酷な天使のテーゼ"),
        title_key("残酷な天使のテーゼ ")
    );
}

#[test]
fn title_key_keeps_the_marks_that_make_another_word() {
    // "bird" and "heart", which differ only in the voicing marks of the first letter.
    assert_ne!(title_key("バード"), title_key("ハート"));
    assert_eq!(title_key("Café"), title_key("Cafe"));
}

#[test]
fn a_connection_links_only_to_the_same_title_by_the_same_artist() {
    let credits = SongCredits {
        recording_id: Some("r".into()),
        connections: vec![connection(
            ConnectionKind::Samples,
            "Harder, Better, Faster, Stronger",
            "Daft Punk",
        )],
        ..Default::default()
    };
    let library = [
        song(1, "Stronger", "Kanye West"),
        song(2, "Harder, Better, Faster, Stronger", "Daft Punk"),
        song(3, "Harder, Better, Faster, Stronger", "A Tribute Band"),
        song(4, "One More Time", "Daft Punk"),
    ];
    let linked = link_to_library(&credits, &library, 1);
    assert!(linked.found);
    assert_eq!(linked.connections[0].track_ids, vec![2]);
}

#[test]
fn a_connection_matches_one_artist_of_a_joined_credit() {
    let credits = SongCredits {
        recording_id: Some("r".into()),
        connections: vec![connection(
            ConnectionKind::RemixedBy,
            "Midnight",
            "Nova feat. Lumen",
        )],
        ..Default::default()
    };
    let linked = link_to_library(&credits, &[song(7, "Midnight", "Lumen")], 1);
    assert_eq!(linked.connections[0].track_ids, vec![7]);
}

#[test]
fn people_link_to_tracks_they_performed_or_composed() {
    let credits = SongCredits {
        recording_id: Some("r".into()),
        people: vec![
            person("Trent Reznor", SongRole::Writer),
            person("Nobody Here", SongRole::Producer),
        ],
        ..Default::default()
    };
    let library = [
        song(1, "Hurt", "Johnny Cash"),
        // Swapped name order still matches.
        song(2, "A Warm Place", "Reznor Trent"),
        LibrarySong {
            composer: Some("Atticus Ross; Trent Reznor".into()),
            ..song(3, "Hand Covers Bruise", "Soundtrack Ensemble")
        },
    ];
    let linked = link_to_library(&credits, &library, 1);
    assert_eq!(linked.people[0].track_ids, vec![2, 3]);
    assert!(linked.people[1].track_ids.is_empty());
}

#[test]
fn the_current_track_is_never_linked_to_itself() {
    let credits = SongCredits {
        recording_id: Some("r".into()),
        people: vec![person("Nova", SongRole::Composer)],
        connections: vec![connection(ConnectionKind::OtherVersion, "Tide", "Nova")],
        ..Default::default()
    };
    let linked = link_to_library(&credits, &[song(5, "Tide", "Nova")], 5);
    assert!(linked.people[0].track_ids.is_empty());
    assert!(linked.connections[0].track_ids.is_empty());
}

#[test]
fn songs_in_the_library_are_listed_first_within_a_kind() {
    let credits = SongCredits {
        recording_id: Some("r".into()),
        connections: vec![
            connection(ConnectionKind::OtherVersion, "Tide", "Missing"),
            connection(ConnectionKind::OtherVersion, "Tide", "Owned"),
            connection(ConnectionKind::Samples, "Wave", "Missing"),
        ],
        ..Default::default()
    };
    let linked = link_to_library(&credits, &[song(2, "Tide", "Owned")], 1);
    let order: Vec<&str> = linked
        .connections
        .iter()
        .map(|c| c.artist.as_str())
        .collect();
    assert_eq!(order, vec!["Missing", "Owned", "Missing"]);
    assert_eq!(linked.connections[0].kind, ConnectionKind::Samples);
    assert_eq!(linked.connections[1].track_ids, vec![2]);
}

#[test]
fn an_unknown_song_is_reported_as_not_found() {
    assert!(!link_to_library(&SongCredits::default(), &[], 1).found);
}
