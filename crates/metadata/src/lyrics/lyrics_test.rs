use super::cache::*;
use super::*;
use lofty::config::WriteOptions;
use lofty::tag::ItemKey;
use lofty::tag::{Tag, TagExt, TagType};
use std::fs;
use std::path::Path;
use std::time::Duration;

fn sample(marker: &str) -> CachedLyrics {
    CachedLyrics {
        lyrics: Some(LyricsDto {
            plain_lyrics: Some(marker.to_string()),
            source: "lrclib".to_string(),
            ..Default::default()
        }),
        cached_at: Instant::now(),
    }
}

#[test]
fn test_lyrics_lru_cache_eviction_and_touch() {
    let mut cache = LyricsLruCache::default();
    let now = Instant::now();

    for i in 0..LYRICS_CACHE_CAPACITY {
        let key = LyricsCacheKey::new("Artist", &format!("Track {i}"), None, Some(180.0));
        cache.insert(key, sample(&format!("lyrics-{i}")));
    }

    // Touch entry 0 so entry 1 becomes the least-recently-used key.
    let key0 = LyricsCacheKey::new("  artist ", "track 0", Some(""), Some(180.4));
    assert!(cache.get(&key0, now).unwrap().lyrics.is_some());

    // Inserting one more evicts entry 1 while retaining entry 0.
    let overflow = LyricsCacheKey::new("Artist", "Overflow", None, Some(200.0));
    cache.insert(overflow, sample("overflow"));

    let key1 = LyricsCacheKey::new("Artist", "Track 1", None, Some(180.0));
    assert!(cache.get(&key1, now).is_none());
    assert!(cache.get(&key0, now).is_some());
    assert_eq!(cache.entries.len(), LYRICS_CACHE_CAPACITY);
}

#[test]
fn test_lyrics_lru_cache_negative_ttl_expires_after_one_hour() {
    let mut cache = LyricsLruCache::default();
    let base = Instant::now();
    let key = LyricsCacheKey::new("Artist", "Missing", Some("Album"), Some(210.0));

    let no_lyrics = CachedLyrics {
        lyrics: None,
        cached_at: base,
    };
    cache.insert(key.clone(), no_lyrics.clone());

    // Within 1 h negative TTL -> cache hit returning None (no HTTP call needed).
    assert_eq!(
        cache.get(&key, base + Duration::from_secs(3599)),
        Some(no_lyrics)
    );

    // At/after 1 h TTL -> cache miss so caller retries LRCLIB.
    assert_eq!(cache.get(&key, base + Duration::from_secs(3600)), None);
}

/// A copy of an audio fixture in its own temp folder, removed on drop.
struct TrackFixture {
    dir: std::path::PathBuf,
    path: std::path::PathBuf,
}

impl TrackFixture {
    fn new(test: &str, fixture: &str) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-lyrics-{}-{test}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(fixture);
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures")
            .join(fixture);
        fs::copy(source, &path).unwrap();
        Self { dir, path }
    }

    fn tag(&self, tag_type: TagType, key: ItemKey, lyrics: &str) {
        let mut tag = Tag::new(tag_type);
        assert!(tag.insert_text(key, lyrics.to_string()));
        tag.save_to_path(&self.path, WriteOptions::default())
            .unwrap();
    }

    fn path(&self) -> &str {
        self.path.to_str().unwrap()
    }
}

impl Drop for TrackFixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn lrc_text_in_an_id3_unsynchronized_frame_is_synced() {
    let track = TrackFixture::new("id3", "test_sine_440hz.wav");
    track.tag(
        TagType::Id3v2,
        ItemKey::UnsyncLyrics,
        "[ar:Someone]\r\n[00:01.00] First\r\n[00:02.50] Second",
    );

    let lyrics = find_embedded_lyrics(track.path()).unwrap();

    assert!(lyrics.is_synced);
    assert_eq!(lyrics.source, "embedded");
    assert_eq!(lyrics.plain_lyrics, None);
    assert_eq!(
        lyrics.lines,
        vec![
            LyricLineDto {
                time_ms: 1000,
                text: "First".to_string(),
                ..Default::default()
            },
            LyricLineDto {
                time_ms: 2500,
                text: "Second".to_string(),
                ..Default::default()
            },
        ]
    );
}

#[test]
fn untimed_vorbis_lyrics_stay_plain_with_normalised_line_ends() {
    let track = TrackFixture::new("vorbis", "test_sine_440hz.opus");
    track.tag(
        TagType::VorbisComments,
        ItemKey::Lyrics,
        "\r\n[Chorus]\rFirst\r\nSecond\r\n",
    );

    let lyrics = find_embedded_lyrics(track.path()).unwrap();

    assert!(!lyrics.is_synced);
    assert!(lyrics.lines.is_empty());
    assert_eq!(
        lyrics.plain_lyrics.as_deref(),
        Some("[Chorus]\nFirst\nSecond")
    );
}

#[test]
fn a_track_without_lyrics_has_none() {
    let track = TrackFixture::new("none", "test_sine_440hz.wav");
    assert_eq!(find_local_lyrics(track.path()), None);
    assert_eq!(find_local_lyrics("/no/such/track.flac"), None);
}

#[tokio::test]
async fn the_lrc_file_wins_over_the_tags_and_both_win_over_the_network() {
    let track = TrackFixture::new("order", "test_sine_440hz.opus");
    track.tag(TagType::VorbisComments, ItemKey::Lyrics, "From the tags");
    let uri = reqwest::Url::from_file_path(&track.path)
        .expect("fixture path converts to file URL")
        .to_string();
    let fetch =
        || fetch_lyrics_online_or_local(Some(&uri), "No such title", "No such artist", None, None);

    assert_eq!(fetch().await.unwrap().source, "embedded");

    fs::write(track.path.with_extension("lrc"), "[00:03.00] From the file").unwrap();
    let lyrics = fetch().await.unwrap();
    assert_eq!(lyrics.source, "local_lrc");
    assert_eq!(lyrics.lines[0].text, "From the file");
}

#[test]
fn an_lrc_file_is_read_in_any_common_encoding() {
    let track = TrackFixture::new("encodings", "test_sine_440hz.wav");
    let text = "[00:01.00]白い狐が月を見ている\n[00:04.00]静かな夜にうたう\n";
    let first_line = || {
        let lyrics = find_local_lrc(track.path()).expect("lyrics");
        assert_eq!(lyrics.lines.len(), 2);
        lyrics.lines[0].text.clone()
    };
    let utf16: Vec<u8> = [0xFF, 0xFE]
        .into_iter()
        .chain(text.encode_utf16().flat_map(u16::to_le_bytes))
        .collect();
    let encoded = [
        text.as_bytes().to_vec(),
        format!("\u{feff}{text}").into_bytes(),
        utf16,
        encoding_rs::SHIFT_JIS.encode(text).0.into_owned(),
    ];

    for bytes in encoded {
        fs::write(track.path.with_extension("lrc"), bytes).unwrap();
        assert_eq!(first_line(), "白い狐が月を見ている");
    }

    let chinese = "[00:01.00]月亮照着安静的小河\n[00:04.00]我们慢慢走回家去\n";
    fs::write(
        track.path.with_extension("lrc"),
        encoding_rs::GB18030.encode(chinese).0,
    )
    .unwrap();
    assert_eq!(first_line(), "月亮照着安静的小河");
}
