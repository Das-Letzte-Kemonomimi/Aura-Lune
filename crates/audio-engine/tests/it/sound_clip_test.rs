use audio_engine::{decode_sound_clip, write_wav_file, SOUND_CLIP_SAMPLE_RATE};

/// Times the signal crosses zero upwards, so the frequency of a tone.
fn cycles(samples: &[f32]) -> usize {
    samples
        .windows(2)
        .filter(|pair| pair[0] < 0.0 && pair[1] >= 0.0)
        .count()
}

fn tone(hz: f32, seconds: u32) -> impl Iterator<Item = f32> {
    (0..SOUND_CLIP_SAMPLE_RATE * seconds).map(move |i| {
        (std::f32::consts::TAU * hz * i as f32 / SOUND_CLIP_SAMPLE_RATE as f32).sin() * 0.5
    })
}

#[test]
fn a_clip_comes_from_the_asked_position() {
    let path = std::env::temp_dir().join(format!("auralune-clip-{}.wav", std::process::id()));
    // Four seconds of 200 Hz, then four seconds of 2 kHz.
    let samples: Vec<f32> = tone(200.0, 4).chain(tone(2_000.0, 4)).collect();
    write_wav_file(&path, &samples, SOUND_CLIP_SAMPLE_RATE, 1).expect("write fixture");
    let file = path.to_string_lossy();

    let start = decode_sound_clip(&file, 0, 1_000).expect("clip from the start");
    let later = decode_sound_clip(&file, 6_000, 1_000).expect("clip from 6 s");
    let past_the_end = decode_sound_clip(&file, 7_500, 2_000).expect("clip at the end");
    let _ = std::fs::remove_file(&path);

    assert_eq!(start.len(), SOUND_CLIP_SAMPLE_RATE as usize);
    assert!((190..=210).contains(&cycles(&start)), "{}", cycles(&start));
    assert!(
        (1_980..=2_020).contains(&cycles(&later)),
        "{}",
        cycles(&later)
    );
    assert!(past_the_end.len() < SOUND_CLIP_SAMPLE_RATE as usize);
}

#[test]
fn a_missing_file_is_an_error() {
    assert!(decode_sound_clip("/nonexistent/song.flac", 0, 1_000).is_err());
}
