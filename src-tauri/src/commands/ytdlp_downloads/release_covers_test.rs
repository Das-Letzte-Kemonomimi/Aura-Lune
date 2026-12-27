use super::*;
use lofty::file::TaggedFileExt;
use lofty::tag::{Accessor, ItemKey};
use std::path::PathBuf;

const VIDEO: &str = "https://www.youtube.com/watch?v=m-bvW4pKT68";
const COVER: &str = "https://cdn.example/release/300x300bb.jpg";

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures")
}

fn picture() -> Vec<u8> {
    std::fs::read(fixtures().join("tagged/cover.png")).unwrap()
}

fn found(picture: Vec<u8>) -> Lookup {
    Lookup::Found {
        picture,
        thumbnail_url: COVER.to_string(),
    }
}

struct Songs {
    dir: PathBuf,
    db: Database,
    scanner: LibraryScanner,
    engine: Arc<AudioEngine>,
    discord_covers: RwLock<DiscordCoverCache>,
    cancel: AtomicBool,
}

impl Songs {
    async fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "auralune-release-covers-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("music")).unwrap();
        // Expand Windows 8.3 short paths (e.g. RUNNER~1) and strip `\\?\` so paths match what the
        // library scanner stores in SQLite.
        let dir = domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap());
        Self {
            db: Database::new_in_memory().await.unwrap(),
            scanner: LibraryScanner::new(dir.join("cache")),
            engine: Arc::new(AudioEngine::new().unwrap()),
            discord_covers: RwLock::default(),
            cancel: AtomicBool::new(false),
            dir,
        }
    }

    /// Adds a downloaded song to the library, as the download manager does.
    async fn add(&self, title: &str, album: Option<&str>, address: &str) -> PathBuf {
        self.add_by("Auralune", title, album, address).await
    }

    async fn add_by(
        &self,
        artist: &str,
        title: &str,
        album: Option<&str>,
        address: &str,
    ) -> PathBuf {
        let path = self.dir.join("music").join(format!("{title}.flac"));
        std::fs::copy(fixtures().join("tagged/tone.flac"), &path).unwrap();
        let mut file = lofty::read_from_path(&path).unwrap();
        let tag = file.primary_tag_mut().unwrap();
        tag.set_title(title.to_string());
        tag.set_artist(artist.to_string());
        tag.remove_key(ItemKey::AlbumTitle);
        tag.remove_key(ItemKey::AlbumArtist);
        if let Some(album) = album {
            tag.set_album(album.to_string());
        }
        lofty::file::AudioFile::save_to_path(&file, &path, lofty::config::WriteOptions::default())
            .unwrap();
        self.scanner.scan_paths(&[&path], &self.db).await.unwrap();
        let stored = [path.to_string_lossy().into_owned()];
        let marked = self
            .db
            .mark_tracks_source(&stored, "ytdlp", Some(address))
            .await;
        assert_eq!(marked.unwrap(), 1);
        path
    }

    async fn run(&self, look_up: impl Fn(&str) -> Lookup) -> ReleaseCoverSummary {
        let update = CoverUpdate {
            db: &self.db,
            scanner: &self.scanner,
            engine: &self.engine,
            discord_covers: &self.discord_covers,
            cancel: &self.cancel,
            pause: Duration::ZERO,
        };
        let songs = self.db.youtube_songs_without_album().await.unwrap();
        let answer = |song: TrackRecord| std::future::ready(look_up(&song.title));
        update.run(songs, answer, |_, _| {}, |_, _| {}).await
    }

    async fn saved_discord_cover(&self, title: &str) -> Option<String> {
        let key = crate::commands::playback::parse_discord_metadata_keys(title, "Auralune", "")
            .song_key();
        self.db.discord_cover_lookup(&key).await.unwrap().flatten()
    }
}

impl Drop for Songs {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[tokio::test]
async fn only_the_picture_changes_and_a_second_run_writes_nothing() {
    let songs = Songs::new("twice").await;
    let path = songs.add("Song", None, VIDEO).await;

    let first = songs.run(|_| found(picture())).await;

    let expected = ReleaseCoverSummary {
        checked: 1,
        updated: 1,
        ..ReleaseCoverSummary::default()
    };
    assert_eq!(first, expected);
    let file = lofty::read_from_path(&path).unwrap();
    let tag = file.primary_tag().unwrap();
    assert_eq!(tag.title().as_deref(), Some("Song"));
    assert_eq!(tag.artist().as_deref(), Some("Auralune"));
    assert_eq!(tag.pictures().len(), 1);
    assert_eq!(tag.pictures()[0].data(), picture());
    assert_eq!(
        songs.saved_discord_cover("Song").await.as_deref(),
        Some(COVER)
    );

    let written = std::fs::read(&path).unwrap();
    let modified = std::fs::metadata(&path).unwrap().modified().unwrap();
    let second = songs.run(|_| found(picture())).await;

    assert_eq!((second.updated, second.unchanged), (0, 1));
    assert_eq!(std::fs::read(&path).unwrap(), written);
    assert_eq!(
        std::fs::metadata(&path).unwrap().modified().unwrap(),
        modified
    );
}

#[tokio::test]
async fn songs_without_an_album_stay_together() {
    let songs = Songs::new("grouping").await;
    songs.add_by("One Artist", "A", None, VIDEO).await;
    songs.add_by("Another Artist", "B", None, VIDEO).await;
    songs.db.reconcile_library().await.unwrap();
    assert_eq!(songs.db.list_albums().await.unwrap().len(), 1);

    let summary = songs.run(|_| found(picture())).await;

    assert_eq!(summary.updated, 2);
    assert_eq!(songs.db.list_albums().await.unwrap().len(), 1);
}

#[tokio::test]
async fn songs_of_real_albums_and_other_sites_are_left_alone() {
    let songs = Songs::new("others").await;
    let album = songs.add("On an album", Some("Real Album"), VIDEO).await;
    let site = songs
        .add("Elsewhere", None, "https://soundcloud.com/a/b")
        .await;
    let before = [&album, &site].map(|path| std::fs::read(path).unwrap());

    let summary = songs.run(|_| found(picture())).await;

    assert_eq!(summary, ReleaseCoverSummary::default());
    assert_eq!([&album, &site].map(|p| std::fs::read(p).unwrap()), before);
}

#[tokio::test]
async fn one_song_that_fails_does_not_stop_the_others() {
    let songs = Songs::new("fails").await;
    let gone = songs.add("A gone", None, VIDEO).await;
    songs.add("B no match", None, VIDEO).await;
    songs.add("C fine", None, VIDEO).await;
    std::fs::remove_file(gone).unwrap();

    let summary = songs
        .run(|title| match title {
            "B no match" => Lookup::NotFound,
            _ => found(picture()),
        })
        .await;

    let expected = ReleaseCoverSummary {
        checked: 3,
        updated: 1,
        not_found: 1,
        failed: 1,
        ..ReleaseCoverSummary::default()
    };
    assert_eq!(summary, expected);
    assert_eq!(songs.saved_discord_cover("A gone").await, None);
}

#[tokio::test]
async fn silent_stores_are_not_reported_as_no_match() {
    let songs = Songs::new("silent").await;
    for title in ["A", "B", "C", "D", "E"] {
        songs.add(title, None, VIDEO).await;
    }
    let asked = std::sync::atomic::AtomicUsize::new(0);

    let summary = songs
        .run(|_| {
            asked.fetch_add(1, Ordering::Relaxed);
            Lookup::Unanswered
        })
        .await;

    assert_eq!(asked.into_inner(), MAX_UNANSWERED_SONGS);
    assert_eq!((summary.checked, summary.not_found), (0, 0));
    assert_eq!(summary.unanswered, 5);
}

#[tokio::test]
async fn a_cancelled_job_keeps_what_it_did_and_stops() {
    let songs = Songs::new("cancel").await;
    songs.add("A", None, VIDEO).await;
    songs.add("B", None, VIDEO).await;

    let summary = songs
        .run(|title| {
            songs.cancel.store(title == "B", Ordering::Release);
            found(picture())
        })
        .await;

    assert!(summary.cancelled);
    assert_eq!((summary.checked, summary.updated), (1, 1));
    assert_eq!(songs.saved_discord_cover("B").await, None);
}
