use crate::{TagError, tag_file};
use domain::genre::{join_genres, split_genres};
use domain::release_year::release_year;
use lofty::file::{TaggedFile, TaggedFileExt};
use lofty::tag::{Accessor, ItemKey, ItemValue, Tag, TagItem, TagType};
use serde::{Deserialize, Serialize};
use std::path::Path;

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
    let file = tag_file::open(Path::new(path))?;
    let Some(tag) = tag_file::main_tag(&file) else {
        return Ok(TrackMetadataFullDto::default());
    };
    let text = |key| tag.get_string(key).map(str::to_string);
    Ok(TrackMetadataFullDto {
        title: text(ItemKey::TrackTitle).unwrap_or_default(),
        artist: text(ItemKey::TrackArtist).unwrap_or_default(),
        album: text(ItemKey::AlbumTitle),
        album_artist: text(ItemKey::AlbumArtist),
        year: tag_year(tag),
        genre: join_genres(tag.get_strings(ItemKey::Genre)),
        composer: join_genres(tag.get_strings(ItemKey::Composer)),
        track_no: tag.track(),
        track_total: tag.track_total(),
        disc_no: tag.disk(),
        disc_total: tag.disk_total(),
        comment: text(ItemKey::Comment),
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

    let numbers = [
        (ItemKey::TrackNumber, tag.track(), meta.track_no),
        (ItemKey::TrackTotal, tag.track_total(), meta.track_total),
        (ItemKey::DiscNumber, tag.disk(), meta.disc_no),
        (ItemKey::DiscTotal, tag.disk_total(), meta.disc_total),
    ];
    for (key, current, edited) in numbers {
        match edited {
            // The file may spell the number differently ("01").
            _ if edited == current => {}
            Some(number) => {
                tag.insert_text(key, number.to_string());
            }
            None => tag.remove_key(key),
        }
    }
}

/// Whether an edited year can be saved in the file's tag of this kind. It cannot in the text chunks
/// of an AIFF, which have no date field, nor in a tag that lofty only reads (ID3v2 in a FLAC).
fn can_save_year(file: &TaggedFile, kind: TagType) -> bool {
    file.tag_support(kind).is_writable()
        && ItemKey::supported_keys(kind).contains(&ItemKey::RecordingDate)
}

/// Writes the modified tags to the audio file.
pub fn write_track_metadata(path: &str, meta: &TrackMetadataFullDto) -> Result<(), TagError> {
    let path = Path::new(path);
    let mut tagged_file = tag_file::open(path)?;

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

    tag_file::save_tags(&tagged_file, path)
}
