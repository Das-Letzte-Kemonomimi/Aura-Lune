use domain::window::{MIN_WINDOW_SIZE, MiniPlayerMemory, SavedWindow, WindowLayout, WindowTracker};

fn layout(width: u32, maximized: bool) -> WindowLayout {
    WindowLayout {
        width,
        height: 700,
        position: Some((40, 60)),
        maximized,
    }
}

#[test]
fn leaving_the_mini_player_gives_back_what_was_remembered_once() {
    let memory = MiniPlayerMemory::default();
    assert!(memory.remember(layout(1600, true)));

    assert_eq!(memory.take(), Some(layout(1600, true)));
    assert_eq!(
        memory.take(),
        None,
        "a second restore has nothing to give back"
    );
}

#[test]
fn entering_twice_keeps_the_full_size_window_not_the_mini_one() {
    let memory = MiniPlayerMemory::default();
    assert!(memory.remember(layout(1400, false)));
    // A repeated request while the mini player is open would capture the 360 px mini window.
    assert!(!memory.remember(layout(360, false)));

    assert_eq!(memory.take(), Some(layout(1400, false)));
}

#[test]
fn nothing_remembered_means_nothing_to_restore() {
    assert_eq!(MiniPlayerMemory::default().take(), None);
}

#[test]
fn a_remembered_layout_can_be_remembered_again_after_it_was_taken() {
    let memory = MiniPlayerMemory::default();
    memory.remember(layout(1200, false));
    memory.take();

    assert!(memory.remember(layout(1300, true)));
    assert_eq!(memory.take(), Some(layout(1300, true)));
}

fn saved(width: u32, height: u32, maximized: bool) -> SavedWindow {
    SavedWindow {
        width,
        height,
        maximized,
    }
}

#[test]
fn the_layout_stays_readable_while_the_mini_player_is_open() {
    let memory = MiniPlayerMemory::default();
    assert_eq!(memory.held(), None);
    memory.remember(layout(1400, true));

    assert_eq!(memory.held(), Some(layout(1400, true)));
    assert_eq!(memory.take(), Some(layout(1400, true)));
    assert_eq!(memory.held(), None);
}

#[test]
fn a_saved_window_reads_back_and_a_broken_one_counts_as_nothing_saved() {
    let window = saved(1500, 900, true);
    assert_eq!(SavedWindow::from_json(&window.to_json()), Some(window));
    for broken in [
        "",
        "null",
        "{}",
        r#"{"width":-5,"height":1,"maximized":false}"#,
    ] {
        assert_eq!(SavedWindow::from_json(broken), None, "{broken}");
    }
}

#[test]
fn a_saved_window_shrinks_to_a_smaller_screen_but_not_below_the_minimum() {
    let window = saved(2400, 1300, true);
    assert_eq!(window.fit_into((3000, 2000)), window);
    assert_eq!(window.fit_into((1900, 1000)), saved(1900, 1000, true));
    assert_eq!(
        window.fit_into((640, 480)),
        saved(MIN_WINDOW_SIZE.0, MIN_WINDOW_SIZE.1, true)
    );
}

#[test]
fn a_maximized_window_keeps_the_size_it_goes_back_to() {
    let tracker = WindowTracker::new(SavedWindow::default());
    tracker.resized((1300, 800), false);
    tracker.resized((2560, 1400), true);
    assert_eq!(tracker.current(), saved(1300, 800, true));

    tracker.resized((1300, 800), false);
    assert_eq!(tracker.current(), saved(1300, 800, false));
}

#[test]
fn minimizing_changes_nothing() {
    let tracker = WindowTracker::new(saved(1300, 800, true));
    tracker.resized((0, 0), false);
    assert_eq!(tracker.current(), saved(1300, 800, true));
}
