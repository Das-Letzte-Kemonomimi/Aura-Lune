//! Main window settings in `tauri.conf.json` and its Windows override.
//!
//! Tauri replaces the whole `app.windows` list with the platform file's list instead of merging
//! the entries, so the Windows entry has to repeat every setting it wants to keep.

use domain::window::{DEFAULT_WINDOW_SIZE, MIN_WINDOW_SIZE};
use serde_json::{Map, Value};

const BASE: &str = include_str!("../../tauri.conf.json");
const WINDOWS: &str = include_str!("../../tauri.windows.conf.json");

/// Settings the Windows entry sets for itself.
const WINDOWS_ONLY: [&str; 4] = ["width", "height", "center", "preventOverflow"];

fn main_window(config: &str) -> Map<String, Value> {
    let config: Value = serde_json::from_str(config).unwrap();
    let windows = config["app"]["windows"]
        .as_array()
        .expect("the config must list its windows");
    assert_eq!(windows.len(), 1, "only the main window is declared");
    windows[0].as_object().unwrap().clone()
}

fn size(window: &Map<String, Value>) -> (u64, u64) {
    (
        window["width"].as_u64().unwrap(),
        window["height"].as_u64().unwrap(),
    )
}

#[test]
fn windows_entry_keeps_every_shared_setting() {
    let shared = |config| {
        let mut window = main_window(config);
        window.retain(|key, _| !WINDOWS_ONLY.contains(&key.as_str()));
        window
    };
    assert_eq!(shared(WINDOWS), shared(BASE));
}

#[test]
fn windows_opens_a_larger_window_that_still_fits_small_screens() {
    let window = main_window(WINDOWS);
    let (width, height) = size(&window);
    let (base_width, base_height) = size(&main_window(BASE));

    assert!(width > base_width && height > base_height);
    assert_eq!(window["preventOverflow"], true);
}

#[test]
fn leaving_the_mini_player_falls_back_to_the_opening_size() {
    let config = if cfg!(windows) { WINDOWS } else { BASE };
    let (width, height) = DEFAULT_WINDOW_SIZE;
    assert_eq!(
        size(&main_window(config)),
        (u64::from(width), u64::from(height))
    );
}

#[test]
fn the_smallest_size_matches_the_config() {
    let window = main_window(BASE);
    let (width, height) = MIN_WINDOW_SIZE;
    assert_eq!(window["minWidth"], width);
    assert_eq!(window["minHeight"], height);
}
