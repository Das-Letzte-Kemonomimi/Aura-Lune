//! The cover of a downloaded song: the square album art where there is one, then the cover of its
//! release in a store, otherwise the middle of the video's picture.

use super::args::YtDlpItemInfo;
use audio_engine::DownloadTags;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader};
use metadata::http::LazyClient;
use metadata::{CoverArtArchiveClient, ReleaseCover};
use providers::youtube::parser::square_art_url;
use std::io::Cursor;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;
use tracing::warn;

/// The longest side of an embedded cover.
const MAX_SIDE: u32 = 1200;

/// A picture with a longer side than this is not decoded.
const MAX_SOURCE_SIDE: u32 = 8_000;

const JPEG_QUALITY: u8 = 92;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

/// For all attempts of one song. The next song has to wait for them.
const COVER_TIMEOUT: Duration = Duration::from_secs(30);

/// For the search in the stores, so that there is time left for the picture of the video.
pub(super) const STORE_TIMEOUT: Duration = Duration::from_secs(8);

/// After this many songs in a row without an answer, the rest of the job goes without covers, or
/// without asking the stores.
const MAX_FAILED_SONGS: u32 = 3;

/// Gets covers for the songs of one job. The songs of an album share one, so the last is kept.
pub(super) struct CoverFetcher {
    http: LazyClient,
    last: Option<(String, Arc<Vec<u8>>)>,
    failed_songs: u32,
    /// Finds the covers of releases. Without it only the site's own pictures are used.
    stores: Option<Arc<CoverArtArchiveClient>>,
    unanswered_songs: u32,
    /// Turns true when the job is cancelled, which must not wait for a cover.
    cancelled: watch::Receiver<bool>,
}

impl CoverFetcher {
    pub(super) fn new(
        cancelled: watch::Receiver<bool>,
        stores: Option<Arc<CoverArtArchiveClient>>,
    ) -> Self {
        Self {
            http: cover_http(),
            last: None,
            failed_songs: 0,
            stores,
            unanswered_songs: 0,
            cancelled,
        }
    }

    /// Gets no more covers, for the songs that are still taken in after a job was stopped.
    pub(super) fn stop(&mut self) {
        self.failed_songs = MAX_FAILED_SONGS;
    }

    /// A square JPEG or PNG, or nothing: a song never fails for its cover. `song` holds the names
    /// of a song from YouTube, to look its release up in the stores.
    pub(super) async fn cover(
        &mut self,
        info: &YtDlpItemInfo,
        song: Option<&DownloadTags>,
    ) -> Option<Arc<Vec<u8>>> {
        if self.failed_songs >= MAX_FAILED_SONGS {
            return None;
        }
        let has_picture = album_art_url(info).or_else(|| picture_url(info)).is_some();
        let mut cancelled = self.cancelled.clone();
        let cover = tokio::select! {
            biased;
            Ok(_) = cancelled.wait_for(|cancelled| *cancelled) => return None,
            cover = tokio::time::timeout(COVER_TIMEOUT, self.best(info, song)) => {
                cover.unwrap_or_else(|_| {
                    warn!("Getting the cover of a download took too long");
                    None
                })
            }
        };
        if cover.is_some() {
            self.failed_songs = 0;
        } else if has_picture {
            self.failed_songs += 1;
        }
        cover
    }

    async fn best(
        &mut self,
        info: &YtDlpItemInfo,
        song: Option<&DownloadTags>,
    ) -> Option<Arc<Vec<u8>>> {
        if let Some(url) = album_art_url(info)
            && let Some(cover) = self.fetch(url).await
        {
            return Some(cover);
        }
        if let Some(song) = song
            && let Some(url) = self.release_cover_url(info, song).await
            && let Some(cover) = self.fetch(url).await
        {
            return Some(cover);
        }
        self.fetch(picture_url(info)?).await
    }

    async fn release_cover_url(
        &mut self,
        info: &YtDlpItemInfo,
        song: &DownloadTags,
    ) -> Option<String> {
        if self.unanswered_songs >= MAX_FAILED_SONGS {
            return None;
        }
        let stores = self.stores.as_ref()?;
        let title = song.title.as_deref()?;
        // A value that is no length becomes 0, with which nothing is found.
        let duration_ms = (info.duration? * 1000.0) as u64;
        let artists = song.artists.join(" / ");
        let search = stores.find_release_cover(title, &artists, duration_ms);
        let found = tokio::time::timeout(STORE_TIMEOUT, search)
            .await
            .unwrap_or(ReleaseCover::Unanswered);
        if found == ReleaseCover::Unanswered {
            self.unanswered_songs += 1;
        } else {
            self.unanswered_songs = 0;
        }
        match found {
            ReleaseCover::Found { full_url, .. } => Some(full_url),
            ReleaseCover::NotFound | ReleaseCover::Unanswered => None,
        }
    }

    async fn fetch(&mut self, url: String) -> Option<Arc<Vec<u8>>> {
        if let Some((last, cover)) = &self.last
            && *last == url
        {
            return Some(Arc::clone(cover));
        }
        let cover = Arc::new(fetch_square_cover(&self.http, &url).await?);
        self.last = Some((url, Arc::clone(&cover)));
        Some(cover)
    }
}

/// The client for [`fetch_square_cover`].
pub(super) fn cover_http() -> LazyClient {
    LazyClient::public(REQUEST_TIMEOUT)
}

/// The picture at `url` as a square JPEG or PNG.
pub(super) async fn fetch_square_cover(http: &LazyClient, url: &str) -> Option<Vec<u8>> {
    let bytes = match metadata::cover_io::fetch_public_image(http, url).await {
        Ok(bytes) => bytes,
        Err(e) => {
            warn!("Failed to get the cover of a download: {e}");
            return None;
        }
    };
    let framed = is_framed(url);
    match tokio::task::spawn_blocking(move || square_cover(bytes, framed)).await {
        Ok(Ok(cover)) => Some(cover),
        Ok(Err(e)) => {
            warn!("The cover of a download cannot be used: {e}");
            None
        }
        Err(e) => {
            warn!("Preparing the cover of a download failed: {e}");
            None
        }
    }
}

/// The square art YouTube Music has for the song: the cover of its release.
fn album_art_url(info: &YtDlpItemInfo) -> Option<String> {
    info.thumbnails
        .iter()
        .flatten()
        .find_map(|picture| square_art_url(&picture.url, MAX_SIDE))
}

/// The picture of the video, or whatever the site shows for the song.
fn picture_url(info: &YtDlpItemInfo) -> Option<String> {
    // Only https addresses are fetched, and hosts that still name http ones serve both.
    let url = info.thumbnail.as_deref()?;
    Some(match url.strip_prefix("http://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    })
}

/// Whether YouTube may have put black bars above and below the picture, to make it 4:3.
fn is_framed(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|url| {
        url.host_str()
            .is_some_and(|host| host == "ytimg.com" || host.ends_with(".ytimg.com"))
    })
}

/// The middle of the picture as a square. One that is fine already stays as it came. Blocking.
fn square_cover(bytes: Vec<u8>, framed: bool) -> image::ImageResult<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(bytes.as_slice())).with_guessed_format()?;
    reader.limits(source_limits());
    let embeddable = matches!(reader.format(), Some(ImageFormat::Jpeg | ImageFormat::Png));
    let picture = reader.decode()?;

    let (width, height) = picture.dimensions();
    if embeddable && width == height && width <= MAX_SIDE {
        return Ok(bytes);
    }
    let visible_height = if framed && width * 3 == height * 4 {
        width * 9 / 16
    } else {
        height
    };
    let side = width.min(visible_height).max(1);
    let mut square = picture.crop_imm((width - side) / 2, (height - side) / 2, side, side);
    if side > MAX_SIDE {
        square = square.resize_exact(MAX_SIDE, MAX_SIDE, FilterType::Lanczos3);
    }
    let mut jpeg = Vec::new();
    // JPEG knows no transparency.
    DynamicImage::ImageRgb8(square.into_rgb8())
        .write_with_encoder(JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY))?;
    Ok(jpeg)
}

/// Whether `old` shows what `new` shows, and is not smaller. Apple encodes a cover anew from time
/// to time, so equal pictures need not have equal bytes. Blocking.
pub(super) fn shows_the_same(old: &[u8], new: &[u8]) -> bool {
    /// The side both are shrunk to, which hides the traces of JPEG.
    const SIDE: u32 = 32;
    /// The mean difference per colour value, out of 255.
    const MAX_DIFFERENCE: u64 = 4;

    if old == new {
        return true;
    }
    let (Some(old), Some(new)) = (decode(old), decode(new)) else {
        return false;
    };
    if old.width() < new.width() || old.height() < new.height() {
        return false;
    }
    let shrink = |picture: DynamicImage| {
        picture
            .resize_exact(SIDE, SIDE, FilterType::Triangle)
            .into_rgb8()
            .into_raw()
    };
    let (old, new) = (shrink(old), shrink(new));
    let difference: u64 = old
        .iter()
        .zip(&new)
        .map(|(a, b)| u64::from(a.abs_diff(*b)))
        .sum();
    difference <= MAX_DIFFERENCE * old.len() as u64
}

fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    reader.limits(source_limits());
    reader.decode().ok()
}

fn source_limits() -> image::Limits {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_SIDE);
    limits.max_image_height = Some(MAX_SOURCE_SIDE);
    limits
}

#[cfg(test)]
#[path = "cover_test.rs"]
mod tests;
