use auralune_desktop::commands::integrations::search::loudness::file_stamp;
use std::time::{Duration, SystemTime};

fn temp_file(tag: &str) -> std::path::PathBuf {
    let path =
        std::env::temp_dir().join(format!("auralune-stamp-{tag}-{}.webm", std::process::id()));
    std::fs::write(&path, vec![1u8; 4096]).unwrap();
    path
}

#[test]
fn an_untouched_file_has_a_stable_stamp() {
    let path = temp_file("same");
    assert_eq!(file_stamp(&path), file_stamp(&path));
    assert!(file_stamp(&path).is_some());
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_replaced_file_gets_a_different_stamp() {
    let path = temp_file("replaced");
    let before = file_stamp(&path);

    // Same size, newer modification time: another download of the same track.
    let file = std::fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(SystemTime::now() + Duration::from_secs(60))
        .unwrap();

    assert_ne!(file_stamp(&path), before);
    let _ = std::fs::remove_file(path);
}

#[test]
fn a_missing_file_has_no_stamp() {
    assert_eq!(
        file_stamp(std::path::Path::new("/definitely/not/here.webm")),
        None
    );
}
