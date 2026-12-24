use domain::autoplay::{AutoplayCandidate, AutoplaySeed, rank_candidates};
use domain::similarity::{average, sound_clip_starts_ms};
use domain::sound_matrix::{SoundMatrix, most_similar};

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

fn similarities(matrix: &SoundMatrix, target: &[f32]) -> Vec<(i64, f32)> {
    let mut found: Vec<(i64, f32)> = matrix.similarities(target, |_| true).collect();
    found.sort_by_key(|(id, _)| *id);
    found
}

#[test]
fn similarity_compares_direction_not_length() {
    let mut matrix = SoundMatrix::default();
    matrix.set(1, &[5.0, 0.0]);
    matrix.set(2, &[0.0, 0.1]);
    matrix.set(3, &[0.0, 0.0]); // no direction
    matrix.set(4, &[1.0]); // another size
    assert_eq!(similarities(&matrix, &[3.0, 0.0]), [(1, 1.0), (2, 0.0)]);
    assert!(similarities(&matrix, &[1.0]).is_empty());
    assert!(similarities(&matrix, &[0.0, 0.0]).is_empty());
}

#[test]
fn long_embeddings_match_a_plain_cosine() {
    // 512 numbers like the real model, and an odd size that leaves a rest.
    for size in [512, 13] {
        let vector = |seed: usize| -> Vec<f32> {
            (0..size)
                .map(|i| ((i * 7 + seed * 31) as f32).sin())
                .collect()
        };
        let plain = |a: &[f32], b: &[f32]| -> f64 {
            let dot = |a: &[f32], b: &[f32]| -> f64 {
                a.iter()
                    .zip(b)
                    .map(|(a, b)| f64::from(*a) * f64::from(*b))
                    .sum()
            };
            dot(a, b) / (dot(a, a) * dot(b, b)).sqrt()
        };
        let mut matrix = SoundMatrix::default();
        for id in 1..=20 {
            matrix.set(id, &vector(id as usize));
        }
        let target = vector(99);
        for (id, similarity) in similarities(&matrix, &target) {
            let expected = plain(&target, &vector(id as usize));
            assert!(
                (f64::from(similarity) - expected).abs() < 1e-5,
                "{id} of {size}"
            );
        }
    }
}

#[test]
fn embeddings_can_be_replaced_and_removed() {
    let mut matrix = SoundMatrix::default();
    for id in 1..=3 {
        matrix.set(id, &[1.0, 0.0]);
    }
    matrix.set(2, &[0.0, 1.0]);
    matrix.remove(1);
    matrix.remove(1);
    assert_eq!(matrix.len(), 2);
    assert_eq!(similarities(&matrix, &[1.0, 0.0]), [(2, 0.0), (3, 1.0)]);
    matrix.remove(3);
    matrix.remove(2);
    assert!(matrix.is_empty());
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
    let mut matrix = SoundMatrix::default();
    for (id, embedding) in [
        (1, [0.0, 1.0]),
        (2, [1.0, 0.1]),
        (3, [0.5, 0.5]),
        (4, [1.0, 0.1]),
    ] {
        matrix.set(id, &embedding);
    }
    let closest = |count| -> Vec<i64> {
        most_similar(matrix.similarities(&[1.0, 0.0], |_| true), count)
            .into_iter()
            .map(|(id, _)| id)
            .collect()
    };
    assert_eq!(closest(10), [2, 4, 3, 1]);
    assert_eq!(closest(2), [2, 4]);
    assert_eq!(closest(0), [0i64; 0]);
}

fn candidate(id: i64, artist: &str, similarity: Option<f32>) -> AutoplayCandidate {
    AutoplayCandidate {
        id,
        artists: vec![artist.to_string()],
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
