use super::*;

#[test]
fn a_cover_found_after_the_song_has_ended_is_not_kept_for_the_next_one() {
    let mut radio = RadioRuntimeState {
        active: Some(ActiveRadioContext::default()),
        ..RadioRuntimeState::default()
    };
    let first = radio.next_song().unwrap();
    let second = radio.next_song().unwrap();

    assert!(!radio.set_cover(&first, "https://covers.example/first.jpg"));
    assert_eq!(radio.latest_cover, None);
    assert!(radio.set_cover(&second, "https://covers.example/second.jpg"));
    assert!(radio.next_song().is_some());
    assert_eq!(radio.latest_cover, None);
}
