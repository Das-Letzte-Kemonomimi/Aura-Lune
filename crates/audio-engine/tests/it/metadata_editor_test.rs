use audio_engine::{TrackMetadataFullDto, read_track_metadata, write_track_metadata};
use lofty::config::WriteOptions;
use lofty::file::TaggedFileExt;
use lofty::tag::{ItemKey, ItemValue, Tag, TagExt, TagItem, TagType};
use std::fs;
use std::path::{Path, PathBuf};

#[test]
fn test_metadata_editor_roundtrip_and_edge_cases() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = manifest_dir.parent().unwrap().parent().unwrap();
    let src_opus = root.join("tests/fixtures/test_sine_440hz.opus");

    assert!(src_opus.exists(), "Source opus fixture must exist");

    // Copy to temporary location so we never modify the fixture
    let temp_dir = std::env::temp_dir().join("auralune_metadata_test");
    let _ = fs::create_dir_all(&temp_dir);
    let temp_opus = temp_dir.join("test_metadata_roundtrip.opus");
    fs::copy(&src_opus, &temp_opus).expect("copy fixture to temp");

    let temp_path_str = temp_opus.to_str().unwrap();

    // 1. Initial read
    let _initial_meta = read_track_metadata(temp_path_str).expect("read initial metadata");

    // 2. Write full metadata with Polish accents and all optional fields
    let new_meta = TrackMetadataFullDto {
        title: "Księżycowy Nokturn".to_string(),
        artist: "Stanisław Moniuszko".to_string(),
        album: Some("Pieśni i Tańce".to_string()),
        album_artist: Some("Stanisław Moniuszko".to_string()),
        year: Some(2026),
        genre: Some("Classical".to_string()),
        composer: Some("Stanisław Moniuszko".to_string()),
        track_no: Some(7),
        track_total: Some(12),
        disc_no: Some(1),
        disc_total: Some(2),
        comment: Some("Mastered with Auralune Engine".to_string()),
    };

    write_track_metadata(temp_path_str, &new_meta).expect("write metadata to opus");

    // 3. Read back and verify exact round-trip match
    let read_back = read_track_metadata(temp_path_str).expect("read back written metadata");
    assert_eq!(read_back.title, "Księżycowy Nokturn");
    assert_eq!(read_back.artist, "Stanisław Moniuszko");
    assert_eq!(read_back.album.as_deref(), Some("Pieśni i Tańce"));
    assert_eq!(read_back.year, Some(2026));
    assert_eq!(read_back.genre.as_deref(), Some("Classical"));
    assert_eq!(read_back.composer.as_deref(), Some("Stanisław Moniuszko"));
    assert_eq!(read_back.track_no, Some(7));
    assert_eq!(
        read_back.comment.as_deref(),
        Some("Mastered with Auralune Engine")
    );

    // 4. Test error handling for non-existent file
    let err_nonexistent = read_track_metadata("/invalid/path/does_not_exist.flac");
    assert!(
        err_nonexistent.is_err(),
        "Should return error for missing file"
    );

    // 5. Test error handling for 0-byte corrupt file
    let corrupt_file = temp_dir.join("corrupt_zero_bytes.mp3");
    fs::write(&corrupt_file, b"").expect("write zero byte file");
    let err_corrupt = read_track_metadata(corrupt_file.to_str().unwrap());
    assert!(err_corrupt.is_err(), "Should return error for 0-byte file");

    // Clean up
    let _ = fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_metadata_editor_keeps_and_splits_multiple_genres() {
    use lofty::file::TaggedFileExt;
    use lofty::probe::Probe;
    use lofty::tag::ItemKey;

    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf();
    let temp_dir = std::env::temp_dir().join("auralune_metadata_genres_test");
    let _ = fs::create_dir_all(&temp_dir);
    let file = temp_dir.join("genres.opus");
    fs::copy(root.join("tests/fixtures/test_sine_440hz.opus"), &file).expect("copy fixture");
    let path = file.to_str().unwrap();

    let genre_fields = || -> Vec<String> {
        let tagged = Probe::open(path).unwrap().read().unwrap();
        let tag = tagged.primary_tag().unwrap();
        tag.get_strings(ItemKey::Genre)
            .map(str::to_string)
            .collect()
    };

    let mut meta = TrackMetadataFullDto {
        title: "Song".to_string(),
        artist: "Artist".to_string(),
        genre: Some("アニメ; J-Pop".to_string()),
        ..TrackMetadataFullDto::default()
    };
    write_track_metadata(path, &meta).expect("write two genres");
    assert_eq!(genre_fields(), ["アニメ", "J-Pop"]);

    // Editing another tag keeps both genres.
    meta = read_track_metadata(path).expect("read back");
    assert_eq!(meta.genre.as_deref(), Some("アニメ; J-Pop"));
    meta.title = "Renamed".to_string();
    write_track_metadata(path, &meta).expect("rename");
    assert_eq!(genre_fields(), ["アニメ", "J-Pop"]);

    meta.genre = None;
    write_track_metadata(path, &meta).expect("clear genre");
    assert!(genre_fields().is_empty());

    // Composers follow the same rules: one field per name, cleared when emptied.
    meta.composer = Some("梶浦由記; Hiroyuki Sawano".to_string());
    write_track_metadata(path, &meta).expect("write two composers");
    assert_eq!(
        read_track_metadata(path).unwrap().composer.as_deref(),
        Some("梶浦由記; Hiroyuki Sawano")
    );
    meta.composer = None;
    write_track_metadata(path, &meta).expect("clear composer");
    assert_eq!(read_track_metadata(path).unwrap().composer, None);

    let _ = fs::remove_dir_all(&temp_dir);
}

/// Stands for a file that is built here, because the repository has no AIFF fixture.
const BUILT_AIFF: &str = "built.aiff";

/// A tenth of a second of silence: 16-bit mono at 44.1 kHz, with no tag.
fn silent_aiff() -> Vec<u8> {
    const FRAMES: u32 = 4410;
    let mut common = Vec::new();
    common.extend(1u16.to_be_bytes());
    common.extend(FRAMES.to_be_bytes());
    common.extend(16u16.to_be_bytes());
    // 44100 as an 80-bit float.
    common.extend([0x40, 0x0E, 0xAC, 0x44, 0, 0, 0, 0, 0, 0]);
    // The sound starts with two empty fields: offset and block size.
    let sound = vec![0; 8 + FRAMES as usize * 2];

    let mut chunks = b"AIFF".to_vec();
    for (id, content) in [(b"COMM", common), (b"SSND", sound)] {
        chunks.extend(id);
        chunks.extend((content.len() as u32).to_be_bytes());
        chunks.extend(content);
    }
    let mut file = b"FORM".to_vec();
    file.extend((chunks.len() as u32).to_be_bytes());
    file.extend(chunks);
    file
}

/// A private copy of a fixture that holds one tag of the given kind with only a title, deleted at the end.
struct TaggedCopy(PathBuf);

impl TaggedCopy {
    fn new(test: &str, fixture: &str, kind: TagType) -> Self {
        let name = Path::new(fixture).file_name().unwrap().to_str().unwrap();
        let path = std::env::temp_dir().join(format!(
            "auralune_year_{test}_{}_{kind:?}_{name}",
            std::process::id()
        ));
        if fixture == BUILT_AIFF {
            fs::write(&path, silent_aiff()).unwrap();
        } else {
            fs::copy(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../../tests/fixtures")
                    .join(fixture),
                &path,
            )
            .unwrap();
        }
        let present: Vec<TagType> = lofty::read_from_path(&path)
            .unwrap()
            .tags()
            .iter()
            .map(Tag::tag_type)
            .collect();
        for other in present {
            other
                .remove_from_path(&path, WriteOptions::default())
                .unwrap();
        }
        let copy = Self(path);
        copy.set_fields(kind, &[]);
        copy
    }

    fn path(&self) -> &str {
        self.0.to_str().unwrap()
    }

    /// Replaces everything but the title, as another program would have written it.
    fn set_fields(&self, kind: TagType, fields: &[(ItemKey, &str)]) {
        let mut tag = Tag::new(kind);
        tag.insert_text(ItemKey::TrackTitle, "Song".to_string());
        for (key, text) in fields {
            assert!(tag.insert_text(*key, (*text).to_string()), "{kind:?}");
        }
        tag.save_to_path(&self.0, WriteOptions::default()).unwrap();
    }

    /// The date fields that are really in the file, in the order they are looked up.
    fn dates(&self) -> [Option<String>; 3] {
        let file = lofty::read_from_path(&self.0).unwrap();
        let tag = file.primary_tag().or_else(|| file.first_tag()).unwrap();
        [
            ItemKey::RecordingDate,
            ItemKey::Year,
            ItemKey::OriginalReleaseDate,
        ]
        .map(|key| tag.get_string(key).map(str::to_string))
    }

    fn year(&self) -> Option<u32> {
        read_track_metadata(self.path()).unwrap().year
    }

    fn save_year(&self, year: Option<u32>) {
        let mut meta = read_track_metadata(self.path()).unwrap();
        meta.year = year;
        write_track_metadata(self.path(), &meta).unwrap();
    }
}

impl Drop for TaggedCopy {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Every kind of tag that a fixture of the repository can carry. An APE tag is tested in an MP3:
/// there is no Monkey's Audio, WavPack or Musepack fixture.
const TAGGED_FORMATS: [(&str, TagType); 9] = [
    ("tagged/tone.flac", TagType::VorbisComments),
    ("tagged/tone.opus", TagType::VorbisComments),
    ("tagged/tone.mp3", TagType::Id3v2),
    ("tagged/tone.mp3", TagType::Id3v1),
    ("tagged/tone.mp3", TagType::Ape),
    ("tagged/tone.m4a", TagType::Mp4Ilst),
    ("test_sine_440hz.wav", TagType::RiffInfo),
    ("test_sine_440hz.wav", TagType::Id3v2),
    (BUILT_AIFF, TagType::Id3v2),
];

#[test]
fn an_edited_year_reaches_every_format() {
    // The text chunks of an AIFF have no field for a date, so they are not in the shared list.
    let native_aiff = (BUILT_AIFF, TagType::AiffText);
    for (fixture, kind) in TAGGED_FORMATS.into_iter().chain([native_aiff]) {
        let file = TaggedCopy::new("reaches", fixture, kind);
        assert_eq!(file.year(), None, "{fixture} {kind:?}");

        file.save_year(Some(2019));
        assert_eq!(file.year(), Some(2019), "{fixture} {kind:?}");

        file.save_year(Some(1875));
        assert_eq!(file.year(), Some(1875), "{fixture} {kind:?}");

        file.save_year(None);
        assert_eq!(file.year(), None, "{fixture} {kind:?}");
    }
}

#[test]
fn an_edited_aiff_with_only_text_chunks_keeps_what_they_hold() {
    let file = TaggedCopy::new("aiff_chunks", BUILT_AIFF, TagType::AiffText);
    let mut chunks = Tag::new(TagType::AiffText);
    for (key, text) in [
        (ItemKey::TrackTitle, "Song"),
        (ItemKey::TrackArtist, "Artist"),
        (ItemKey::CopyrightMessage, "1999 Label"),
        (ItemKey::Comment, "First note"),
        (ItemKey::Comment, "Second note"),
    ] {
        assert!(chunks.push(TagItem::new(key, ItemValue::Text(text.to_string()))));
    }
    chunks
        .save_to_path(&file.0, WriteOptions::default())
        .unwrap();

    let mut edited = read_track_metadata(file.path()).unwrap();
    edited.title = "Renamed".to_string();
    edited.album = Some("Album".to_string());
    edited.genre = Some("Jazz; Blues".to_string());
    edited.year = Some(2021);
    edited.track_no = Some(3);
    write_track_metadata(file.path(), &edited).unwrap();

    assert_eq!(read_track_metadata(file.path()).unwrap(), edited);

    let saved = lofty::read_from_path(&file.0).unwrap();
    let id3 = saved.primary_tag().unwrap();
    assert_eq!(
        id3.get_string(ItemKey::CopyrightMessage),
        Some("1999 Label")
    );
    // Programs that read only the text chunks see the new title and lose nothing.
    let chunks = saved.tag(TagType::AiffText).unwrap();
    assert_eq!(chunks.get_string(ItemKey::TrackTitle), Some("Renamed"));
    assert_eq!(chunks.get_string(ItemKey::TrackArtist), Some("Artist"));
    assert!(
        chunks
            .get_strings(ItemKey::Comment)
            .eq(["First note", "Second note"])
    );
}

/// Some programs put an ID3v2 tag in front of a FLAC. lofty reads it but cannot write it there.
#[test]
fn an_edited_flac_with_only_an_id3v2_tag_keeps_what_it_holds() {
    let kind = TagType::VorbisComments;
    let file = TaggedCopy::new("flac_id3", "tagged/tone.flac", kind);
    kind.remove_from_path(&file.0, WriteOptions::default())
        .unwrap();
    let mut id3 = Tag::new(TagType::Id3v2);
    id3.insert_text(ItemKey::TrackTitle, "Song".to_string());
    id3.insert_text(ItemKey::Isrc, "PLA001900001".to_string());
    let mut bytes = Vec::new();
    id3.dump_to(&mut bytes, WriteOptions::default()).unwrap();
    bytes.extend(fs::read(&file.0).unwrap());
    fs::write(&file.0, bytes).unwrap();
    let before = lofty::read_from_path(&file.0).unwrap();
    assert!(before.primary_tag().is_none());

    file.save_year(Some(2020));

    let saved = read_track_metadata(file.path()).unwrap();
    assert_eq!((saved.title.as_str(), saved.year), ("Song", Some(2020)));
    let after = lofty::read_from_path(&file.0).unwrap();
    let vorbis = after.primary_tag().unwrap();
    assert_eq!(vorbis.get_string(ItemKey::Isrc), Some("PLA001900001"));
}

#[test]
fn an_edited_year_replaces_an_old_full_date() {
    for (fixture, kind) in [
        ("tagged/tone.flac", TagType::VorbisComments),
        ("tagged/tone.mp3", TagType::Id3v2),
        ("tagged/tone.m4a", TagType::Mp4Ilst),
        ("test_sine_440hz.wav", TagType::RiffInfo),
    ] {
        let file = TaggedCopy::new("replaces", fixture, kind);
        file.set_fields(kind, &[(ItemKey::RecordingDate, "2019-05-03")]);

        file.save_year(Some(2020));

        assert_eq!(
            file.dates(),
            [Some("2020".to_string()), None, None],
            "{fixture}"
        );
    }

    // A file with both fields must not keep the old bare year next to the new date.
    let kind = TagType::VorbisComments;
    let file = TaggedCopy::new("replaces_both", "tagged/tone.flac", kind);
    file.set_fields(
        kind,
        &[
            (ItemKey::RecordingDate, "2019-05-03"),
            (ItemKey::Year, "2019"),
            (ItemKey::OriginalReleaseDate, "1975-10-31"),
        ],
    );
    file.save_year(Some(2020));
    assert_eq!(
        file.dates(),
        [
            Some("2020".to_string()),
            None,
            Some("1975-10-31".to_string())
        ]
    );
}

#[test]
fn a_cleared_year_stays_cleared() {
    for (fixture, kind) in [
        ("tagged/tone.flac", TagType::VorbisComments),
        ("tagged/tone.mp3", TagType::Id3v2),
        ("tagged/tone.m4a", TagType::Mp4Ilst),
    ] {
        let file = TaggedCopy::new("cleared", fixture, kind);
        file.set_fields(
            kind,
            &[
                (ItemKey::RecordingDate, "2019-05-03"),
                (ItemKey::OriginalReleaseDate, "1975-10-31"),
            ],
        );

        file.save_year(None);

        assert_eq!(file.year(), None, "{fixture}");
        assert_eq!(file.dates(), [None, None, None], "{fixture}");
    }

    let kind = TagType::VorbisComments;
    let file = TaggedCopy::new("cleared_bare", "tagged/tone.flac", kind);
    file.set_fields(kind, &[(ItemKey::Year, "2019")]);
    file.save_year(None);
    assert_eq!(file.dates(), [None, None, None]);
}

#[test]
fn a_title_edit_keeps_the_date_in_every_format() {
    for (fixture, kind) in TAGGED_FORMATS {
        // An ID3v1 tag has room for the year only.
        let date = if kind == TagType::Id3v1 {
            "2019"
        } else {
            "2019-05-03"
        };
        let file = TaggedCopy::new("title", fixture, kind);
        file.set_fields(kind, &[(ItemKey::RecordingDate, date)]);
        let before = file.dates();
        assert!(before.contains(&Some(date.to_string())), "{before:?}");

        let mut meta = read_track_metadata(file.path()).unwrap();
        assert_eq!(meta.year, Some(2019), "{fixture} {kind:?}");
        meta.title = "Renamed".to_string();
        write_track_metadata(file.path(), &meta).unwrap();

        assert_eq!(file.dates(), before, "{fixture} {kind:?}");
    }
}
