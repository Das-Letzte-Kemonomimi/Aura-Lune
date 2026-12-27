//! Changing the title in the tag editor must leave everything else in the file as it was: custom
//! fields, several artists, the rating and the cover. The raw fields of each format are compared,
//! because the editor itself does not show most of them.

use audio_engine::{read_track_metadata, write_track_metadata};
use lofty::TextEncoding;
use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::AudioFile;
use lofty::flac::FlacFile;
use lofty::id3::v2::{
    ExtendedTextFrame, Frame, FrameId, Id3v2Tag, PopularimeterFrame, TimestampFrame,
};
use lofty::mp4::{Atom, AtomData, AtomIdent, Ilst, Mp4File};
use lofty::mpeg::MpegFile;
use lofty::ogg::tag::VorbisComments;
use lofty::ogg::{OggPictureStorage, OpusFile};
use lofty::picture::{Picture, PictureType};
use lofty::tag::TagExt;
use std::borrow::Cow;
use std::fs::{self, File};
use std::path::{Path, PathBuf};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/tagged")
        .join(name)
}

/// A private copy of a fixture, deleted at the end.
struct TempCopy(PathBuf);

impl TempCopy {
    fn of(name: &str) -> Self {
        Self::named("keep", name)
    }

    /// Tests that share a fixture run at the same time under `cargo test`, so each names its copy.
    fn named(test: &str, name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("auralune_{test}_{}_{name}", std::process::id()));
        fs::copy(fixture(name), &path).unwrap();
        Self(path)
    }

    fn open(&self) -> File {
        File::open(&self.0).unwrap()
    }

    /// What the app does when the user changes only the title.
    fn rename_title(&self) {
        let path = self.0.to_str().unwrap();
        let mut meta = read_track_metadata(path).unwrap();
        assert_eq!(meta.title, "Old");
        meta.title = "New".to_string();
        write_track_metadata(path, &meta).unwrap();
        assert_eq!(read_track_metadata(path).unwrap().title, "New");
    }
}

impl Drop for TempCopy {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn cover() -> Picture {
    let mut picture = Picture::from_reader(&mut File::open(fixture("cover.png")).unwrap()).unwrap();
    picture.set_pic_type(PictureType::CoverFront);
    picture
}

/// Fields other than the edited title. `ENCODER` names the program that wrote the file last.
fn other_comments(tag: &VorbisComments) -> Vec<String> {
    let mut fields: Vec<String> = tag
        .items()
        .filter(|(key, _)| !["TITLE", "ENCODER"].contains(&key.to_ascii_uppercase().as_str()))
        .map(|(key, value)| format!("{}={value}", key.to_ascii_uppercase()))
        .collect();
    fields.sort();
    fields
}

fn add_comments(tag: &mut VorbisComments) {
    tag.push("ARTIST".into(), "Second".into());
    tag.push("RATING".into(), "80".into());
    tag.push("REPLAYGAIN_TRACK_GAIN".into(), "-6.50 dB".into());
}

#[test]
fn flac_keeps_every_other_field() {
    let file = TempCopy::of("tone.flac");
    let read = || FlacFile::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut flac = read();
    add_comments(flac.vorbis_comments_mut().unwrap());
    flac.insert_picture(cover(), None).unwrap();
    flac.save_to_path(&file.0, WriteOptions::default()).unwrap();
    let before = other_comments(read().vorbis_comments().unwrap());
    assert!(before.contains(&"MOOD=calm".to_string()), "{before:?}");
    assert!(before.contains(&"ARTIST=Second".to_string()));

    file.rename_title();

    let after = read();
    assert_eq!(other_comments(after.vorbis_comments().unwrap()), before);
    assert_eq!(after.pictures().len(), 1);
    assert_eq!(after.pictures()[0].0.data(), cover().data());
}

#[test]
fn opus_keeps_every_other_field() {
    let file = TempCopy::of("tone.opus");
    let read = || OpusFile::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut opus = read();
    add_comments(opus.vorbis_comments_mut());
    opus.vorbis_comments_mut()
        .insert_picture(cover(), None)
        .unwrap();
    opus.save_to_path(&file.0, WriteOptions::default()).unwrap();
    let before = other_comments(read().vorbis_comments());
    assert!(before.contains(&"MOOD=calm".to_string()), "{before:?}");

    file.rename_title();

    let after = read();
    assert_eq!(other_comments(after.vorbis_comments()), before);
    assert_eq!(after.vorbis_comments().pictures().len(), 1);
}

fn other_frames(tag: &Id3v2Tag) -> Vec<String> {
    let mut frames: Vec<String> = tag
        .into_iter()
        .filter(|frame| !["TIT2", "TSSE"].contains(&frame.id().as_str()))
        .map(|frame| format!("{frame:?}"))
        .collect();
    frames.sort();
    frames
}

#[test]
fn mp3_keeps_every_other_frame() {
    let file = TempCopy::of("tone.mp3");
    let read = || MpegFile::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut mp3 = read();
    let tag = mp3.id3v2_mut().unwrap();
    tag.insert(Frame::Text(lofty::id3::v2::TextInformationFrame::new(
        FrameId::Valid(Cow::Borrowed("TPE1")),
        TextEncoding::UTF8,
        "First\0Second",
    )));
    tag.insert(Frame::UserText(ExtendedTextFrame::new(
        TextEncoding::UTF8,
        "REPLAYGAIN_TRACK_GAIN",
        "-6.50 dB",
    )));
    tag.insert(Frame::Popularimeter(PopularimeterFrame::new(
        "rating@example.org",
        196,
        7,
    )));
    tag.insert_picture(cover());
    mp3.save_to_path(&file.0, WriteOptions::default()).unwrap();
    let before = other_frames(read().id3v2().unwrap());
    assert!(before.iter().any(|f| f.contains("calm")), "{before:#?}");

    file.rename_title();

    assert_eq!(other_frames(read().id3v2().unwrap()), before);
}

/// One entry per value: lofty writes the values of one atom as several atoms.
fn other_atoms(tag: &Ilst) -> Vec<String> {
    let mut atoms: Vec<String> = tag
        .into_iter()
        .filter(|atom| atom.ident() != &AtomIdent::Fourcc(*b"\xa9nam"))
        .flat_map(|atom| {
            atom.data()
                .map(move |data| format!("{:?}={data:?}", atom.ident()))
        })
        .collect();
    atoms.sort();
    atoms
}

#[test]
fn m4a_keeps_every_other_atom() {
    let file = TempCopy::of("tone.m4a");
    let read = || Mp4File::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut m4a = read();
    let tag = m4a.ilst_mut().unwrap();
    tag.insert(Atom::new(
        AtomIdent::Freeform {
            mean: Cow::Borrowed("com.apple.iTunes"),
            name: Cow::Borrowed("MOOD"),
        },
        AtomData::UTF8("calm".to_string()),
    ));
    tag.replace_atom(
        Atom::from_collection(
            AtomIdent::Fourcc(*b"\xa9ART"),
            vec![
                AtomData::UTF8("First".to_string()),
                AtomData::UTF8("Second".to_string()),
            ],
        )
        .unwrap(),
    );
    tag.insert_picture(cover());
    tag.save_to_path(&file.0, WriteOptions::default()).unwrap();
    let before = other_atoms(read().ilst().unwrap());
    assert!(before.iter().any(|a| a.contains("calm")), "{before:#?}");

    file.rename_title();

    assert_eq!(other_atoms(read().ilst().unwrap()), before);
}

#[test]
fn an_edited_artist_replaces_all_of_them() {
    let file = TempCopy::named("artist", "tone.flac");
    let path = file.0.to_str().unwrap();
    let read = || FlacFile::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut flac = read();
    add_comments(flac.vorbis_comments_mut().unwrap());
    flac.save_to_path(&file.0, WriteOptions::default()).unwrap();

    let mut meta = read_track_metadata(path).unwrap();
    meta.artist = "Third".to_string();
    meta.album = None;
    write_track_metadata(path, &meta).unwrap();

    let after = read();
    let tag = after.vorbis_comments().unwrap();
    assert_eq!(tag.get_all("ARTIST").collect::<Vec<_>>(), ["Third"]);
    assert_eq!(tag.get("ALBUM"), None);
}

/// The listener's date has a day in it, but the editor shows only the year. Saving another field
/// must not cut the date down to that year.
#[test]
fn a_title_edit_keeps_the_full_date() {
    const DATE: &str = "2019-05-03";
    const ORIGINAL: &str = "1975-10-31";
    let shown_year = |file: &TempCopy| read_track_metadata(file.0.to_str().unwrap()).unwrap().year;

    let file = TempCopy::named("date", "tone.flac");
    let read = || FlacFile::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut flac = read();
    let tag = flac.vorbis_comments_mut().unwrap();
    tag.insert("DATE".into(), DATE.into());
    tag.insert("YEAR".into(), "2018".into());
    tag.insert("ORIGINALDATE".into(), ORIGINAL.into());
    flac.save_to_path(&file.0, WriteOptions::default()).unwrap();
    file.rename_title();
    assert_eq!(shown_year(&file), Some(2019));
    let after = read();
    let tag = after.vorbis_comments().unwrap();
    for (key, text) in [("DATE", DATE), ("YEAR", "2018"), ("ORIGINALDATE", ORIGINAL)] {
        assert_eq!(tag.get_all(key).collect::<Vec<_>>(), [text], "{key}");
    }

    let file = TempCopy::named("date", "tone.mp3");
    let read = || MpegFile::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let mut mp3 = read();
    let tag = mp3.id3v2_mut().unwrap();
    for (id, text) in [("TDRC", DATE), ("TDOR", ORIGINAL)] {
        let id = FrameId::Valid(Cow::Borrowed(id));
        // The fixture has a date already, and `insert` replaces only a frame with the same date.
        let _ = tag.remove(&id);
        tag.insert(Frame::Timestamp(TimestampFrame::new(
            id,
            TextEncoding::UTF8,
            text.parse().unwrap(),
        )));
    }
    mp3.save_to_path(&file.0, WriteOptions::default()).unwrap();
    let saved = read();
    let tag = saved.id3v2().unwrap();
    let dates = tag.into_iter().filter(|f| f.id().as_str() == "TDRC");
    assert_eq!(dates.count(), 1);
    let before = other_frames(tag);
    file.rename_title();
    assert_eq!(shown_year(&file), Some(2019));
    assert_eq!(other_frames(read().id3v2().unwrap()), before);
    let bytes = fs::read(&file.0).unwrap();
    for text in [DATE, ORIGINAL] {
        assert!(
            bytes
                .windows(text.len())
                .any(|part| part == text.as_bytes()),
            "{text}"
        );
    }

    let file = TempCopy::named("date", "tone.m4a");
    let read = || Mp4File::read_from(&mut file.open(), ParseOptions::new()).unwrap();
    let day = AtomIdent::Fourcc(*b"\xa9day");
    let mut m4a = read();
    let tag = m4a.ilst_mut().unwrap();
    tag.replace_atom(Atom::new(day.clone(), AtomData::UTF8(DATE.to_string())));
    tag.save_to_path(&file.0, WriteOptions::default()).unwrap();
    file.rename_title();
    assert_eq!(shown_year(&file), Some(2019));
    let after = read();
    let dates: Vec<_> = after.ilst().unwrap().get(&day).unwrap().data().collect();
    assert_eq!(dates, [&AtomData::UTF8(DATE.to_string())]);
}

/// Files in the folder of the copy that a tag edit left behind.
#[cfg(unix)]
fn staged_leftovers(dir: &Path) -> usize {
    fs::read_dir(dir)
        .unwrap()
        .flatten()
        .filter(|entry| domain::paths::is_tag_staging_file(&entry.path()))
        .count()
}

#[cfg(unix)]
fn own_folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune_{name}_{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[cfg(unix)]
fn change_title(path: &Path) {
    let path = path.to_str().unwrap();
    let mut meta = read_track_metadata(path).unwrap();
    meta.title = "New".to_string();
    write_track_metadata(path, &meta).unwrap();
    assert_eq!(read_track_metadata(path).unwrap().title, "New");
}

/// The song is replaced by a finished copy, never emptied and written again.
#[cfg(unix)]
#[test]
fn a_tag_edit_replaces_the_file_and_keeps_its_permissions_and_link() {
    use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};

    let dir = own_folder("tag_swap");
    for name in ["tone.m4a", "tone.opus", "tone.mp3", "tone.flac"] {
        let song = dir.join(name);
        fs::copy(fixture(name), &song).unwrap();
        fs::set_permissions(&song, fs::Permissions::from_mode(0o640)).unwrap();
        let link = dir.join(format!("link-{name}"));
        symlink(&song, &link).unwrap();
        // Open while the tags are saved: a reader keeps the whole old file.
        let old = File::open(&song).unwrap();
        let old_size = old.metadata().unwrap().len();

        change_title(&link);

        let new = fs::metadata(&song).unwrap();
        assert_ne!(new.ino(), old.metadata().unwrap().ino(), "{name}");
        assert_eq!(old.metadata().unwrap().len(), old_size, "{name}");
        assert_eq!(new.permissions().mode() & 0o777, 0o640, "{name}");
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink(), "{name}");
    }
    assert_eq!(staged_leftovers(&dir), 0);
    fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn a_tag_edit_reaches_every_hard_link_of_a_song() {
    let dir = own_folder("tag_hard_link");
    let (song, other) = (dir.join("a.m4a"), dir.join("b.m4a"));
    fs::copy(fixture("tone.m4a"), &song).unwrap();
    fs::hard_link(&song, &other).unwrap();

    change_title(&song);

    let title = read_track_metadata(other.to_str().unwrap()).unwrap().title;
    assert_eq!(title, "New");
    assert_eq!(staged_leftovers(&dir), 0);
    fs::remove_dir_all(&dir).unwrap();
}

/// Dolphin keeps its star rating there.
#[cfg(target_os = "linux")]
#[test]
fn a_tag_edit_keeps_the_extended_attributes() {
    let dir = own_folder("tag_xattr");
    let song = dir.join("a.m4a");
    fs::copy(fixture("tone.m4a"), &song).unwrap();
    if xattr::set(&song, "user.baloo.rating", b"8").is_err() {
        return; // This file system has none.
    }

    change_title(&song);

    let rating = xattr::get(&song, "user.baloo.rating").unwrap();
    assert_eq!(rating.as_deref(), Some(b"8".as_slice()));
    fs::remove_dir_all(&dir).unwrap();
}
