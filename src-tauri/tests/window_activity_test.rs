use auralune_desktop::setup::window_activity::{
    Transition, WindowActivity, WindowActivityState, WindowSignals,
};

#[test]
fn test_activity_for_every_combination_of_signals() {
    for bits in 0..32_u8 {
        let on = |bit: u8| bits & (1 << bit) != 0;
        let signals = WindowSignals {
            in_tray: on(0),
            minimized: on(1),
            obscured: on(2),
            focused: on(3),
            full_speed: on(4),
        };
        let expected = match (on(0) || on(1) || on(2), on(3) || on(4)) {
            (true, _) => WindowActivity::Hidden,
            (false, true) => WindowActivity::Active,
            (false, false) => WindowActivity::Background,
        };
        assert_eq!(signals.activity(), expected, "{signals:?}");
    }
}

#[test]
fn test_losing_the_focus_counts_only_after_the_delay() {
    let state = WindowActivityState::default();
    let Transition::Later(ticket) = state.change(|s| s.focused = false) else {
        panic!("losing the focus must wait");
    };
    assert_eq!(state.current(), WindowActivity::Active);
    assert_eq!(state.settle(ticket), Some(WindowActivity::Background));
    assert_eq!(state.current(), WindowActivity::Background);

    assert_eq!(
        state.change(|s| s.focused = true),
        Transition::Now(WindowActivity::Active)
    );
}

#[test]
fn test_a_focus_that_comes_back_cancels_the_wait() {
    let state = WindowActivityState::default();
    let Transition::Later(ticket) = state.change(|s| s.focused = false) else {
        panic!("losing the focus must wait");
    };
    assert_eq!(state.change(|s| s.focused = true), Transition::None);
    assert_eq!(state.settle(ticket), None);
    assert_eq!(state.current(), WindowActivity::Active);
}

#[test]
fn test_hiding_and_showing_take_effect_at_once() {
    let state = WindowActivityState::default();
    // Switching the workspace takes the focus and the picture away together.
    let Transition::Later(ticket) = state.change(|s| s.focused = false) else {
        panic!("losing the focus must wait");
    };
    assert_eq!(
        state.change(|s| s.obscured = true),
        Transition::Now(WindowActivity::Hidden)
    );
    assert_eq!(state.settle(ticket), None);
    assert_eq!(
        state.change(|s| s.obscured = false),
        Transition::Now(WindowActivity::Background)
    );
}

#[test]
fn test_a_repeated_signal_does_not_restart_the_wait() {
    let state = WindowActivityState::default();
    let Transition::Later(ticket) = state.change(|s| s.focused = false) else {
        panic!("losing the focus must wait");
    };
    assert_eq!(state.change(|s| s.focused = false), Transition::None);
    assert_eq!(state.settle(ticket), Some(WindowActivity::Background));
}

#[test]
fn test_activity_is_sent_as_a_plain_word() {
    let json = |activity: WindowActivity| serde_json::to_string(&activity).unwrap();
    assert_eq!(json(WindowActivity::Active), r#""active""#);
    assert_eq!(json(WindowActivity::Background), r#""background""#);
    assert_eq!(json(WindowActivity::Hidden), r#""hidden""#);
}

#[test]
fn test_a_reopened_window_is_not_stuck_as_hidden() {
    let state = WindowActivityState::default();
    // Sent to the tray while on another workspace; the compositor says nothing on reopening.
    state.change(|s| s.obscured = true);
    state.change(|s| s.in_tray = true);
    assert_eq!(
        state.change(WindowSignals::mark_shown),
        Transition::Now(WindowActivity::Active)
    );
}
