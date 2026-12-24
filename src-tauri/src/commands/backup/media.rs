//! The pictures and videos a backup carries: wallpapers, playlist covers and station covers.
//!
//! All are named after the SHA-256 of their content, so the name proves the content, and
//! restoring a file that is already there changes nothing. One that is missing or damaged is left
//! out; it does not stop the rest of a backup.

use super::archive::{InterfacePreferences, OpenedBackup};
use crate::commands::error::{CommandError, ErrorCode};
use crate::commands::paths::{BACKGROUND_EXTENSIONS, IMAGE_EXTENSIONS};
use crate::commands::themes::{max_bg_bytes_for_ext, normalize_background_ref_for_storage};
use crate::fs_util::StagedFile;
use crate::media_protocol::{
    MediaRoute, background_url, backgrounds_dir, parse_media_route, playlist_covers_dir,
    radio_cover_url, radio_covers_dir,
};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs::File;
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use storage::BackupContents;
use tracing::warn;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum MediaFolder {
    Backgrounds,
    PlaylistCovers,
    RadioCovers,
}

impl MediaFolder {
    fn name(self) -> &'static str {
        match self {
            Self::Backgrounds => "backgrounds",
            Self::PlaylistCovers => "playlist-covers",
            Self::RadioCovers => "radio-covers",
        }
    }

    fn dir(self, data_dir: &Path) -> PathBuf {
        match self {
            Self::Backgrounds => backgrounds_dir(data_dir),
            Self::PlaylistCovers => playlist_covers_dir(data_dir),
            Self::RadioCovers => radio_covers_dir(data_dir),
        }
    }

    fn extensions(self) -> &'static [&'static str] {
        match self {
            Self::Backgrounds => BACKGROUND_EXTENSIONS,
            Self::PlaylistCovers | Self::RadioCovers => IMAGE_EXTENSIONS,
        }
    }
}

/// A media file with a verified name: `<sha256>.<ext>`.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct MediaFile {
    folder: MediaFolder,
    file_name: String,
}

impl MediaFile {
    fn new(folder: MediaFolder, file_name: &str) -> Option<Self> {
        let (stem, ext) = file_name.split_once('.')?;
        let is_sha256 = stem.len() == 64
            && stem
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        (is_sha256 && folder.extensions().contains(&ext)).then(|| Self {
            folder,
            file_name: file_name.to_string(),
        })
    }

    pub(super) fn archive_name(&self) -> String {
        format!("media/{}/{}", self.folder.name(), self.file_name)
    }

    fn path(&self, data_dir: &Path) -> PathBuf {
        self.folder.dir(data_dir).join(&self.file_name)
    }

    fn sha256(&self) -> &str {
        self.file_name.split('.').next().unwrap_or_default()
    }

    fn max_bytes(&self) -> u64 {
        max_bg_bytes_for_ext(self.file_name.rsplit('.').next().unwrap_or_default()) as u64
    }
}

fn background_file(background_ref: &str) -> Option<MediaFile> {
    match parse_media_route(background_ref)? {
        MediaRoute::Background { file_name } => {
            MediaFile::new(MediaFolder::Backgrounds, &file_name)
        }
        _ => None,
    }
}

fn radio_cover_file(url: &str) -> Option<MediaFile> {
    match parse_media_route(url)? {
        MediaRoute::RadioCover { file_name } => {
            MediaFile::new(MediaFolder::RadioCovers, &file_name)
        }
        _ => None,
    }
}

/// Calls `visit` with every text inside a JSON value.
fn for_each_text(value: &mut serde_json::Value, visit: &mut impl FnMut(&mut String)) {
    match value {
        serde_json::Value::String(text) => visit(text),
        serde_json::Value::Array(items) => {
            for item in items {
                for_each_text(item, visit);
            }
        }
        serde_json::Value::Object(fields) => {
            for field in fields.values_mut() {
                for_each_text(field, visit);
            }
        }
        _ => {}
    }
}

/// The preference as JSON when it mentions a station cover.
fn json_with_radio_covers(preference: &str) -> Option<serde_json::Value> {
    if !preference.contains("/radio-cover/") {
        return None;
    }
    serde_json::from_str(preference).ok()
}

/// Every media file the parts use.
pub(super) fn wanted_media(
    contents: &BackupContents,
    interface: &InterfacePreferences,
) -> BTreeSet<MediaFile> {
    let mut wanted = BTreeSet::new();
    if let Some(themes) = &contents.themes {
        wanted.extend(
            themes
                .themes
                .iter()
                .filter_map(|theme| background_file(theme.background_ref.as_deref()?)),
        );
    }
    if let Some(playlists) = &contents.playlists {
        wanted.extend(playlists.playlists.iter().filter_map(|playlist| {
            MediaFile::new(MediaFolder::PlaylistCovers, playlist.cover.as_deref()?)
        }));
    }
    for mut value in interface
        .settings
        .values()
        .filter_map(|preference| json_with_radio_covers(preference))
    {
        for_each_text(&mut value, &mut |text| {
            wanted.extend(radio_cover_file(text))
        });
    }
    wanted
}

/// Adds a media file to a backup. A missing one is left out.
pub(super) fn copy_into_archive<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    media: &MediaFile,
    data_dir: &Path,
) -> Result<(), CommandError> {
    let path = media.path(data_dir);
    let mut source = match File::open(&path) {
        Ok(file) => file,
        Err(e) => {
            warn!("Left {} out of the backup: {e}", path.display());
            return Ok(());
        }
    };
    // Pictures and videos are compressed already.
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    zip.start_file(media.archive_name(), options)
        .map_err(|e| CommandError::new(ErrorCode::Io, format!("ZIP packing error: {e}")))?;
    std::io::copy(&mut source, zip)
        .map_err(|e| CommandError::from(e).context("Failed to add a picture to the backup"))?;
    Ok(())
}

/// Copies `reader` to the place `media` has in `data_dir`, if the content is what its name says.
/// Returns whether it was.
fn store_verified(
    mut reader: impl Read,
    media: &MediaFile,
    data_dir: &Path,
) -> Result<bool, CommandError> {
    let target = media.path(data_dir);
    std::fs::create_dir_all(media.folder.dir(data_dir))
        .map_err(|e| CommandError::from(e).context("Failed to create the media folder"))?;
    let staged = StagedFile::beside(&target);
    let mut writer = File::create(staged.path())
        .map_err(|e| CommandError::from(e).context("Failed to store a picture"))?;
    let mut hasher = Sha256::new();
    let mut total = 0;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(e) => {
                warn!("Unreadable picture in the backup: {e}");
                return Ok(false);
            }
        };
        total += read as u64;
        if total > media.max_bytes() {
            return Ok(false);
        }
        hasher.update(&buffer[..read]);
        writer
            .write_all(&buffer[..read])
            .map_err(|e| CommandError::from(e).context("Failed to store a picture"))?;
    }
    drop(writer);
    if hex::encode(hasher.finalize()) != media.sha256() {
        return Ok(false);
    }
    staged
        .persist(&target)
        .map_err(|e| CommandError::from(e).context("Failed to store a picture"))?;
    Ok(true)
}

/// Stores the media the backup uses in `data_dir` and points the parts at it. References to media
/// that is missing or damaged are dropped; returns how many files that were.
pub(super) fn restore_media(
    opened: &mut OpenedBackup,
    data_dir: &Path,
) -> Result<usize, CommandError> {
    let wanted = wanted_media(&opened.backup.contents, &opened.backup.interface);
    let mut available = BTreeSet::new();
    let mut lost = 0;
    for media in wanted {
        let stored = media.path(data_dir).is_file()
            || match opened.media_reader(&media) {
                Some(reader) => store_verified(reader, &media, data_dir)?,
                None => false,
            };
        if stored {
            available.insert(media);
        } else {
            warn!("The backup has no usable copy of {}", media.archive_name());
            lost += 1;
        }
    }

    let backup = &mut opened.backup;
    for theme in backup
        .contents
        .themes
        .iter_mut()
        .flat_map(|t| &mut t.themes)
    {
        let Some(reference) = theme.background_ref.take() else {
            continue;
        };
        // Older versions wrote wallpapers into the theme itself.
        if reference.trim_start().starts_with("data:") {
            match normalize_background_ref_for_storage(data_dir, Some(reference)) {
                Ok(url) => theme.background_ref = url,
                Err(e) => {
                    warn!("Skipped the wallpaper of the theme '{}': {e}", theme.id);
                    lost += 1;
                }
            }
            continue;
        }
        theme.background_ref = background_file(&reference)
            .filter(|media| available.contains(media))
            .map(|media| background_url(&media.file_name));
    }
    for playlist in backup
        .contents
        .playlists
        .iter_mut()
        .flat_map(|p| &mut p.playlists)
    {
        playlist.cover = playlist.cover.take().filter(|cover| {
            MediaFile::new(MediaFolder::PlaylistCovers, cover)
                .is_some_and(|media| available.contains(&media))
        });
    }
    // The address of a cover depends on the operating system.
    for preference in backup.interface.settings.values_mut() {
        let Some(mut value) = json_with_radio_covers(preference) else {
            continue;
        };
        for_each_text(&mut value, &mut |text| {
            if let Some(media) = radio_cover_file(text) {
                *text = radio_cover_url(&media.file_name);
            }
        });
        *preference = value.to_string();
    }
    Ok(lost)
}
