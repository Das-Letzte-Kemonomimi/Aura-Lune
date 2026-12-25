use crate::TagError;
use domain::genre::{join_genres, split_genres};
use domain::release_year::release_year;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, ItemValue, Tag, TagItem, TagType};
use serde::{Deserialize, Serialize};

/// DTO for reading and writing a track's full audio tags.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct TrackMetadataFullDto {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    #[serde(default)]
    pub composer: Option<String>,
    pub track_no: Option<u32>,
    pub track_total: Option<u32>,
    pub disc_no: Option<u32>,
    pub disc_total: Option<u32>,
    pub comment: Option<String>,
}

/// Reads a file's full metadata with lofty.
pub fn read_track_metadata(path: &str) -> Result<TrackMetadataFullDto, TagError> {
    let tagged_file = Probe::open(path)
        .map_err(|e| TagError::Open {
            path: path.to_string(),
            message: e.to_string(),
        })?
        .read()
        .map_err(|e| TagError::Read(e.to_string()))?;

    let tag = match tagged_file.primary_tag() {
        Some(primary) => primary,
        None => match tagged_file.first_tag() {
            Some(first) => first,
            None => {
                return Ok(TrackMetadataFullDto::default());
            }
        },
    };

    let title = tag.title().map(|s| s.to_string()).unwrap_or_default();
    let artist = tag.artist().map(|s| s.to_string()).unwrap_or_default();
    let album = tag.album().map(|s| s.to_string());
    let genre = join_genres(tag.get_strings(ItemKey::Genre));
    let composer = join_genres(tag.get_strings(ItemKey::Composer));
    let year = tag_year(tag);
    let track_no = tag.track();
    let track_total = tag.track_total();
    let disc_no = tag.disk();
    let disc_total = tag.disk_total();
    let comment = tag.comment().map(|s| s.to_string());

    let album_artist = tag.get_string(ItemKey::AlbumArtist).map(|s| s.to_string());

    Ok(TrackMetadataFullDto {
        title,
        artist,
        album,
        album_artist,
        year,
        genre,
        composer,
        track_no,
        track_total,
        disc_no,
        disc_total,
        comment,
    })
}

/// Writes a text field only when it was edited. The editor shows the first value of a field, so
/// writing an unchanged one back would delete the others (a track with two `ARTIST` fields).
fn write_text(tag: &mut Tag, key: ItemKey, edited: Option<&str>) {
    if edited.unwrap_or_default() == tag.get_string(key).unwrap_or_default() {
        return;
    }
    match edited {
        Some(text) => {
            tag.insert(TagItem::new(key, ItemValue::Text(text.to_string())));
        }
        None => tag.remove_key(key),
    }
}

/// Writes one field per `;`-separated name (genres, composers). An unchanged value leaves the
/// file's fields exactly as they are, so editing another tag never rewrites them.
fn write_values(tag: &mut Tag, key: ItemKey, edited: Option<&str>) {
    let values = split_genres(edited.unwrap_or_default());
    let current = join_genres(tag.get_strings(key)).unwrap_or_default();
    if values == split_genres(&current) {
        return;
    }
    tag.remove_key(key);
    for value in values {
        tag.push(TagItem::new(key, ItemValue::Text(value.to_string())));
    }
}

/// The year the editor shows. The library scan reads it by the same rule.
fn tag_year(tag: &Tag) -> Option<u32> {
    release_year(
        tag.get_string(ItemKey::RecordingDate),
        tag.get_string(ItemKey::Year),
        tag.get_string(ItemKey::OriginalReleaseDate),
    )
    .map(u32::from)
}

/// Writes the year only when it was edited, because the file may hold a full date (`2019-05-03`)
/// that the editor shows as a year. An edited year goes to the recording date: ID3v2, MP4 and
/// RIFF tags have no field for a bare year.
fn write_year(tag: &mut Tag, edited: Option<u32>) {
    if edited == tag_year(tag) {
        return;
    }
    tag.remove_key(ItemKey::Year);
    tag.remove_key(ItemKey::RecordingDate);
    if let Some(year) = edited {
        tag.insert_text(ItemKey::RecordingDate, year.to_string());
        return;
    }
    // The year that was shown came from the original date, or it would show up now.
    if tag_year(tag).is_some() {
        tag.remove_key(ItemKey::OriginalReleaseDate);
    }
}

/// Puts every edited field into one tag. Fields that were not edited stay as they are.
fn apply_edits(tag: &mut Tag, meta: &TrackMetadataFullDto) {
    write_text(tag, ItemKey::TrackTitle, Some(&meta.title));
    write_text(tag, ItemKey::TrackArtist, Some(&meta.artist));
    write_text(tag, ItemKey::AlbumTitle, meta.album.as_deref());
    write_text(tag, ItemKey::AlbumArtist, meta.album_artist.as_deref());
    write_text(tag, ItemKey::Comment, meta.comment.as_deref());
    write_values(tag, ItemKey::Genre, meta.genre.as_deref());
    write_values(tag, ItemKey::Composer, meta.composer.as_deref());

    write_year(tag, meta.year);

    if meta.track_no != tag.track() {
        match meta.track_no {
            Some(number) => tag.set_track(number),
            None => tag.remove_track(),
        }
    }
    if meta.track_total != tag.track_total() {
        match meta.track_total {
            Some(total) => tag.set_track_total(total),
            None => tag.remove_track_total(),
        }
    }
    if meta.disc_no != tag.disk() {
        match meta.disc_no {
            Some(number) => tag.set_disk(number),
            None => tag.remove_disk(),
        }
    }
    if meta.disc_total != tag.disk_total() {
        match meta.disc_total {
            Some(total) => tag.set_disk_total(total),
            None => tag.remove_disk_total(),
        }
    }
}

/// Whether an edited year can be saved in the file's tag of this kind. It cannot in the text chunks
/// of an AIFF, which have no date field, nor in a tag that lofty only reads (ID3v2 in a FLAC).
fn can_save_year(file: &TaggedFile, kind: TagType) -> bool {
    file.tag_support(kind).is_writable()
        && ItemKey::supported_keys(kind).contains(&ItemKey::RecordingDate)
}

/// Writes the modified tags straight into the audio file.
pub fn write_track_metadata(path: &str, meta: &TrackMetadataFullDto) -> Result<(), TagError> {
    let mut tagged_file = Probe::open(path)
        .map_err(|e| TagError::Open {
            path: path.to_string(),
            message: e.to_string(),
        })?
        .read()
        .map_err(|e| TagError::Read(e.to_string()))?;

    if let Some(primary) = tagged_file.primary_tag_mut() {
        apply_edits(primary, meta);
    } else {
        let first = tagged_file
            .first_tag_mut()
            .ok_or(TagError::NoTagContainer)?;
        apply_edits(first, meta);
        let edited = first.clone();
        if !can_save_year(&tagged_file, edited.tag_type()) {
            // The file gets its primary tag, which is the one read from now on. It starts with
            // what the old tag holds, and the old tag stays for programs that read only that.
            let mut primary = edited;
            primary.re_map(tagged_file.primary_tag_type());
            apply_edits(&mut primary, meta);
            tagged_file.insert_tag(primary);
        }
    }

    tagged_file
        .save_to_path(path, WriteOptions::default())
        .map_err(|e| TagError::Write {
            path: path.to_string(),
            message: e.to_string(),
        })?;

    Ok(())
}
