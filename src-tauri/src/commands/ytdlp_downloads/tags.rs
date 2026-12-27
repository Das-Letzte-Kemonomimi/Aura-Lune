//! What the tags of a downloaded song should say, from what yt-dlp reports about it.

use super::args::YtDlpItemInfo;
use audio_engine::DownloadTags;
use domain::online_match::{channel_artist, video_song};

/// The lists YouTube makes for albums. In any other list the place of a song is no track number.
const YOUTUBE_ALBUM_LIST: &str = "OLAK5uy_";

fn text(value: &Option<String>) -> Option<String> {
    let value = value.as_deref()?.trim();
    (!value.is_empty()).then(|| value.to_string())
}

/// `20130520` as `2013-05-20`.
fn dashed_date(date: &str) -> Option<String> {
    if date.len() != 8 || !date.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    Some(format!("{}-{}-{}", &date[..4], &date[4..6], &date[6..]))
}

/// The tags for the song `info` describes, without a cover. `address` is its page.
pub(super) fn download_tags(
    info: &YtDlpItemInfo,
    from_youtube: bool,
    address: &str,
) -> DownloadTags {
    let mut tags = DownloadTags {
        title: text(&info.track).or_else(|| text(&info.title)),
        album: text(&info.album),
        album_artist: text(&info.album_artist),
        track_no: info.track_number.filter(|&number| number > 0),
        disc_no: info.disc_number.filter(|&number| number > 0),
        released: text(&info.release_date)
            .and_then(|date| dashed_date(&date))
            .or_else(|| info.release_year.map(|year| year.to_string())),
        address: Some(address.to_string()),
        drop_upload_details: from_youtube,
        ..DownloadTags::default()
    };
    for artist in info.artists.iter().flatten().map(|name| name.trim()) {
        if !artist.is_empty() && !tags.artists.iter().any(|known| known == artist) {
            tags.artists.push(artist.to_string());
        }
    }
    if tags.artists.is_empty() {
        tags.artists.extend(text(&info.artist));
    }
    if !from_youtube {
        return tags;
    }

    if tags.artists.is_empty() {
        let channel = text(&info.uploader).or_else(|| text(&info.channel));
        let channel = channel.as_deref();
        let by = channel.map(channel_artist);
        // The name of a song, or a channel YouTube made for an artist: nothing to find out.
        let is_song = text(&info.track).is_some() || by != channel;
        let title = tags.title.as_deref().unwrap_or_default();
        let (artist, title) = if is_song {
            (None, title.to_string())
        } else {
            video_song(title, by)
        };
        tags.artists
            .extend(artist.or_else(|| by.map(str::to_string)));
        if !title.is_empty() {
            tags.title = Some(title);
        }
    }
    let in_album = text(&info.playlist_id).is_some_and(|id| id.starts_with(YOUTUBE_ALBUM_LIST));
    if in_album {
        if tags.track_no.is_none() {
            tags.track_no = info.playlist_index.filter(|&index| index > 0);
            tags.track_total = info.playlist_count;
        }
        if tags.album.is_none() {
            let title = text(&info.playlist_title);
            tags.album = title.map(|t| t.strip_prefix("Album - ").unwrap_or(&t).to_string());
        }
    }
    tags
}

#[cfg(test)]
#[path = "tags_test.rs"]
mod tests;
