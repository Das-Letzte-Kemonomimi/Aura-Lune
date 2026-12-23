use providers::youtube::cache::{
    MIN_VALID_AUDIO_BYTES, cached_dir_stats, find_cached_audio_file, is_audio_cache_filename,
    part_file_name, prune_audio_cache_to_budget, remove_stale_part_files,
};
use std::time::{Duration, SystemTime};

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune-part-test-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write_audio(path: &std::path::Path) {
    std::fs::write(path, vec![7u8; MIN_VALID_AUDIO_BYTES as usize + 10]).unwrap();
}

#[test]
fn part_file_names_are_never_audio_cache_files() {
    let name = part_file_name("abc123", 4242, 9);
    assert_eq!(name, "abc123.4242.9.part");
    assert!(!is_audio_cache_filename(&name));
}

#[test]
fn any_name_with_a_part_marker_is_rejected() {
    assert!(!is_audio_cache_filename("abc123.m4a.part.4242.9"));
    assert!(!is_audio_cache_filename("abc123.webm.part"));
    assert!(is_audio_cache_filename("abc123.m4a"));
}

#[test]
fn a_big_part_file_is_not_a_cache_hit() {
    let dir = temp_dir("lookup");
    write_audio(&dir.join(part_file_name("abc123", 1, 1)));
    // The old naming scheme left behind by earlier versions.
    write_audio(&dir.join("abc123.m4a.part.1.2"));

    assert_eq!(find_cached_audio_file(&dir, "abc123"), None);

    write_audio(&dir.join("abc123.m4a"));
    assert_eq!(
        find_cached_audio_file(&dir, "abc123"),
        Some(dir.join("abc123.m4a"))
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn stats_and_prune_ignore_part_files() {
    let dir = temp_dir("stats");
    write_audio(&dir.join("done.m4a"));
    write_audio(&dir.join(part_file_name("half", 1, 1)));

    let (tracks, _bytes) = cached_dir_stats(&dir);
    assert_eq!(tracks, 1);

    prune_audio_cache_to_budget(&dir, &[], 0);
    assert!(
        dir.join(part_file_name("half", 1, 1)).exists(),
        "an in-flight download is not the prune's to delete"
    );
    assert!(!dir.join("done.m4a").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn stale_part_files_are_removed_and_fresh_ones_stay() {
    let dir = temp_dir("stale");
    let stale = dir.join(part_file_name("old", 1, 1));
    let stale_ytdlp = dir.join("old2.m4a.part");
    let fresh = dir.join(part_file_name("new", 1, 2));
    let complete = dir.join("kept.m4a");
    for path in [&stale, &stale_ytdlp, &fresh, &complete] {
        write_audio(path);
    }
    let long_ago = SystemTime::now() - Duration::from_secs(3600);
    for path in [&stale, &stale_ytdlp, &complete] {
        std::fs::File::options()
            .write(true)
            .open(path)
            .unwrap()
            .set_modified(long_ago)
            .unwrap();
    }

    let removed = remove_stale_part_files(&dir, Duration::from_secs(600));

    assert_eq!(removed, 2);
    assert!(!stale.exists() && !stale_ytdlp.exists());
    assert!(
        fresh.exists(),
        "a download in progress is younger than the limit"
    );
    assert!(complete.exists(), "complete files are never swept");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cached_audio_is_found_under_usual_and_unusual_extensions() {
    let dir = temp_dir("extensions");
    write_audio(&dir.join("usual.webm"));
    write_audio(&dir.join("unusual.flac"));
    std::fs::write(dir.join("short.opus"), b"cut off").unwrap();
    write_audio(&dir.join("short.wav"));

    let found = |id: &str| find_cached_audio_file(&dir, id);
    assert_eq!(found("usual"), Some(dir.join("usual.webm")));
    assert_eq!(found("unusual"), Some(dir.join("unusual.flac")));
    assert_eq!(found("short"), Some(dir.join("short.wav")));
    assert_eq!(found("usu"), None);
    let _ = std::fs::remove_dir_all(&dir);
}
