//! What a click on the tray icon does to the window.

use super::*;

#[test]
fn a_tray_click_hides_only_a_window_that_is_on_screen() {
    assert!(click_hides_window(true, false));
    assert!(!click_hides_window(true, true), "minimized: restore it");
    assert!(!click_hides_window(false, false), "in the tray: show it");
    assert!(!click_hides_window(false, true));
}
