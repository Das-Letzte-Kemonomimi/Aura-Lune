use crate::TagError;
use domain::genre::{join_genres, split_genres};
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, ItemValue, Tag, TagItem};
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
    let year = tag
        .get_string(ItemKey::Year)
        .and_then(|s| s.parse::<u32>().ok());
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

/// Writes the modified tags straight into the audio file.
pub fn write_track_metadata(path: &str, meta: &TrackMetadataFullDto) -> Result<(), TagError> {
    let mut tagged_file = Probe::open(path)
        .map_err(|e| TagError::Open {
            path: path.to_string(),
            message: e.to_string(),
        })?
        .read()
        .map_err(|e| TagError::Read(e.to_string()))?;

    let tag = match tagged_file.primary_tag_mut() {
        Some(primary) => primary,
        None => {
            if let Some(first) = tagged_file.first_tag_mut() {
                first
            } else {
                return Err(TagError::NoTagContainer);
            }
        }
    };

    tag.set_title(meta.title.clone());
    tag.set_artist(meta.artist.clone());

    if let Some(ref al) = meta.album {
        tag.set_album(al.clone());
    } else {
        tag.remove_album();
    }

    if let Some(ref aa) = meta.album_artist {
        tag.insert(TagItem::new(
            ItemKey::AlbumArtist,
            ItemValue::Text(aa.clone()),
        ));
    } else {
        tag.remove_key(ItemKey::AlbumArtist);
    }

    if let Some(y) = meta.year {
        tag.insert(TagItem::new(ItemKey::Year, ItemValue::Text(y.to_string())));
    } else {
        tag.remove_key(ItemKey::Year);
    }

    write_values(tag, ItemKey::Genre, meta.genre.as_deref());
    write_values(tag, ItemKey::Composer, meta.composer.as_deref());

    if let Some(tn) = meta.track_no {
        tag.set_track(tn);
    } else {
        tag.remove_track();
    }

    if let Some(tt) = meta.track_total {
        tag.set_track_total(tt);
    } else {
        tag.remove_track_total();
    }

    if let Some(dn) = meta.disc_no {
        tag.set_disk(dn);
    } else {
        tag.remove_disk();
    }

    if let Some(dt) = meta.disc_total {
        tag.set_disk_total(dt);
    } else {
        tag.remove_disk_total();
    }

    if let Some(ref c) = meta.comment {
        tag.set_comment(c.clone());
    } else {
        tag.remove_comment();
    }

    tagged_file
        .save_to_path(path, WriteOptions::default())
        .map_err(|e| TagError::Write {
            path: path.to_string(),
            message: e.to_string(),
        })?;

    Ok(())
}
