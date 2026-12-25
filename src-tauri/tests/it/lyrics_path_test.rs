#![cfg(unix)]

use auralune_desktop::commands::metadata::track_for_lyrics;

#[test]
fn lyrics_of_a_linked_song_are_found_where_they_are_saved() {
    let root = std::env::temp_dir().join(format!("auralune_lyrics_link_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let (store, library) = (root.join("store"), root.join("library"));
    std::fs::create_dir_all(&store).unwrap();
    std::fs::create_dir_all(&library).unwrap();
    let root = root.canonicalize().unwrap();
    let (store, library) = (root.join("store"), root.join("library"));
    std::fs::write(store.join("song.flac"), b"audio").unwrap();
    let link = library.join("song.flac");
    std::os::unix::fs::symlink(store.join("song.flac"), &link).unwrap();

    // Lyrics beside the link only, put there by hand.
    std::fs::write(library.join("song.lrc"), "[00:01.00] By hand").unwrap();
    assert_eq!(track_for_lyrics(&link), Some(link.clone()));

    // `save_lyrics_lrc` writes beside the file the link points to.
    std::fs::write(store.join("song.lrc"), "[00:01.00] Saved").unwrap();
    assert_eq!(track_for_lyrics(&link), Some(store.join("song.flac")));

    let _ = std::fs::remove_dir_all(&root);
}
