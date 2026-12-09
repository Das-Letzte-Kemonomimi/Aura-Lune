use domain::window::{MiniPlayerMemory, WindowLayout, DEFAULT_WINDOW_SIZE};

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
fn nothing_remembered_means_the_default_size() {
    assert_eq!(DEFAULT_WINDOW_SIZE, (1080, 760));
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
