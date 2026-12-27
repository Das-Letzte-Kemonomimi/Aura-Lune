use super::cache::DISCORD_COVER_CACHE_CAP;
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Notify;

const SINGLE: &str = "https://cdn.example/single/300x300bb.jpg";

fn store_response(request: &str) -> String {
    let body = if request.contains("country=JP") && request.contains("%E3%82%A2") {
        r#"{"results":[{"trackName":"アンチノミー","artistName":"amazarashi","collectionName":"アンチノミー - Single","trackTimeMillis":300500,"artworkUrl100":"https://cdn.example/single/100x100bb.jpg"}]}"#
    } else if request.contains("entity=album") && request.contains("amazarashi") {
        r#"{"results":[{"collectionName":"アンチノミー - Single","artistName":"amazarashi","artworkUrl100":"https://cdn.example/single/100x100bb.jpg"}]}"#
    } else if request.contains("/search?") {
        r#"{"results":[]}"#
    } else {
        r#"{"data":[]}"#
    };
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// A store whose song search romanises the title while the single keeps the original one.
async fn spawn_store() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let read = stream.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..read]).to_string();
                let _ = stream.write_all(store_response(&request).as_bytes()).await;
            });
        }
    });
    base_url
}

/// Like [`spawn_store`], but the first request waits: `asked` says that it came, `answer` lets
/// it through. With `answer_only`, requests that do not contain that text are cut off without
/// an answer, as when the network goes away.
async fn spawn_waiting_store(
    asked: Arc<Notify>,
    answer: Arc<Notify>,
    answer_only: Option<&'static str>,
) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    let waited = Arc::new(AtomicBool::new(false));
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                break;
            };
            let (asked, answer, waited) = (asked.clone(), answer.clone(), waited.clone());
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let read = stream.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..read]).to_string();
                if !waited.swap(true, Ordering::SeqCst) {
                    asked.notify_one();
                    answer.notified().await;
                }
                if answer_only.is_some_and(|wanted| !request.contains(wanted)) {
                    return;
                }
                let _ = stream.write_all(store_response(&request).as_bytes()).await;
            });
        }
    });
    base_url
}

struct Fixture {
    db: storage::Database,
    stores: metadata::CoverArtArchiveClient,
    cache: std::sync::RwLock<DiscordCoverCache>,
}

impl Fixture {
    async fn with_stores_at(base_url: &str, tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("auralune_test_discord_cover_{tag}"));
        Self {
            db: storage::Database::new_in_memory().await.unwrap(),
            stores: metadata::CoverArtArchiveClient::with_search_base_urls(dir, base_url, base_url),
            cache: Default::default(),
        }
    }

    fn sources(&self) -> CoverSources<'_> {
        CoverSources {
            db: &self.db,
            stores: &self.stores,
            mb: None,
            cache: &self.cache,
        }
    }

    /// A library track on an album filed under the franchise, not under its artist.
    async fn add_track(&self, album: &str, title: &str) -> (i64, i64) {
        let album_id = self
            .db
            .upsert_album(album, "NieR", None, None, None)
            .await
            .unwrap();
        let track = storage::TrackRecord {
            id: 0,
            path: format!("/music/{album}/{title}.flac"),
            title: title.to_string(),
            artist: "amazarashi".to_string(),
            album_artist: None,
            album_id: Some(album_id),
            disc_no: Some(1),
            track_no: Some(1),
            duration_ms: 300_000,
            format: "FLAC".to_string(),
            sample_rate: 44100,
            channels: 2,
            bit_depth: Some(16),
            file_size: 1,
            modified_time: 1,
            is_favorite: None,
            play_count: None,
            last_played_at: None,
            total_play_time_ms: None,
            bpm: None,
            initial_key: None,
            replaygain_track_gain: None,
            replaygain_track_peak: None,
            rating: None,
            added_at: None,
            genre: None,
            tag_version: None,
            album_artist_tag: None,
            is_compilation: None,
            audio_md5: None,
            year: None,
            composer: None,
            source: None,
            source_url: None,
            cover_hash: None,
        };
        (self.db.upsert_track(&track).await.unwrap(), album_id)
    }

    async fn saved_album_url(&self, album_id: i64) -> Option<String> {
        let album = self.db.get_album_by_id(album_id).await.unwrap().unwrap();
        album.remote_cover_url
    }
}

fn search(album: &str, title: &str, track_id: i64) -> CoverSearch {
    CoverSearch {
        title: title.to_string(),
        artist: "amazarashi".to_string(),
        album: album.to_string(),
        cache_key: format!("amazarashi---{}", album.to_lowercase()),
        track_id: Some(track_id),
        duration_ms: 300_000,
        is_youtube: false,
    }
}

/// A download without an album, as the player names it.
fn youtube_search(title: &str, track_id: i64) -> CoverSearch {
    let keys = parse_discord_metadata_keys(title, "amazarashi", "Unknown Album");
    assert!(keys.is_generic_album);
    CoverSearch {
        title: keys.effective_title,
        artist: keys.effective_artist,
        album: String::new(),
        cache_key: keys.cache_key,
        track_id: Some(track_id),
        duration_ms: 300_000,
        is_youtube: true,
    }
}

const ED_SINGLE: &str = "NieRAutomata Ver1.1a - アンチノミー  amazarashi - (ED)";

#[tokio::test]
async fn finds_the_cover_under_the_track_artist_and_saves_it_for_its_single() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "single").await;
    let (track_id, album_id) = fixture.add_track(ED_SINGLE, "アンチノミー").await;

    let found = find_discord_cover(
        fixture.sources(),
        &search(ED_SINGLE, "アンチノミー", track_id),
    )
    .await;

    assert_eq!(found.as_deref(), Some(SINGLE));
    assert_eq!(
        fixture.saved_album_url(album_id).await.as_deref(),
        Some(SINGLE)
    );
}

#[tokio::test]
async fn one_songs_cover_is_not_saved_as_a_compilations_cover() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "compilation").await;
    let (track_id, album_id) = fixture.add_track("Anime Endings", "アンチノミー").await;
    let wanted = search("Anime Endings", "アンチノミー", track_id);

    let found = find_discord_cover(fixture.sources(), &wanted).await;

    assert_eq!(found.as_deref(), Some(SINGLE));
    assert_eq!(fixture.saved_album_url(album_id).await, None);
    let saved = fixture
        .db
        .discord_cover_lookup(&wanted.song_key())
        .await
        .unwrap();
    assert_eq!(saved, Some(Some(SINGLE.to_string())));
}

#[tokio::test]
async fn nothing_found_is_remembered_across_restarts() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "miss").await;
    let (track_id, _) = fixture.add_track("Unheard Of", "No Such Song").await;
    let wanted = search("Unheard Of", "No Such Song", track_id);
    assert_eq!(find_discord_cover(fixture.sources(), &wanted).await, None);
    let requests = fixture.stores.answered_requests();

    // A restart: the memory cache is empty again.
    *fixture.cache.write_safe() = DiscordCoverCache::default();

    assert_eq!(find_discord_cover(fixture.sources(), &wanted).await, None);
    assert_eq!(fixture.stores.answered_requests(), requests);
}

#[tokio::test]
async fn being_offline_is_not_saved_as_nothing_found() {
    let closed = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let unreachable = format!("http://{}", closed.local_addr().unwrap());
    drop(closed);
    let fixture = Fixture::with_stores_at(&unreachable, "offline").await;
    let (track_id, _) = fixture.add_track("Unheard Of", "No Such Song").await;
    let wanted = search("Unheard Of", "No Such Song", track_id);

    assert_eq!(find_discord_cover(fixture.sources(), &wanted).await, None);

    let saved = fixture
        .db
        .discord_cover_lookup(&wanted.song_key())
        .await
        .unwrap();
    assert_eq!(saved, None);
}

#[tokio::test]
async fn simultaneous_lookups_ask_the_stores_once() {
    let base_url = spawn_store().await;
    let alone = Fixture::with_stores_at(&base_url, "alone").await;
    let (track_id, _) = alone.add_track("Anime Endings", "アンチノミー").await;
    find_discord_cover(
        alone.sources(),
        &search("Anime Endings", "アンチノミー", track_id),
    )
    .await;

    let together = Fixture::with_stores_at(&base_url, "together").await;
    let (track_id, _) = together.add_track("Anime Endings", "アンチノミー").await;
    let wanted = search("Anime Endings", "アンチノミー", track_id);
    let (first, second, third) = tokio::join!(
        find_discord_cover(together.sources(), &wanted),
        find_discord_cover(together.sources(), &wanted),
        find_discord_cover(together.sources(), &wanted),
    );

    assert_eq!(first.as_deref(), Some(SINGLE));
    assert_eq!(second, first);
    assert_eq!(third, first);
    assert_eq!(
        together.stores.answered_requests(),
        alone.stores.answered_requests()
    );
}

#[tokio::test]
async fn a_song_without_a_cover_does_not_hide_the_cover_of_the_next_one() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "neighbour").await;
    let (b_side, _) = fixture.add_track(ED_SINGLE, "心層廃棄物").await;
    let (title_track, _) = fixture.add_track(ED_SINGLE, "アンチノミー").await;

    let first =
        find_discord_cover(fixture.sources(), &search(ED_SINGLE, "心層廃棄物", b_side)).await;
    let second = find_discord_cover(
        fixture.sources(),
        &search(ED_SINGLE, "アンチノミー", title_track),
    )
    .await;

    assert_eq!(first, None);
    assert_eq!(second.as_deref(), Some(SINGLE));
}

#[tokio::test]
async fn one_songs_cover_is_not_shown_for_another_song_of_a_compilation() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "mixed").await;
    let (with_single, _) = fixture.add_track("Anime Endings", "アンチノミー").await;
    let (without, _) = fixture.add_track("Anime Endings", "No Such Song").await;
    find_discord_cover(
        fixture.sources(),
        &search("Anime Endings", "アンチノミー", with_single),
    )
    .await;

    let found = find_discord_cover(
        fixture.sources(),
        &search("Anime Endings", "No Such Song", without),
    )
    .await;

    assert_eq!(found, None);
}

#[tokio::test]
async fn a_cover_picked_during_the_search_is_kept() {
    const PICKED: &str = "https://example.com/picked.jpg";
    let (asked, answer) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    let store = spawn_waiting_store(asked.clone(), answer.clone(), None).await;
    let fixture = Fixture::with_stores_at(&store, "picked").await;
    let (track_id, album_id) = fixture.add_track(ED_SINGLE, "アンチノミー").await;
    let wanted = search(ED_SINGLE, "アンチノミー", track_id);

    let (found, ()) = tokio::join!(find_discord_cover(fixture.sources(), &wanted), async {
        asked.notified().await;
        fixture
            .db
            .set_album_remote_cover_url(album_id, Some(PICKED))
            .await
            .unwrap();
        answer.notify_one();
    });

    assert_eq!(found.as_deref(), Some(PICKED));
    assert_eq!(
        fixture.saved_album_url(album_id).await.as_deref(),
        Some(PICKED)
    );
    assert_eq!(
        fixture.cache.read_safe().get(&format!("album:{album_id}")),
        Some(PICKED)
    );
}

#[tokio::test]
async fn another_searchs_answers_do_not_make_an_offline_search_a_miss() {
    let (asked, answer) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    // Only the Japanese title, the start of which this is, gets an answer.
    let store = spawn_waiting_store(asked.clone(), answer.clone(), Some("%E3%82%A2")).await;
    let fixture = Fixture::with_stores_at(&store, "parallel").await;
    let (track_id, _) = fixture.add_track("Unheard Of", "No Such Song").await;
    let wanted = search("Unheard Of", "No Such Song", track_id);

    let (found, ()) = tokio::join!(find_discord_cover(fixture.sources(), &wanted), async {
        asked.notified().await;
        // A search of another part of the app, on the same client, is answered meanwhile.
        fixture
            .stores
            .find_song_cover("amazarashi", "アンチノミー")
            .await
            .unwrap();
        answer.notify_one();
    });

    assert_eq!(found, None);
    let saved = fixture
        .db
        .discord_cover_lookup(&wanted.song_key())
        .await
        .unwrap();
    assert_eq!(saved, None);
}

#[test]
fn misses_are_limited_and_the_newest_stay() {
    let mut cache = DiscordCoverCache::default();
    for i in 0..DISCORD_COVER_CACHE_CAP + 10 {
        cache.remember_miss(format!("artist---{i}"), None);
    }

    assert_eq!(cache.misses.len(), DISCORD_COVER_CACHE_CAP);
    assert!(cache.recently_missed(&format!("artist---{}", DISCORD_COVER_CACHE_CAP + 9)));
}

#[test]
fn changing_a_cover_drops_the_albums_entries_under_every_artist() {
    let mut cache = DiscordCoverCache::default();
    cache.insert_for_album(
        "amazarashi---single",
        Some(7),
        "https://example.com/old.jpg",
    );
    cache.remember_miss("guest---single".to_string(), Some(7));
    cache.insert_album_and_key(
        Some(8),
        "amazarashi---other",
        "https://example.com/other.jpg",
    );
    assert!(cache.key_belongs_to_album("amazarashi---single", 7));

    cache.remove_album_and_key(Some(7), "nier---single");

    assert_eq!(cache.get("amazarashi---single"), None);
    assert!(!cache.recently_missed("guest---single"));
    assert_eq!(
        cache.get("amazarashi---other"),
        Some("https://example.com/other.jpg")
    );
}

#[tokio::test]
async fn songs_from_youtube_without_an_album_share_no_cover() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "youtube").await;
    let title = "アンチノミー feat. 重音テト";
    let (known, shared) = fixture.add_track("Unknown Album", title).await;
    let (unknown, also_shared) = fixture.add_track("Unknown Album", "No Such Song").await;
    assert_eq!(shared, also_shared);

    let found = find_discord_cover(fixture.sources(), &youtube_search(title, known)).await;
    let other = youtube_search("No Such Song", unknown);
    let nothing = find_discord_cover(fixture.sources(), &other).await;

    assert_eq!(found.as_deref(), Some(SINGLE));
    assert_eq!(nothing, None);
    assert_eq!(fixture.saved_album_url(shared).await, None);
    let saved = fixture.db.discord_cover_lookup(&other.song_key()).await;
    assert_eq!(saved.unwrap(), Some(None));
}

#[tokio::test]
async fn the_cover_of_the_shared_album_row_is_not_shown() {
    let fixture = Fixture::with_stores_at(&spawn_store().await, "placeholder").await;
    let (track_id, album_id) = fixture.add_track("Unknown Album", "No Such Song").await;
    fixture
        .db
        .set_album_remote_cover_url(album_id, Some("https://example.com/other-song.jpg"))
        .await
        .unwrap();

    let wanted = youtube_search("No Such Song", track_id);
    assert_eq!(find_discord_cover(fixture.sources(), &wanted).await, None);
}

#[tokio::test]
async fn a_store_that_stays_silent_leaves_no_saved_miss() {
    let (asked, answer) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    answer.notify_one();
    let store = spawn_waiting_store(asked, answer, Some("/search/track")).await;
    let fixture = Fixture::with_stores_at(&store, "silent").await;
    let (track_id, _) = fixture.add_track("Unknown Album", "No Such Song").await;
    let wanted = youtube_search("No Such Song", track_id);

    assert_eq!(find_discord_cover(fixture.sources(), &wanted).await, None);

    assert!(fixture.stores.answered_requests() > 0);
    let saved = fixture.db.discord_cover_lookup(&wanted.song_key()).await;
    assert_eq!(saved.unwrap(), None);
}

#[tokio::test]
async fn a_download_is_known_by_the_address_it_came_from() {
    let fixture = Fixture::with_stores_at("http://127.0.0.1:9", "origin").await;
    let (track_id, _) = fixture.add_track("Unknown Album", "Song").await;
    let path = ["/music/Unknown Album/Song.flac".to_string()];
    let mark = |address: &'static str| fixture.db.mark_tracks_source(&path, "ytdlp", Some(address));

    mark("https://soundcloud.com/a/b").await.unwrap();
    assert_eq!(youtube::downloaded_video(&fixture.db, track_id).await, None);
    mark("https://www.youtube.com/watch?v=m-bvW4pKT68")
        .await
        .unwrap();
    assert_eq!(
        youtube::downloaded_video(&fixture.db, track_id)
            .await
            .as_deref(),
        Some("m-bvW4pKT68")
    );
}

#[tokio::test]
async fn a_cover_put_into_a_file_during_a_search_is_kept() {
    let (asked, answer) = (Arc::new(Notify::new()), Arc::new(Notify::new()));
    let store = spawn_waiting_store(asked.clone(), answer.clone(), None).await;
    let fixture = Fixture::with_stores_at(&store, "embedded").await;
    let title = "No Such Song In A Race";
    let (track_id, _) = fixture.add_track("Unknown Album", title).await;
    let wanted = youtube_search(title, track_id);
    let url = "https://example.com/embedded.jpg";

    let search = find_discord_cover(fixture.sources(), &wanted);
    let embed = async {
        asked.notified().await;
        let remember = remember_song_cover(&fixture.db, &fixture.cache, title, "amazarashi", url);
        tokio::join!(remember, async { answer.notify_one() });
    };
    tokio::join!(search, embed);

    assert_eq!(
        find_discord_cover(fixture.sources(), &wanted)
            .await
            .as_deref(),
        Some(url)
    );
    let saved = fixture.db.discord_cover_lookup(&wanted.song_key()).await;
    assert_eq!(saved.unwrap().flatten().as_deref(), Some(url));
}
