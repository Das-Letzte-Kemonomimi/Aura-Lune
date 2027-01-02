//! Finding songs that are there more than once, and merging many of them at once.

use domain::library_dedupe::DuplicateKind;
use library::{
    DuplicateMergeSummary, LibraryScanner, RefreshPhase, RefreshProgress, SongMerge,
    find_duplicates, merge_duplicates,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use storage::Database;

/// A library in a folder of its own, which goes when the test ends.
struct Library {
    dir: PathBuf,
    db: Database,
}

impl Drop for Library {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// A file of a song, written to the database directly.
#[derive(Clone, Copy)]
struct Song<'a> {
    file: &'a str,
    title: &'a str,
    artist: &'a str,
    album: i64,
    format: &'a str,
    seconds: i64,
}

const SONG: Song = Song {
    file: "a.flac",
    title: "Song",
    artist: "Artist",
    album: 1,
    format: "FLAC",
    seconds: 200,
};

impl Library {
    async fn new(name: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune_duplicates_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("music")).unwrap();
        let dir = domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap());
        let db = Database::open(dir.join("library.db")).await.unwrap();
        for id in 1..=3 {
            sqlx::query(
                "INSERT INTO albums (id, title, album_artist) VALUES (?1, 'Album ' || ?1, 'Artist');",
            )
            .bind(id)
            .execute(db.pool())
            .await
            .unwrap();
        }
        Self { dir, db }
    }

    fn path(&self, file: &str) -> PathBuf {
        self.dir.join("music").join(file)
    }

    /// Adds a row whose file exists. Returns its id.
    async fn add(&self, song: Song<'_>) -> i64 {
        let path = self.path(song.file);
        std::fs::write(&path, b"").unwrap();
        sqlx::query(
            "INSERT INTO tracks (path, title, artist, album_id, duration_ms, format, sample_rate,
                                 channels, bit_depth, file_size, modified_time)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 44100, 2, NULL, 1000, 0);",
        )
        .bind(path.display().to_string())
        .bind(song.title)
        .bind(song.artist)
        .bind(song.album)
        .bind(song.seconds * 1000)
        .bind(song.format)
        .execute(self.db.pool())
        .await
        .unwrap()
        .last_insert_rowid()
    }

    async fn merge(&self, songs: Vec<SongMerge>) -> DuplicateMergeSummary {
        let stop = AtomicBool::new(false);
        self.merge_until(songs, &stop, |_| {}).await
    }

    async fn merge_until(
        &self,
        songs: Vec<SongMerge>,
        stop: &AtomicBool,
        progress: impl Fn(RefreshProgress),
    ) -> DuplicateMergeSummary {
        let backup = self.dir.join("backup.db");
        merge_duplicates(
            &self.db,
            &[self.dir.join("music")],
            songs,
            &backup,
            stop,
            progress,
        )
        .await
        .unwrap()
    }

    fn has_backup(&self) -> bool {
        self.dir.join("backup.db").exists()
    }

    async fn ids(&self) -> Vec<i64> {
        sqlx::query_scalar("SELECT id FROM tracks ORDER BY id;")
            .fetch_all(self.db.pool())
            .await
            .unwrap()
    }

    /// `(kind, file ids with the best one first)` of every song found.
    async fn found(&self) -> Vec<(DuplicateKind, Vec<i64>)> {
        find_duplicates(&self.db)
            .await
            .unwrap()
            .into_iter()
            .map(|group| (group.kind, group.files.iter().map(|f| f.id).collect()))
            .collect()
    }
}

fn song_merge(keeper_id: i64, dup_ids: &[i64]) -> SongMerge {
    SongMerge {
        keeper_id,
        dup_ids: dup_ids.to_vec(),
    }
}

#[tokio::test]
async fn songs_are_found_with_their_best_file_first() {
    let lib = Library::new("found").await;
    let mp3 = lib
        .add(Song {
            file: "a.mp3",
            format: "MP3",
            ..SONG
        })
        .await;
    let flac = lib
        .add(Song {
            title: " SONG",
            ..SONG
        })
        .await;
    let first = lib
        .add(Song {
            file: "b1.mp3",
            title: "B",
            format: "MP3",
            ..SONG
        })
        .await;
    let second = lib
        .add(Song {
            file: "b2.mp3",
            title: "B",
            format: "MP3",
            ..SONG
        })
        .await;
    let studio = lib
        .add(Song {
            file: "c1.flac",
            title: "C",
            ..SONG
        })
        .await;
    let live = lib
        .add(Song {
            file: "c2.flac",
            title: "C",
            album: 2,
            seconds: 300,
            ..SONG
        })
        .await;
    lib.add(Song {
        file: "d.flac",
        title: "D",
        ..SONG
    })
    .await;
    // Nothing but a number in common.
    for (file, album) in [("u1.mp3", 1), ("u2.mp3", 2)] {
        let unknown = Song {
            file,
            title: "Track 1",
            artist: "Unknown Artist",
            album,
            ..SONG
        };
        lib.add(unknown).await;
    }

    assert_eq!(
        lib.found().await,
        [
            (DuplicateKind::Identical, vec![first, second]),
            (DuplicateKind::Uncertain, vec![studio, live]),
            (DuplicateKind::Versions, vec![flac, mp3]),
        ]
    );
}

#[tokio::test]
async fn merging_keeps_plays_and_playlists_and_a_scan_does_not_bring_the_copy_back() {
    let lib = Library::new("rescan").await;
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures");
    let music = lib.dir.join("music");
    for name in ["a/song.opus", "b/song.opus"] {
        std::fs::create_dir_all(music.join(name).parent().unwrap()).unwrap();
        std::fs::copy(fixture.join("test_sine_440hz.opus"), music.join(name)).unwrap();
    }
    let scanner = LibraryScanner::new(lib.dir.join("cache"));
    scanner.scan_paths(&[&music], &lib.db).await.unwrap();
    let ids = lib.ids().await;
    let (keeper, copy) = (ids[0], ids[1]);
    lib.db.set_track_rating(copy, 4).await.unwrap();
    let playlist = lib.db.create_playlist("Mix").await.unwrap();
    lib.db.add_track_to_playlist(playlist, copy).await.unwrap();

    let summary = lib.merge(vec![song_merge(keeper, &[copy])]).await;

    assert_eq!((summary.merged, summary.skipped), (vec![copy], vec![]));
    assert!(lib.has_backup());
    let listed = lib.db.get_playlist_tracks(playlist).await.unwrap();
    assert_eq!(listed[0].id, keeper);
    assert_eq!(listed[0].rating, Some(4));
    scanner.scan_paths(&[&music], &lib.db).await.unwrap();
    assert_eq!(lib.ids().await, [keeper]);
    assert!(music.join("a/song.opus").exists() && music.join("b/song.opus").exists());
}

#[tokio::test]
async fn songs_that_are_not_as_the_listener_saw_them_are_left_alone() {
    let lib = Library::new("skipped").await;
    let mut ids = Vec::new();
    for file in ["1.flac", "2.flac", "3.flac", "4.flac", "5.flac"] {
        ids.push(lib.add(Song { file, ..SONG }).await);
    }
    let other = lib
        .add(Song {
            file: "o.flac",
            title: "Other",
            ..SONG
        })
        .await;
    std::fs::remove_file(lib.path("3.flac")).unwrap();

    let summary = lib
        .merge(vec![
            song_merge(ids[0], &[ids[1]]),
            // The file to keep is gone.
            song_merge(ids[2], &[ids[3]]),
            // Already part of the first song.
            song_merge(ids[4], &[ids[0]]),
            // Another song, a row that is gone, nothing to merge.
            song_merge(other, &[9_999]),
        ])
        .await;
    assert_eq!(summary.merged, [ids[1]]);
    let mut skipped = summary.skipped;
    skipped.sort_unstable();
    assert_eq!(skipped, [ids[2], ids[4], other]);
    assert_eq!(lib.ids().await, [ids[0], ids[2], ids[3], ids[4], other]);

    let mixed = lib.merge(vec![song_merge(ids[0], &[other])]).await;
    assert_eq!((mixed.merged, mixed.skipped), (vec![], vec![ids[0]]));
}

#[tokio::test]
async fn a_request_without_a_valid_song_writes_no_backup() {
    let lib = Library::new("no_backup").await;
    let id = lib.add(SONG).await;
    let summary = lib
        .merge(vec![song_merge(id, &[]), song_merge(id, &[id])])
        .await;
    assert_eq!((summary.merged, summary.skipped), (vec![], vec![id, id]));
    assert!(!lib.has_backup());
}

#[tokio::test]
async fn the_analysis_of_another_recording_does_not_move() {
    let lib = Library::new("analysis").await;
    let keeper = lib.add(SONG).await;
    let live = lib
        .add(Song {
            file: "live.flac",
            album: 2,
            seconds: 300,
            ..SONG
        })
        .await;
    let mp3 = lib
        .add(Song {
            file: "a.mp3",
            format: "MP3",
            ..SONG
        })
        .await;
    sqlx::query("UPDATE tracks SET bpm = CASE id WHEN ?1 THEN 90 ELSE 120 END WHERE id != ?2;")
        .bind(live)
        .bind(keeper)
        .execute(lib.db.pool())
        .await
        .unwrap();
    lib.merge(vec![song_merge(keeper, &[live])]).await;
    let bpm = || async {
        let kept = lib.db.get_track_by_id(keeper).await.unwrap().unwrap();
        kept.bpm
    };
    assert_eq!(bpm().await, None);
    std::fs::remove_file(lib.dir.join("backup.db")).unwrap();
    lib.merge(vec![song_merge(keeper, &[mp3])]).await;
    assert_eq!(bpm().await, Some(120.0));
}

/// `songs` songs with two identical files each.
async fn many(lib: &Library, songs: i64) -> Vec<SongMerge> {
    let music = lib.dir.join("music");
    for song in 1..=songs {
        for copy in 1..=2 {
            std::fs::write(music.join(format!("{song}-{copy}.flac")), b"").unwrap();
        }
    }
    sqlx::query(
        "INSERT INTO tracks (path, title, artist, album_id, duration_ms, format, sample_rate,
                             channels, bit_depth, file_size, modified_time, play_count)
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1),
                        c(j) AS (VALUES (1), (2))
         SELECT ?2 || i || '-' || j || '.flac', 'Song ' || i, 'Artist ' || (i % 300), 1, 200000,
                'FLAC', 44100, 2, 16, 1000, 0, j
         FROM n, c;",
    )
    .bind(songs)
    .bind(format!("{}{}", music.display(), std::path::MAIN_SEPARATOR))
    .execute(lib.db.pool())
    .await
    .unwrap();
    let groups = find_duplicates(&lib.db).await.unwrap();
    assert_eq!(groups.len() as i64, songs);
    groups
        .iter()
        .map(|group| song_merge(group.files[0].id, &[group.files[1].id]))
        .collect()
}

#[tokio::test]
async fn thousands_of_songs_are_merged_at_once() {
    let lib = Library::new("many").await;
    let songs = many(&lib, 5_000).await;
    let summary = lib.merge(songs).await;
    assert_eq!((summary.merged.len(), summary.skipped.len()), (5_000, 0));
    assert!(lib.found().await.is_empty());
    let plays: i64 = sqlx::query_scalar("SELECT SUM(play_count) FROM tracks;")
        .fetch_one(lib.db.pool())
        .await
        .unwrap();
    assert_eq!(plays, 15_000, "no play is lost");
}

#[tokio::test]
async fn a_stop_keeps_what_is_merged() {
    let lib = Library::new("stop").await;
    let songs = many(&lib, 250).await;
    let stop = AtomicBool::new(false);
    let summary = lib
        .merge_until(songs, &stop, |p| {
            if p.phase == RefreshPhase::MergingDuplicates && p.processed == 100 {
                stop.store(true, Ordering::Release);
            }
        })
        .await;
    assert!(summary.cancelled);
    assert_eq!(summary.merged.len(), 200);
    assert_eq!(lib.found().await.len(), 50);
}
