use domain::autoplay::{rank_candidates, AutoplayCandidate, AutoplaySeed};
use domain::similarity::{average, cosine, rank_by_similarity, sound_clip_starts_ms};

#[test]
fn a_long_song_is_heard_in_two_places() {
    assert_eq!(sound_clip_starts_ms(240_000), [75_000, 155_000]);
    assert_eq!(sound_clip_starts_ms(30_000), [5_000, 15_000]);
}

#[test]
fn a_short_song_is_heard_in_the_middle() {
    assert_eq!(sound_clip_starts_ms(20_000), [5_000]);
    assert_eq!(sound_clip_starts_ms(4_000), [0]);
    assert_eq!(sound_clip_starts_ms(0), [0]);
}

#[test]
fn cosine_compares_direction_not_length() {
    assert!((cosine(&[1.0, 0.0], &[5.0, 0.0]) - 1.0).abs() < 1e-6);
    assert!(cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
    assert_eq!(cosine(&[1.0, 0.0], &[1.0]), 0.0);
    assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), 0.0);
}

#[test]
fn the_average_of_embeddings_has_unit_length() {
    let mean = average([&[1.0f32, 0.0][..], &[0.0, 1.0][..]]).expect("mean");
    assert!((mean[0] - mean[1]).abs() < 1e-6);
    assert!((mean[0] * mean[0] + mean[1] * mean[1] - 1.0).abs() < 1e-6);
    assert_eq!(average(std::iter::empty()), None);
    assert_eq!(average([&[1.0f32][..], &[-1.0][..]]), None);
}

#[test]
fn the_closest_sound_comes_first() {
    let items: [(i64, &[f32]); 3] = [(1, &[0.0, 1.0]), (2, &[1.0, 0.1]), (3, &[0.5, 0.5])];
    let ids: Vec<i64> = rank_by_similarity(&[1.0, 0.0], items)
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert_eq!(ids, [2, 3, 1]);
}

fn candidate(id: i64, artist: &str, similarity: Option<f32>) -> AutoplayCandidate {
    AutoplayCandidate {
        id,
        artist: artist.to_string(),
        similarity,
        ..AutoplayCandidate::default()
    }
}

#[test]
fn sound_outranks_a_shared_artist() {
    let seed = AutoplaySeed::from_tracks(&[candidate(100, "Seed Artist", None)]);
    let candidates = [
        candidate(1, "Seed Artist", Some(0.20)),
        candidate(2, "Someone Else", Some(0.90)),
    ];
    for rng_seed in 0..20 {
        assert_eq!(rank_candidates(&seed, &candidates, 2, rng_seed), [2, 1]);
    }
}

#[test]
fn without_analysed_songs_the_tags_still_decide() {
    let seed = AutoplaySeed::from_tracks(&[candidate(100, "Seed Artist", None)]);
    let candidates = [
        candidate(1, "Someone Else", None),
        candidate(2, "Seed Artist", None),
    ];
    for rng_seed in 0..20 {
        assert_eq!(rank_candidates(&seed, &candidates, 1, rng_seed), [2]);
    }
}
