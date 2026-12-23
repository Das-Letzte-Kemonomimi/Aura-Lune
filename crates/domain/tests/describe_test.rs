use domain::describe::{pick_tracks, read_description, SoundMatch, DEFAULT_SIZE};
use domain::smart_playlist::{DateTest, NumberTest, SmartRule, SmartTrack, TextTest};
use domain::sound_matrix::SoundMatrix;

const GENRES: [&str; 4] = ["Jazz; Soul", "Hip-Hop", "Drum and Bass", "Rock"];
const NOW: i64 = 1_000_000_000;

fn genre(name: &str) -> SmartRule {
    SmartRule::Genre(TextTest::Is(name.to_string()))
}

#[test]
fn a_mood_is_left_for_the_sound_model() {
    let request = read_description("rainy night, soft vocals", GENRES);
    assert!(!request.has_filters());
    assert_eq!(request.sound, "rainy night soft vocals");
    assert_eq!(request.size, DEFAULT_SIZE);
}

#[test]
fn facts_become_rules_and_leave_the_sound_words() {
    let request = read_description("40 songs: my favourites, never played, rainy night", GENRES);
    assert_eq!(request.size, 40);
    assert_eq!(
        request.rules,
        [
            SmartRule::Favorite { value: true },
            SmartRule::PlayCount(NumberTest::Is(0.0)),
        ]
    );
    assert_eq!(request.understood, ["favourites", "never played"]);
    assert_eq!(request.sound, "my rainy night");
}

#[test]
fn only_filters_need_no_sound_match() {
    let request = read_description("some recently added lossless songs", GENRES);
    assert_eq!(
        request.rules,
        [
            SmartRule::DateAdded(DateTest::WithinDays(30)),
            SmartRule::BitDepth(NumberTest::AtLeast(16.0)),
        ]
    );
    assert_eq!(request.sound, "");
}

#[test]
fn tempo_phrases_are_understood() {
    let tempo = |text: &str| read_description(text, GENRES).rules;
    let rule = |test| vec![SmartRule::Bpm(test)];
    assert_eq!(tempo("over 120 bpm"), rule(NumberTest::AtLeast(120.0)));
    assert_eq!(tempo("slower than 90 BPM"), rule(NumberTest::AtMost(90.0)));
    assert_eq!(
        tempo("120-130 bpm"),
        rule(NumberTest::Between(120.0, 130.0))
    );
    assert_eq!(tempo("80 to 90 bpm"), rule(NumberTest::Between(80.0, 90.0)));
    assert_eq!(tempo("100 bpm"), rule(NumberTest::Between(95.0, 105.0)));
    // Without "bpm" a number is just a word.
    assert_eq!(tempo("over 120"), []);
}

#[test]
fn only_genres_of_the_library_are_recognised_in_any_spelling() {
    let request = read_description("hip hop or drum and bass, no polka", GENRES);
    assert_eq!(request.genres, [genre("Hip-Hop"), genre("Drum and Bass")]);
    assert_eq!(request.sound, "hip hop or drum and bass no polka");

    let request = read_description("jazz", GENRES);
    assert_eq!(request.genres, [genre("Jazz")]);
    assert_eq!(request.sound, "");
}

fn track<'a>(id: i64, artist: &'a str, genre: &'a str, favorite: bool) -> SmartTrack<'a> {
    SmartTrack {
        id,
        artist,
        genre: Some(genre),
        favorite,
        ..SmartTrack::default()
    }
}

fn library() -> Vec<SmartTrack<'static>> {
    vec![
        track(1, "A", "Jazz", true),
        track(2, "B", "Soul", false),
        track(3, "C", "Rock", true),
        track(4, "D", "Jazz", false),
    ]
}

fn sounds(embeddings: &[(i64, [f32; 2])]) -> SoundMatrix {
    let mut matrix = SoundMatrix::default();
    for (id, embedding) in embeddings {
        matrix.set(*id, embedding);
    }
    matrix
}

fn library_sounds() -> SoundMatrix {
    sounds(&[
        (1, [0.2, 0.8]),
        (2, [0.9, 0.1]),
        (3, [1.0, 0.0]),
        (4, [0.5, 0.5]),
    ])
}

#[test]
fn sound_ranks_what_the_filters_let_through() {
    let request = read_description("jazz or soul, warm", GENRES);
    let found = pick_tracks(
        &request,
        &library(),
        Some(&[1.0, 0.0]),
        &library_sounds(),
        NOW,
    );
    assert_eq!(found.sound, SoundMatch::Used);
    // The rock song sounds closest but is not one of the genres.
    assert_eq!(found.track_ids, [2, 4, 1]);
}

#[test]
fn without_the_model_the_filters_decide_alone() {
    let request = read_description("warm favourites", GENRES);
    let found = pick_tracks(&request, &library(), None, &sounds(&[]), NOW);
    assert_eq!(found.sound, SoundMatch::NoModel);
    let mut ids = found.track_ids;
    ids.sort_unstable();
    assert_eq!(ids, [1, 3]);
}

#[test]
fn a_mood_alone_finds_nothing_without_analysed_songs() {
    let request = read_description("rainy night", GENRES);
    let no_model = pick_tracks(&request, &library(), None, &sounds(&[]), NOW);
    assert_eq!(no_model.sound, SoundMatch::NoModel);
    assert!(no_model.track_ids.is_empty());

    let not_analysed = pick_tracks(&request, &library(), Some(&[1.0, 0.0]), &sounds(&[]), NOW);
    assert_eq!(not_analysed.sound, SoundMatch::NoAnalysis);
    assert!(not_analysed.track_ids.is_empty());
}

#[test]
fn one_artist_does_not_fill_the_whole_playlist() {
    let tracks: Vec<SmartTrack<'_>> = (1..=6)
        .map(|id| track(id, "Prolific", "Rock", false))
        .chain([track(7, "Other", "Rock", false)])
        .collect();
    let embeddings: Vec<(i64, [f32; 2])> =
        (1..=7).map(|id| (id, [1.0, id as f32 / 10.0])).collect();
    let request = read_description("4 songs, loud", GENRES);

    let found = pick_tracks(
        &request,
        &tracks,
        Some(&[1.0, 0.0]),
        &sounds(&embeddings),
        NOW,
    );

    assert_eq!(found.track_ids, [1, 2, 3, 7]);
}

#[test]
fn the_number_of_songs_may_stand_apart_from_the_word() {
    let request = read_description("30 favourite jazz songs", GENRES);
    assert_eq!(request.size, 30);
    assert_eq!(request.rules, [SmartRule::Favorite { value: true }]);
    assert_eq!(request.genres, [genre("Jazz")]);

    // A tempo is not a number of songs.
    let request = read_description("over 120 bpm songs", GENRES);
    assert_eq!(request.size, DEFAULT_SIZE);
}

#[test]
fn what_is_ruled_out_is_left_out() {
    let request = read_description("no rock or soul, not favourites", GENRES);
    assert!(request.genres.is_empty());
    assert_eq!(
        request.rules,
        [
            SmartRule::Genre(TextTest::IsNot("Rock".to_string())),
            SmartRule::Genre(TextTest::IsNot("Soul".to_string())),
            SmartRule::Favorite { value: false },
        ]
    );
    assert_eq!(request.understood, ["no rock", "no soul", "not favourites"]);
    // The sound model must not be drawn towards what was ruled out.
    assert_eq!(request.sound, "");

    let request = read_description("without rock", GENRES);
    let found = pick_tracks(&request, &library(), None, &sounds(&[]), NOW);
    let mut ids = found.track_ids;
    ids.sort_unstable();
    assert_eq!(ids, [1, 2, 4]);
}

#[test]
fn filters_that_match_nothing_do_not_blame_the_analysis() {
    let request = read_description("lossless, warm", GENRES);
    let found = pick_tracks(
        &request,
        &library(),
        Some(&[1.0, 0.0]),
        &library_sounds(),
        NOW,
    );
    assert!(found.track_ids.is_empty());
    assert_eq!(found.sound, SoundMatch::NotNeeded);
}
