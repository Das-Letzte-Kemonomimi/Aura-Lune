//! What a downloaded file says about itself: the address it came from and how long it plays.

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::ItemKey;
use std::path::Path;
use std::time::Duration;

pub struct SourceTag {
    /// The address the downloader wrote into the tags, if the file has one.
    pub address: Option<String>,
    pub duration: Duration,
}

/// Reads [`SourceTag`] from the audio file at `path`. None if it cannot be read as one. Blocking.
pub fn read_source_tag(path: &Path) -> Option<SourceTag> {
    let file = lofty::read_from_path(path).ok()?;
    let text = |key| file.tags().iter().find_map(|tag| tag.get_string(key));
    // ffmpeg writes a comment as `DESCRIPTION` into Vorbis comments, where `COMMENT` then holds the
    // description of the video.
    let address = text(ItemKey::Description).or_else(|| text(ItemKey::Comment));
    Some(SourceTag {
        address: address.map(str::to_string),
        duration: file.properties().duration(),
    })
}
