use super::*;

/// Dates a file or a folder. Windows needs the right to change attributes for that, which a
/// read-only handle lacks, and opens a folder only with the backup flag.
fn set_modified(path: &Path, time: SystemTime) {
    let mut options = File::options();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_WRITE_ATTRIBUTES: u32 = 0x0100;
        const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
        options
            .access_mode(FILE_WRITE_ATTRIBUTES)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS);
    }
    #[cfg(not(windows))]
    options.read(true);
    options.open(path).unwrap().set_modified(time).unwrap();
}

#[test]
fn a_locked_folder_is_left_alone_however_old_it_is() {
    let dest = std::env::temp_dir().join(format!("auralune-staging-{}", random_id()));
    let running = Staging::create(&dest, "ytdlp-1").unwrap();
    let root = running.root.clone();
    let then = SystemTime::now() - 2 * ABANDONED_AFTER;
    set_modified(&root.join(LOCK_FILE), then);
    set_modified(&root, then);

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
