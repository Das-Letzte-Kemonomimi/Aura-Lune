//! The tags and the cover of a song that was just downloaded.

use crate::TagError;
use crate::tag_file::save_tags;
use lofty::file::TaggedFileExt;
use lofty::picture::{Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, ItemValue, Tag, TagItem};
use std::path::Path;

/// What is known about a downloaded song. A field without a value leaves the file as it is.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DownloadTags {
    pub title: Option<String>,
    pub artists: Vec<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track_no: Option<u32>,
    pub track_total: Option<u32>,
    pub disc_no: Option<u32>,
    /// `2013-05-20` or `2013`.
    pub released: Option<String>,
    /// The page the song came from. It becomes the comment, by which a repeat is recognised.
    pub address: Option<String>,
    /// The date and genre in the file are those of the upload, not of the song: remove them.
    pub drop_upload_details: bool,
    /// A JPEG or PNG picture.
    pub cover: Option<Vec<u8>>,
}

/// Writes `tags` to the song at `path`. Blocking.
pub fn write_download_tags(path: &Path, tags: &DownloadTags) -> Result<(), TagError> {
    let mut file = Probe::open(path)
        .map_err(|e| TagError::Open {
            path: path.display().to_string(),
            message: e.to_string(),
        })?
        .read()
        .map_err(|e| TagError::Read(e.to_string()))?;

    let kind = file.primary_tag_type();
    if file.primary_tag().is_none() {
        let mut primary = file.first_tag().cloned().unwrap_or_else(|| Tag::new(kind));
        primary.re_map(kind);
        file.insert_tag(primary);
    }
    let tag = file.primary_tag_mut().ok_or(TagError::NoTagContainer)?;
    apply(tag, tags)?;

    save_tags(&file, path).map_err(|e| TagError::Write {
        path: path.display().to_string(),
        message: e.to_string(),
    })
}

fn apply(tag: &mut Tag, tags: &DownloadTags) -> Result<(), TagError> {
    let texts = [
        (ItemKey::TrackTitle, &tags.title),
        (ItemKey::AlbumTitle, &tags.album),
        (ItemKey::AlbumArtist, &tags.album_artist),
        (ItemKey::Comment, &tags.address),
    ];
    for (key, value) in texts {
        if let Some(value) = value {
            tag.remove_key(key);
            tag.insert_text(key, value.clone());
        }
    }
    if !tags.artists.is_empty() {
        tag.remove_key(ItemKey::TrackArtist);
        // One field per artist: a comma may be part of a name.
        for artist in &tags.artists {
            tag.push(TagItem::new(
                ItemKey::TrackArtist,
                ItemValue::Text(artist.clone()),
            ));
        }
    }
    if let Some(number) = tags.track_no {
        tag.set_track(number);
        if let Some(total) = tags.track_total {
            tag.set_track_total(total);
        }
    }
    if let Some(number) = tags.disc_no {
        tag.set_disk(number);
    }
    if tags.drop_upload_details {
        tag.remove_key(ItemKey::Genre);
    }
    if tags.drop_upload_details || tags.released.is_some() {
        tag.remove_key(ItemKey::Year);
        tag.remove_key(ItemKey::RecordingDate);
    }
    if let Some(released) = &tags.released {
        tag.insert_text(ItemKey::RecordingDate, released.clone());
    }
    if let Some(cover) = &tags.cover {
        let mut picture = Picture::from_reader(&mut cover.as_slice())
            .map_err(|e| TagError::Read(e.to_string()))?;
        picture.set_pic_type(PictureType::CoverFront);
        while !tag.pictures().is_empty() {
            tag.remove_picture(0);
        }
        tag.push_picture(picture);
    }
    Ok(())
}
