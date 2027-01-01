use library::{LibraryScanner, ScanOptions, scan_into_library};
use std::path::{Path, PathBuf};
use storage::Database;

/// Scans `folder` as the app does, with `roots` as the library folders. Returns how many tracks
/// that removed.
async fn scan_folder(
    scanner: &LibraryScanner,
    db: &Database,
    folder: &Path,
    roots: &[PathBuf],
) -> usize {
    let (paths, options) = ([folder.to_path_buf()], ScanOptions::default());
    scan_into_library(scanner, db, roots, &paths, options, None, |_| {})
        .await
        .unwrap()
        .refresh
        .missing_removed
}

#[tokio::test]
async fn test_library_scanner_incremental_and_db_persistence() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = manifest_dir.parent().unwrap().parent().unwrap();

    let fixtures_dir = root.join("tests/fixtures");
    assert!(fixtures_dir.exists(), "The fixtures directory must exist");

    let cache_dir = root.join("tests/fixtures/cache_test");
    let scanner = LibraryScanner::new(&cache_dir);

    // 1. Create an in-memory database
    let db = Database::new_in_memory().await.unwrap();

    // 2. First scan (should index the WAV and Opus files)
    let summary1 = scanner.scan_paths(&[&fixtures_dir], &db).await.unwrap();
    assert!(
        summary1.total_files_found >= 2,
        "Should find at least test.wav and test.opus"
    );
    assert!(
        summary1.new_or_updated_tracks >= 2,
        "Should index at least 2 new files"
    );
    assert_eq!(
        summary1.skipped_unchanged, 0,
        "No file should be skipped on the first scan"
    );

    // Verify the database
    let tracks = db.list_tracks().await.unwrap();
    assert!(tracks.len() >= 2);
    let albums = db.list_albums().await.unwrap();
    assert!(!albums.is_empty());
    db.reconcile_library().await.unwrap();
    let artists = db.list_library_artists().await.unwrap();
    assert!(!artists.is_empty());

    // 3. Second scan (INCREMENTAL TEST: the files are unchanged)
    let summary2 = scanner.scan_paths(&[&fixtures_dir], &db).await.unwrap();
    assert_eq!(
        summary2.new_or_updated_tracks, 0,
        "A rescan should find no new tracks"
    );
    assert!(
        summary2.skipped_unchanged >= 2,
        "Every unchanged file should be skipped within microseconds"
    );

    // Clean up the test's cache directory
    let _ = std::fs::remove_dir_all(&cache_dir);
}

/// Creates a unique temp directory for the test.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "auralune_scanner_{}_{}_{}",
        name,
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("tests/fixtures")
        .join(name)
}

/// Copies the Opus fixture and tags it (artist, album, optionally the album artist).
fn tagged_copy(dest: &Path, artist: &str, album: &str, album_artist: Option<&str>) {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::{Accessor, ItemKey, ItemValue, TagItem};

    std::fs::copy(fixture("test_sine_440hz.opus"), dest).unwrap();
    let mut tagged = Probe::open(dest).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().expect("Opus zawsze ma OpusTags");
    tag.set_artist(artist.to_string());
    tag.set_album(album.to_string());
    tag.set_title(format!("{artist} track"));
    if let Some(aa) = album_artist {
        tag.insert(TagItem::new(
            ItemKey::AlbumArtist,
            ItemValue::Text(aa.into()),
        ));
    }
    tagged.save_to_path(dest, WriteOptions::default()).unwrap();
}

#[tokio::test]
async fn test_scanner_groups_compilation_by_album_artist() {
    let dir = temp_dir("compilation");
    let cache = temp_dir("compilation_cache");
    tagged_copy(
        &dir.join("a.opus"),
        "Artist A",
        "Anime Hits",
        Some("Various Artists"),
    );
    tagged_copy(
        &dir.join("b.opus"),
        "Artist B",
        "Anime Hits",
        Some("Various Artists"),
    );
    tagged_copy(&dir.join("c.opus"), "Solo Artist", "Solo Album", None);

    let db = Database::new_in_memory().await.unwrap();
    LibraryScanner::new(&cache)
        .scan_paths(&[&dir], &db)
        .await
        .unwrap();

    let albums = db.list_albums().await.unwrap();
    assert_eq!(
        albums.len(),
        2,
        "A compilation is one album, not one per artist"
    );
    let compilation = albums.iter().find(|a| a.title == "Anime Hits").unwrap();
    assert_eq!(compilation.album_artist, "Various Artists");
    let solo = albums.iter().find(|a| a.title == "Solo Album").unwrap();
    assert_eq!(
        solo.album_artist, "Solo Artist",
        "Without an ALBUMARTIST tag the artist is used"
    );

    for t in db.list_tracks().await.unwrap() {
        let expected = if t.artist == "Solo Artist" {
            "Solo Artist"
        } else {
            "Various Artists"
        };
        assert_eq!(t.album_artist.as_deref(), Some(expected));
        assert_ne!(t.album_artist.as_deref(), Some("Anime Hits"));
    }

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_rescan_removes_deleted_files_only_under_scanned_root() {
    let lib_a = temp_dir("stale_a");
    let lib_b = temp_dir("stale_b");
    let cache = temp_dir("stale_cache");
    std::fs::copy(fixture("test_sine_440hz.wav"), lib_a.join("keep.wav")).unwrap();
    std::fs::copy(fixture("test_sine_440hz.opus"), lib_a.join("gone.opus")).unwrap();
    std::fs::copy(fixture("test_sine_440hz.wav"), lib_b.join("other.wav")).unwrap();

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&lib_a], &db).await.unwrap();
    scanner.scan_paths(&[&lib_b], &db).await.unwrap();
    assert_eq!(db.list_tracks().await.unwrap().len(), 3);

    std::fs::remove_file(lib_a.join("gone.opus")).unwrap();
    // The app stores its library folders resolved too. The temp folder can be a short name
    // (`RUNNER~1`) on Windows or a link, which would not match the stored paths of the songs.
    let roots = [&lib_a, &lib_b]
        .map(|dir| domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap()));
    assert_eq!(scan_folder(&scanner, &db, &lib_a, &roots).await, 1);

    let paths: Vec<String> = db
        .list_tracks()
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.path)
        .collect();
    assert_eq!(paths.len(), 2);
    assert!(paths.iter().any(|p| p.ends_with("keep.wav")));
    assert!(
        paths.iter().any(|p| p.ends_with("other.wav")),
        "The other library folder is untouched"
    );

    // A missing directory (e.g. an unmounted drive) must not wipe the library.
    std::fs::remove_dir_all(&lib_a).unwrap();
    assert_eq!(scan_folder(&scanner, &db, &lib_b, &roots).await, 0);
    assert_eq!(db.list_tracks().await.unwrap().len(), 2);

    let _ = std::fs::remove_dir_all(&lib_b);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scanner_reads_musicbrainz_release_id_without_overwriting_existing() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::{Accessor, ItemKey, ItemValue, TagItem};

    let dir = temp_dir("mbid");
    let cache = temp_dir("mbid_cache");
    let track1 = dir.join("01.opus");
    let track2 = dir.join("02.opus");

    std::fs::copy(fixture("test_sine_440hz.opus"), &track1).unwrap();
    let mut tagged1 = Probe::open(&track1).unwrap().read().unwrap();
    let tag1 = tagged1.primary_tag_mut().unwrap();
    tag1.set_artist("TENMON".to_string());
    tag1.set_album("ef - a tale of memories.".to_string());
    tag1.set_title("euphoric field".to_string());
    tag1.insert(TagItem::new(
        ItemKey::MusicBrainzReleaseId,
        ItemValue::Text("aaaa1111-2222-3333-4444-555566667777".into()),
    ));
    tagged1
        .save_to_path(&track1, WriteOptions::default())
        .unwrap();

    std::fs::copy(fixture("test_sine_440hz.opus"), &track2).unwrap();
    let mut tagged2 = Probe::open(&track2).unwrap().read().unwrap();
    let tag2 = tagged2.primary_tag_mut().unwrap();
    tag2.set_artist("TENMON".to_string());
    tag2.set_album("ef - a tale of memories.".to_string());
    tag2.set_title("second track".to_string());
    tag2.insert(TagItem::new(
        ItemKey::MusicBrainzReleaseId,
        ItemValue::Text("bbbb1111-2222-3333-4444-555566667777".into()),
    ));
    tagged2
        .save_to_path(&track2, WriteOptions::default())
        .unwrap();

    let db = Database::new_in_memory().await.unwrap();
    LibraryScanner::new(&cache)
        .scan_paths(&[&dir], &db)
        .await
        .unwrap();

    let albums = db.list_albums().await.unwrap();
    assert_eq!(albums.len(), 1);
    let mbid = albums[0]
        .release_mbid
        .as_deref()
        .expect("scanner should save MusicBrainzReleaseId onto the album");
    assert!(
        mbid == "aaaa1111-2222-3333-4444-555566667777"
            || mbid == "bbbb1111-2222-3333-4444-555566667777"
    );

    // Manually set MBID (e.g. via MusicBrainz release match) must not be overwritten on rescan.
    db.update_album_cover(albums[0].id, "/covers/manual.jpg", Some("manual-mbid-9999"))
        .await
        .unwrap();
    let track3 = dir.join("03.opus");
    std::fs::copy(&track1, &track3).unwrap();
    LibraryScanner::new(&cache)
        .scan_paths(&[&dir], &db)
        .await
        .unwrap();
    let refreshed = db.get_album_by_id(albums[0].id).await.unwrap().unwrap();
    assert_eq!(refreshed.release_mbid.as_deref(), Some("manual-mbid-9999"));

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scan_paths_reindexes_individual_file_even_when_size_and_mtime_unchanged() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let dir = temp_dir("rescan_file");
    let cache = temp_dir("rescan_file_cache");
    let file_path = dir.join("song.opus");
    tagged_copy(&file_path, "Old Artist", "Old Album", None);

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&file_path], &db).await.unwrap();

    // Update the file's tags and restore its original mtime to simulate a same-second edit.
    let before_meta = std::fs::metadata(&file_path).unwrap();
    let mut tagged = Probe::open(&file_path).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().unwrap();
    tag.set_artist("TENMON & Eiichiro Yanagi".to_string());
    tag.set_album("ef - a tale of memories.".to_string());
    tag.set_title("Sorrowful feather C2Rmix".to_string());
    tagged
        .save_to_path(&file_path, WriteOptions::default())
        .unwrap();
    let updated_meta = std::fs::metadata(&file_path).unwrap();
    let canonical = domain::paths::strip_verbatim_prefix(file_path.canonicalize().unwrap())
        .display()
        .to_string();
    // Force stored stamp to match post-edit size and mtime so only unconditional file rescan updates it.
    let mut existing = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    existing.file_size = updated_meta.len() as i64;
    existing.modified_time = before_meta
        .modified()
        .unwrap()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let _ = db.upsert_track(&existing).await.unwrap();

    let summary = scanner.scan_paths(&[&file_path], &db).await.unwrap();
    assert_eq!(summary.new_or_updated_tracks, 1);

    let updated = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    assert_eq!(updated.title, "Sorrowful feather C2Rmix");
    assert_eq!(updated.artist, "TENMON & Eiichiro Yanagi");

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scanner_detects_case_insensitive_and_root_folder_covers() {
    let collection_root = temp_dir("ef_covers");
    let album_upper_ext = collection_root.join("Alato Disc 1");
    let album_root_fallback = collection_root.join("Adagio Single");
    let disc_nested = collection_root.join("MultiDisc").join("Disc 1");
    let cache = temp_dir("ef_covers_cache");
    std::fs::create_dir_all(&album_upper_ext).unwrap();
    std::fs::create_dir_all(&album_root_fallback).unwrap();
    std::fs::create_dir_all(&disc_nested).unwrap();

    // Root fallback cover + uppercase extension in album folder.
    let root_cover = collection_root.join("cover.png");
    let upper_cover = album_upper_ext.join("cover.JPG");
    std::fs::write(&root_cover, b"png-root-bytes").unwrap();
    std::fs::write(&upper_cover, b"jpg-upper-bytes").unwrap();

    tagged_copy(&album_upper_ext.join("01.opus"), "TENMON", "Alato", None);
    tagged_copy(
        &album_root_fallback.join("01.opus"),
        "Miyako",
        "Adagio",
        None,
    );
    tagged_copy(&disc_nested.join("01.opus"), "ELISA", "MultiDisc", None);

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    let summary = scanner.scan_paths(&[&collection_root], &db).await.unwrap();
    assert_eq!(summary.new_or_updated_tracks, 3);
    assert_eq!(summary.errors, 0);

    let root_cover_canon = domain::paths::strip_verbatim_prefix(root_cover.canonicalize().unwrap());
    let upper_cover_canon =
        domain::paths::strip_verbatim_prefix(upper_cover.canonicalize().unwrap());
    let albums = db.list_albums().await.unwrap();
    let alato = albums.iter().find(|a| a.title == "Alato").unwrap();
    assert_eq!(
        alato.cover_path.as_deref(),
        Some(upper_cover_canon.to_string_lossy().as_ref())
    );
    let adagio = albums.iter().find(|a| a.title == "Adagio").unwrap();
    assert_eq!(
        adagio.cover_path.as_deref(),
        Some(root_cover_canon.to_string_lossy().as_ref())
    );
    let multidisc = albums.iter().find(|a| a.title == "MultiDisc").unwrap();
    assert_eq!(
        multidisc.cover_path.as_deref(),
        Some(root_cover_canon.to_string_lossy().as_ref())
    );

    // Removing empty-track state isn't triggered; every album has its track.
    assert_eq!(albums.len(), 3);

    // Direct lookup helper also resolves parent root for single-file lookups.
    assert_eq!(
        library::find_folder_cover(&album_root_fallback, None),
        Some(root_cover.clone())
    );

    let _ = std::fs::remove_dir_all(&collection_root);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_rescan_recovers_missing_album_cover_when_root_cover_added() {
    let root = temp_dir("recover_cover");
    let sub = root.join("AlbumA");
    let cache = temp_dir("recover_cover_cache");
    std::fs::create_dir_all(&sub).unwrap();
    tagged_copy(&sub.join("01.opus"), "Artist A", "Album A", None);

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&root], &db).await.unwrap();
    assert_eq!(db.list_albums().await.unwrap()[0].cover_path, None);

    // Drop a cover.png into the root later without modifying the audio file.
    let root_cover = root.join("cover.png");
    std::fs::write(&root_cover, b"later-root-cover").unwrap();
    let summary = scanner.scan_paths(&[&root], &db).await.unwrap();
    assert_eq!(summary.skipped_unchanged, 1);

    let root_cover_canon = domain::paths::strip_verbatim_prefix(root_cover.canonicalize().unwrap());
    let albums = db.list_albums().await.unwrap();
    assert_eq!(
        albums[0].cover_path.as_deref(),
        Some(root_cover_canon.to_string_lossy().as_ref())
    );

    let _ = std::fs::remove_dir_all(&root);
    let _ = std::fs::remove_dir_all(&cache);
}

#[cfg(unix)]
#[tokio::test]
async fn test_scan_with_symlinked_dir_matches_canonical_paths_and_detects_stale() {
    use std::os::unix::fs::symlink;

    let workspace = temp_dir("symlink_scan");
    let lib_root = workspace.join("library");
    let external_dir = workspace.join("external_album");
    let external_single_dir = workspace.join("external_single");
    let sub_dir = lib_root.join("regular_sub");
    let cache = temp_dir("symlink_scan_cache");
    std::fs::create_dir_all(&sub_dir).unwrap();
    std::fs::create_dir_all(&external_dir).unwrap();
    std::fs::create_dir_all(&external_single_dir).unwrap();

    let regular_track = sub_dir.join("01.opus");
    let linked_target = external_dir.join("02.opus");
    let single_link_target = external_single_dir.join("03_target.opus");
    tagged_copy(&regular_track, "Regular", "Sub Album", None);
    tagged_copy(&linked_target, "LinkedDir", "Linked Album", None);
    tagged_copy(&single_link_target, "LinkedFile", "File Album", None);

    symlink(&external_dir, lib_root.join("linked_album")).unwrap();
    symlink(&single_link_target, lib_root.join("03_link.opus")).unwrap();

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    let summary = scanner.scan_paths(&[&lib_root], &db).await.unwrap();
    assert_eq!(summary.total_files_found, 3);
    assert_eq!(summary.new_or_updated_tracks, 3);
    assert_eq!(summary.errors, 0);

    let mut stored_paths: Vec<String> = db
        .list_tracks()
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.path)
        .collect();
    stored_paths.sort();

    let mut expected_paths = vec![
        domain::paths::strip_verbatim_prefix(regular_track.canonicalize().unwrap())
            .display()
            .to_string(),
        domain::paths::strip_verbatim_prefix(linked_target.canonicalize().unwrap())
            .display()
            .to_string(),
        domain::paths::strip_verbatim_prefix(single_link_target.canonicalize().unwrap())
            .display()
            .to_string(),
    ];
    expected_paths.sort();
    assert_eq!(stored_paths, expected_paths);

    // No-change rescan skips all 3 without stale deletion.
    let rescan = scanner.scan_paths(&[&lib_root], &db).await.unwrap();
    assert_eq!(rescan.skipped_unchanged, 3);

    // Removing the regular file deletes only that track on rescan.
    std::fs::remove_file(&regular_track).unwrap();
    let roots = [lib_root.clone()];
    assert_eq!(scan_folder(&scanner, &db, &lib_root, &roots).await, 1);

    let _ = std::fs::remove_dir_all(&workspace);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scan_mixed_album_folder_preserves_embedded_covers() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::picture::{MimeType, Picture, PictureType};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let dir = temp_dir("mixed_covers");
    let cache = temp_dir("mixed_covers_cache");

    let write_with_pic = |name: &str, artist: &str, album: &str, pic_bytes: &[u8]| {
        let p = dir.join(name);
        std::fs::copy(fixture("test_sine_440hz.opus"), &p).unwrap();
        let mut tf = Probe::open(&p).unwrap().read().unwrap();
        let tag = tf.primary_tag_mut().unwrap();
        tag.set_artist(artist.to_string());
        tag.set_album(album.to_string());
        tag.set_title(name.to_string());
        tag.push_picture(
            Picture::unchecked(pic_bytes.to_vec())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Jpeg)
                .build(),
        );
        tf.save_to_path(&p, WriteOptions::default()).unwrap();
    };

    write_with_pic("01_alpha.opus", "Artist 1", "Alpha", b"fake-jpeg-alpha-111");
    write_with_pic("02_beta.opus", "Artist 2", "Beta", b"fake-jpeg-beta-222");

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    let summary = scanner.scan_paths(&[&dir], &db).await.unwrap();
    assert_eq!(summary.new_or_updated_tracks, 2);

    let albums = db.list_albums().await.unwrap();
    let alpha = albums.iter().find(|a| a.title == "Alpha").unwrap();
    let beta = albums.iter().find(|a| a.title == "Beta").unwrap();
    assert!(
        alpha.cover_path.is_some(),
        "Alpha must retain its embedded cover"
    );
    assert!(
        beta.cover_path.is_some(),
        "Beta must retain its embedded cover"
    );
    assert_ne!(alpha.cover_path, beta.cover_path);

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scan_reads_genre_and_rereads_rows_with_an_older_tag_version() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let dir = temp_dir("genre_scan");
    let cache = temp_dir("genre_scan_cache");
    let file_path = dir.join("song.opus");
    tagged_copy(&file_path, "Artist", "Album", None);
    let mut tagged = Probe::open(&file_path).unwrap().read().unwrap();
    tagged
        .primary_tag_mut()
        .unwrap()
        .set_genre("  Post-Rock ".to_string());
    tagged
        .save_to_path(&file_path, WriteOptions::default())
        .unwrap();

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&dir], &db).await.unwrap();
    let canonical = domain::paths::strip_verbatim_prefix(file_path.canonicalize().unwrap())
        .display()
        .to_string();
    let track = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    assert_eq!(track.genre.as_deref(), Some("Post-Rock"));
    assert_eq!(track.tag_version, Some(storage::CURRENT_TAG_VERSION));

    // Unchanged file at the current tag version: skipped.
    let summary = scanner.scan_paths(&[&dir], &db).await.unwrap();
    assert_eq!(summary.skipped_unchanged, 1);

    // A row written before genre scanning (older tag_version, no genre) is re-read although
    // the file did not change.
    sqlx::query("UPDATE tracks SET genre = NULL, tag_version = 0 WHERE path = ?1;")
        .bind(&canonical)
        .execute(db.pool())
        .await
        .unwrap();
    let summary = scanner.scan_paths(&[&dir], &db).await.unwrap();
    assert_eq!(summary.skipped_unchanged, 0);
    assert_eq!(summary.new_or_updated_tracks, 1);
    let track = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    assert_eq!(track.genre.as_deref(), Some("Post-Rock"));
    assert_eq!(track.tag_version, Some(storage::CURRENT_TAG_VERSION));

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scan_keeps_every_genre_field() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::{ItemKey, ItemValue, TagItem};

    let dir = temp_dir("multi_genre_scan");
    let cache = temp_dir("multi_genre_scan_cache");
    let file_path = dir.join("song.opus");
    tagged_copy(&file_path, "Artist", "Album", None);
    let mut tagged = Probe::open(&file_path).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().unwrap();
    tag.remove_key(ItemKey::Genre);
    for genre in ["アニメ", "J-Pop"] {
        assert!(tag.push(TagItem::new(
            ItemKey::Genre,
            ItemValue::Text(genre.to_string())
        )));
    }
    tagged
        .save_to_path(&file_path, WriteOptions::default())
        .unwrap();

    let db = Database::new_in_memory().await.unwrap();
    LibraryScanner::new(&cache)
        .scan_paths(&[&dir], &db)
        .await
        .unwrap();
    let canonical = domain::paths::strip_verbatim_prefix(file_path.canonicalize().unwrap())
        .display()
        .to_string();
    let track = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    assert_eq!(track.genre.as_deref(), Some("アニメ; J-Pop"));

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scan_and_refresh_preserve_per_track_release_years() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::{ItemKey, ItemValue, TagItem};

    let dir = temp_dir("multi_year_scan");
    let cache = temp_dir("multi_year_scan_cache");
    let track1 = dir.join("01.opus");
    let track2 = dir.join("02.opus");
    tagged_copy(&track1, "Various", "Compilation", None);
    tagged_copy(&track2, "Various", "Compilation", None);

    for (path, year_str) in [(&track1, "2010"), (&track2, "2012-06-01")] {
        let mut tagged = Probe::open(path).unwrap().read().unwrap();
        let tag = tagged.primary_tag_mut().unwrap();
        tag.insert(TagItem::new(
            ItemKey::Year,
            ItemValue::Text(year_str.to_string()),
        ));
        tagged.save_to_path(path, WriteOptions::default()).unwrap();
    }

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&dir], &db).await.unwrap();

    let c1 = domain::paths::strip_verbatim_prefix(track1.canonicalize().unwrap())
        .display()
        .to_string();
    let c2 = domain::paths::strip_verbatim_prefix(track2.canonicalize().unwrap())
        .display()
        .to_string();
    let t1 = db.get_track_by_path(&c1).await.unwrap().unwrap();
    let t2 = db.get_track_by_path(&c2).await.unwrap().unwrap();
    assert_eq!(t1.year, Some(2010));
    assert_eq!(t2.year, Some(2012));

    // Simulate pre-v12 rows (`tracks.year = NULL`, `albums.year = NULL`, `tag_version = 2`)
    // and verify background tag refresh populates both track years and missing album year.
    sqlx::query("UPDATE tracks SET year = NULL, tag_version = 2;")
        .execute(db.pool())
        .await
        .unwrap();
    sqlx::query("UPDATE albums SET year = NULL;")
        .execute(db.pool())
        .await
        .unwrap();

    let refreshed = scanner.refresh_outdated_tags(&db).await.unwrap();
    assert_eq!(refreshed, 2);

    let t1_refreshed = db.get_track_by_path(&c1).await.unwrap().unwrap();
    let t2_refreshed = db.get_track_by_path(&c2).await.unwrap().unwrap();
    assert_eq!(t1_refreshed.year, Some(2010));
    assert_eq!(t2_refreshed.year, Some(2012));
    assert_eq!(t1_refreshed.tag_version, Some(storage::CURRENT_TAG_VERSION));

    let album = db
        .get_album_by_id(t1_refreshed.album_id.unwrap())
        .await
        .unwrap()
        .unwrap();
    assert!(matches!(album.year, Some(2010 | 2012)));

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

#[tokio::test]
async fn test_scan_and_tag_refresh_read_every_composer_field() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::probe::Probe;
    use lofty::tag::{ItemKey, ItemValue, TagItem};

    let dir = temp_dir("composer_scan");
    let cache = temp_dir("composer_scan_cache");
    let file_path = dir.join("score.opus");
    tagged_copy(&file_path, "Artist", "Album", None);
    let mut tagged = Probe::open(&file_path).unwrap().read().unwrap();
    let tag = tagged.primary_tag_mut().unwrap();
    for name in ["梶浦由記", " Hiroyuki Sawano "] {
        tag.push(TagItem::new(
            ItemKey::Composer,
            ItemValue::Text(name.to_string()),
        ));
    }
    tagged
        .save_to_path(&file_path, WriteOptions::default())
        .unwrap();

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&dir], &db).await.unwrap();
    let canonical = domain::paths::strip_verbatim_prefix(file_path.canonicalize().unwrap())
        .display()
        .to_string();
    let track = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    assert_eq!(track.composer.as_deref(), Some("梶浦由記; Hiroyuki Sawano"));

    // A library indexed before composers were read gets them without a manual rescan.
    sqlx::query("UPDATE tracks SET composer = NULL, tag_version = 3;")
        .execute(db.pool())
        .await
        .unwrap();
    assert_eq!(scanner.refresh_outdated_tags(&db).await.unwrap(), 1);
    let track = db.get_track_by_path(&canonical).await.unwrap().unwrap();
    assert_eq!(track.composer.as_deref(), Some("梶浦由記; Hiroyuki Sawano"));

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

/// The picture of every song is told apart, also once its album has a cover.
#[tokio::test]
async fn test_scan_and_refresh_tell_the_embedded_pictures_apart() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::picture::{MimeType, Picture, PictureType};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let dir = temp_dir("picture_hash");
    let cache = temp_dir("picture_hash_cache");
    let pictures: [(&str, Option<&[u8]>); 4] = [
        ("1.opus", Some(b"fake-jpeg-one")),
        ("2.opus", Some(b"fake-jpeg-two")),
        ("3.opus", Some(b"fake-jpeg-one")),
        ("4.opus", None),
    ];
    for (name, picture) in pictures {
        let path = dir.join(name);
        std::fs::copy(fixture("test_sine_440hz.opus"), &path).unwrap();
        let mut file = Probe::open(&path).unwrap().read().unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.set_artist("Artist".to_string());
        tag.set_album("Album".to_string());
        tag.set_title(name.to_string());
        if let Some(bytes) = picture {
            tag.push_picture(
                Picture::unchecked(bytes.to_vec())
                    .pic_type(PictureType::CoverFront)
                    .mime_type(MimeType::Jpeg)
                    .build(),
            );
        }
        file.save_to_path(&path, WriteOptions::default()).unwrap();
    }

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    scanner.scan_paths(&[&dir], &db).await.unwrap();
    let hashes = async || {
        let mut tracks = db.list_tracks().await.unwrap();
        tracks.sort_by(|a, b| a.title.cmp(&b.title));
        let hashes = tracks.into_iter().map(|track| track.cover_hash);
        hashes.collect::<Vec<_>>()
    };
    let scanned = hashes().await;
    assert!(scanned[0].is_some());
    assert!(scanned[1].is_some());
    assert_ne!(scanned[0], scanned[1]);
    assert_eq!(scanned[0], scanned[2]);
    assert_eq!(scanned[3], None);

    // A library indexed before the pictures were told apart catches up without a rescan.
    sqlx::query("UPDATE tracks SET cover_hash = NULL, tag_version = 4;")
        .execute(db.pool())
        .await
        .unwrap();
    assert_eq!(scanner.refresh_outdated_tags(&db).await.unwrap(), 4);
    assert_eq!(hashes().await, scanned);

    // Editing the tags of a row that still waits for this does not cancel it.
    sqlx::query("UPDATE tracks SET cover_hash = NULL, tag_version = 4 WHERE title = '1.opus';")
        .execute(db.pool())
        .await
        .unwrap();
    let id = db.list_tracks().await.unwrap();
    let id = id.iter().find(|track| track.title == "1.opus").unwrap().id;
    let update = storage::TrackMetadataUpdate {
        title: "1.opus",
        artist: "Artist",
        album_artist: None,
        track_no: None,
        disc_no: None,
        album_title: None,
        year: None,
        genre: None,
        composer: None,
    };
    db.update_track_metadata(id, &update).await.unwrap();
    assert_eq!(scanner.refresh_outdated_tags(&db).await.unwrap(), 1);
    assert_eq!(hashes().await, scanned);

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

/// Some taggers write the back cover, the artist or an icon before the front cover.
#[tokio::test]
async fn test_scan_takes_the_front_cover_among_several_pictures() {
    use lofty::config::WriteOptions;
    use lofty::file::{AudioFile, TaggedFileExt};
    use lofty::picture::{MimeType, Picture, PictureType};
    use lofty::probe::Probe;
    use lofty::tag::Accessor;

    let dir = temp_dir("front_cover");
    let cache = temp_dir("front_cover_cache");
    let back = (PictureType::CoverBack, b"fake-jpeg-back".as_slice());
    let artist = (PictureType::Artist, b"fake-jpeg-artist".as_slice());
    let front = (PictureType::CoverFront, b"fake-jpeg-front".as_slice());
    let files = [
        ("Back first", vec![back, front], front.1),
        ("No front", vec![artist, back], artist.1),
    ];
    for (album, pictures, _) in &files {
        let path = dir.join(format!("{album}.opus"));
        std::fs::copy(fixture("test_sine_440hz.opus"), &path).unwrap();
        let mut file = Probe::open(&path).unwrap().read().unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.set_artist("Artist".to_string());
        tag.set_album(album.to_string());
        for (kind, bytes) in pictures {
            tag.push_picture(
                Picture::unchecked(bytes.to_vec())
                    .pic_type(*kind)
                    .mime_type(MimeType::Jpeg)
                    .build(),
            );
        }
        file.save_to_path(&path, WriteOptions::default()).unwrap();
    }

    let db = Database::new_in_memory().await.unwrap();
    LibraryScanner::new(&cache)
        .scan_paths(&[&dir], &db)
        .await
        .unwrap();

    let albums = db.list_albums().await.unwrap();
    for (title, _, expected) in files {
        let album = albums.iter().find(|album| album.title == title).unwrap();
        let cover = std::fs::read(album.cover_path.as_ref().unwrap()).unwrap();
        assert_eq!(cover, expected, "{title}");
    }

    // A picture that cannot be saved is no cover: its album must not point to a missing file.
    std::fs::remove_dir_all(cache.join("covers")).unwrap();
    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(&cache);
    std::fs::remove_dir_all(cache.join("covers")).unwrap();
    scanner.scan_paths(&[&dir], &db).await.unwrap();
    let albums = db.list_albums().await.unwrap();
    assert!(albums.iter().all(|album| album.cover_path.is_none()));

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}

/// Scans one song whose tag has these fields.
async fn scan_with_fields(
    name: &str,
    extension: &str,
    tag_type: lofty::tag::TagType,
    fields: &[(lofty::tag::ItemKey, &str)],
) -> storage::TrackRecord {
    use lofty::config::WriteOptions;
    use lofty::tag::{Tag, TagExt};

    let dir = temp_dir(name);
    let path = dir.join(format!("File Name.{extension}"));
    std::fs::copy(fixture(&format!("test_sine_440hz.{extension}")), &path).unwrap();
    let mut tag = Tag::new(tag_type);
    for (key, value) in fields {
        assert!(tag.insert_text(*key, (*value).to_string()));
    }
    tag.save_to_path(&path, WriteOptions::default()).unwrap();

    let db = Database::new_in_memory().await.unwrap();
    let scanner = LibraryScanner::new(dir.join("cache"));
    scanner.scan_paths(&[&path], &db).await.unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    db.list_tracks().await.unwrap().remove(0)
}

/// MP3, WAV and M4A tags have a field of their own for a whole number of beats.
#[tokio::test]
async fn the_tempo_of_an_id3_tag_is_read() {
    use lofty::tag::{ItemKey, TagType};

    let fields = [(ItemKey::IntegerBpm, "128")];
    let track = scan_with_fields("id3_bpm", "wav", TagType::Id3v2, &fields).await;
    assert_eq!(track.bpm, Some(128.0));
}

#[tokio::test]
async fn a_blank_title_shows_the_file_name() {
    use lofty::tag::{ItemKey, TagType};

    let fields = [(ItemKey::TrackTitle, " "), (ItemKey::TrackArtist, "A")];
    let track = scan_with_fields("blank_title", "opus", TagType::VorbisComments, &fields).await;
    assert_eq!(
        (track.title.as_str(), track.artist.as_str()),
        ("File Name", "A")
    );
}

#[tokio::test]
async fn an_album_title_is_kept_as_it_is_written_and_a_blank_one_counts_as_none() {
    let dir = temp_dir("padded_album");
    let cache = temp_dir("padded_album_cache");
    tagged_copy(&dir.join("a.opus"), "Artist A", "Padded ", None);
    tagged_copy(&dir.join("b.opus"), "Artist B", "  ", None);

    let db = Database::new_in_memory().await.unwrap();
    LibraryScanner::new(&cache)
        .scan_paths(&[&dir], &db)
        .await
        .unwrap();

    let mut titles: Vec<String> = db
        .list_albums()
        .await
        .unwrap()
        .into_iter()
        .map(|album| album.title)
        .collect();
    titles.sort();
    assert_eq!(titles, ["Padded ", "Unknown Album"]);

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&cache);
}
