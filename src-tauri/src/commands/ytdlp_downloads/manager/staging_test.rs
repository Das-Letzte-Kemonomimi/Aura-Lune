use super::*;

#[test]
fn a_locked_folder_is_left_alone_however_old_it_is() {
    let dest = std::env::temp_dir().join(format!("auralune-staging-{}", random_id()));
    let running = Staging::create(&dest, "ytdlp-1").unwrap();
    let root = running.root.clone();
    let then = SystemTime::now() - 2 * ABANDONED_AFTER;
    let age = |path: &Path| File::open(path).unwrap().set_modified(then).unwrap();
    age(&root.join(LOCK_FILE));
    age(&root);

    remove_abandoned(&dest);
    assert!(root.exists());

    drop(running);
    remove_abandoned(&dest);
    assert!(!root.exists());
    std::fs::remove_dir_all(&dest).unwrap();
}

#[test]
fn a_file_with_anything_but_a_cover_beside_it_is_not_finished() {
    let dir = std::env::temp_dir().join(format!("auralune-alone-{}", random_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let song = dir.join("Mr. Song.opus");
    std::fs::write(&song, "").unwrap();
    std::fs::write(dir.join("Mr. Song.webp"), "").unwrap();
    assert!(is_alone(&song));

    for unfinished in ["Mr. Song.webm", "Mr. Song.temp.opus", "Mr. Song.webm.part"] {
        std::fs::write(dir.join(unfinished), "").unwrap();
        assert!(!is_alone(&song), "{unfinished}");
        std::fs::remove_file(dir.join(unfinished)).unwrap();
    }
    // What ffmpeg was writing when it was stopped, though nothing else is named after it.
    for half in ["Mr. Song.temp.opus", "Mr. Song.orig.opus"] {
        std::fs::write(dir.join(half), "").unwrap();
        assert!(!is_alone(&dir.join(half)), "{half}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
