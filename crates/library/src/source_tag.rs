//! What a downloaded file says about itself: the addresses in its tags, how long it plays and how
//! good its audio is.

use lofty::file::{AudioFile, TaggedFileExt};
use lofty::tag::ItemKey;
use std::path::Path;
use std::time::Duration;

pub struct SourceTag {
    /// Every description and comment. One of them is the address a downloader wrote: which one
    /// differs by format, and the video's own description is among them.
    pub addresses: Vec<String>,
    pub duration: Duration,
    /// Of the audio alone in kbps, so tags and covers do not change it. 0 if unknown.
    pub bitrate: u32,
}

/// Reads [`SourceTag`] from the audio file at `path`. None if it cannot be read as one. Blocking.
pub fn read_source_tag(path: &Path) -> Option<SourceTag> {
    let file = lofty::read_from_path(path).ok()?;
    let addresses = file
        .tags()
        .iter()
        .flat_map(|tag| {
            tag.get_strings(ItemKey::Description)
                .chain(tag.get_strings(ItemKey::Comment))
        })
        .map(str::to_string)
        .collect();
    Some(SourceTag {
        addresses,
        duration: file.properties().duration(),
        bitrate: file.properties().audio_bitrate().unwrap_or(0),
    })
}
