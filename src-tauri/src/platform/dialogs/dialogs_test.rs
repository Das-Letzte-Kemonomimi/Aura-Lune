//! The arguments and names handed to the system's dialogs and file manager.

use super::*;

#[test]
fn suggested_names_are_valid_file_names() {
    for (name, extension, expected) in [
        ("AC/DC.m3u8", "m3u8", "AC_DC.m3u8"),
        ("a\\b:c*?\"<>|\n.zip", "zip", "a_b_c_______.zip"),
        ("ヨルシカ – Złość.m3u8", "m3u8", "ヨルシカ – Złość.m3u8"),
        ("Vol. 1....m3u8", "m3u8", "Vol. 1.m3u8"),
        ("...m3u8", "m3u8", "__.m3u8"),
        (".m3u8", "m3u8", "Unknown.m3u8"),
        ("CON.m3u8", "m3u8", "_CON.m3u8"),
        ("../../etc", "txt", ".._.._etc"),
    ] {
        assert_eq!(suggested_file_name(name, extension), expected, "{name}");
    }
    let long = suggested_file_name(&format!("{}.m3u8", "あ".repeat(200)), "m3u8");
    assert!(long.len() <= 255 && long.ends_with("あ.m3u8"));
}

#[test]
fn the_file_manager_call_waits_for_an_answer_and_keeps_commas_in_the_name() {
    let args = show_items_args("file:///music/Earth,%20Wind.flac");
    assert!(args.iter().any(|arg| arg == "--print-reply"));
    assert!(args.iter().any(|arg| arg.starts_with("--reply-timeout=")));
    assert!(
        args.iter()
            .any(|arg| arg == "array:string:file:///music/Earth%2C%20Wind.flac")
    );
}
