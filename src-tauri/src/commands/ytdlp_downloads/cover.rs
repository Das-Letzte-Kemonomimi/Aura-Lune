//! The cover of a downloaded song: the square album art where there is one, otherwise the middle of
//! the video's picture.

use super::args::YtDlpItemInfo;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader};
use metadata::http::LazyClient;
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

/// After this many songs in a row without an answer, the rest of the job goes without covers.
const MAX_FAILED_SONGS: u32 = 3;

/// Gets covers for the songs of one job. The songs of an album share one, so the last is kept.
pub(super) struct CoverFetcher {
    http: LazyClient,
    last: Option<(String, Arc<Vec<u8>>)>,
    failed_songs: u32,
    /// Turns true when the job is cancelled, which must not wait for a cover.
    cancelled: watch::Receiver<bool>,
}

impl CoverFetcher {
    pub(super) fn new(cancelled: watch::Receiver<bool>) -> Self {
        Self {
            http: LazyClient::public(REQUEST_TIMEOUT),
            last: None,
            failed_songs: 0,
            cancelled,
        }
    }

    /// Gets no more covers, for the songs that are still taken in after a job was stopped.
    pub(super) fn stop(&mut self) {
        self.failed_songs = MAX_FAILED_SONGS;
    }

    /// A square JPEG or PNG, or nothing: a song never fails for its cover.
    pub(super) async fn cover(&mut self, info: &YtDlpItemInfo) -> Option<Arc<Vec<u8>>> {
        let urls = cover_urls(info);
        if urls.is_empty() || self.failed_songs >= MAX_FAILED_SONGS {
            return None;
        }
        let mut cancelled = self.cancelled.clone();
        let cover = tokio::select! {
            biased;
            Ok(_) = cancelled.wait_for(|cancelled| *cancelled) => return None,
            cover = tokio::time::timeout(COVER_TIMEOUT, self.first_of(urls)) => {
                cover.unwrap_or_else(|_| {
                    warn!("Getting the cover of a download took too long");
                    None
                })
            }
        };
        if cover.is_some() {
            self.failed_songs = 0;
        } else {
            self.failed_songs += 1;
        }
        cover
    }

    async fn first_of(&mut self, urls: Vec<String>) -> Option<Arc<Vec<u8>>> {
        for url in urls {
            if let Some((last, cover)) = &self.last
                && *last == url
            {
                return Some(Arc::clone(cover));
            }
            let bytes = match metadata::cover_io::fetch_public_image(&self.http, &url).await {
                Ok(bytes) => bytes,
                Err(e) => {
                    warn!("Failed to get the cover of a download: {e}");
                    continue;
                }
            };
            let framed = is_framed(&url);
            let square = tokio::task::spawn_blocking(move || square_cover(bytes, framed)).await;
            match square {
                Ok(Ok(cover)) => {
                    let cover = Arc::new(cover);
                    self.last = Some((url, Arc::clone(&cover)));
                    return Some(cover);
                }
                Ok(Err(e)) => warn!("The cover of a download cannot be used: {e}"),
                Err(e) => warn!("Preparing the cover of a download failed: {e}"),
            }
        }
        None
    }
}

/// The pictures to try, the best first.
fn cover_urls(info: &YtDlpItemInfo) -> Vec<String> {
    let art = info
        .thumbnails
        .iter()
        .flatten()
        .find_map(|picture| square_art_url(&picture.url, MAX_SIDE));
    // Only https addresses are fetched, and hosts that still name http ones serve both.
    let picture = info
        .thumbnail
        .as_deref()
        .map(|url| match url.strip_prefix("http://") {
            Some(rest) => format!("https://{rest}"),
            None => url.to_string(),
        });
    art.into_iter().chain(picture).collect()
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
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_SIDE);
    limits.max_image_height = Some(MAX_SOURCE_SIDE);
    reader.limits(limits);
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

#[cfg(test)]
#[path = "cover_test.rs"]
mod tests;
