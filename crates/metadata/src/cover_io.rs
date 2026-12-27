//! Cover file downloads, MIME/extension validation and local cache persistence.

use crate::cover_archive::CoverArtArchiveClient;
use crate::error::MetadataError;
use crate::fs_util::{StagedFile, write_atomic_async};
use crate::http::{BodyError, LazyClient, read_bounded_body, send_with_retry};
use crate::net_guard;
use std::path::{Path, PathBuf};
use tracing::{debug, info, warn};

/// Maximum size of a downloaded cover (protects memory and disk from filling up).
pub const MAX_COVER_BYTES: u64 = 20 * 1024 * 1024;
const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "gif"];

/// The identifier used in a cover file name (MBID, `album_<id>`) must not contain
/// path separators or `..`.
pub(crate) fn ensure_safe_token(token: &str) -> Result<(), MetadataError> {
    if domain::paths::is_safe_file_token(token) {
        Ok(())
    } else {
        Err(MetadataError::Query(format!(
            "Invalid cover identifier: {token:?}"
        )))
    }
}

fn ext_from_content_type(content_type: Option<&str>) -> &'static str {
    let ct = content_type.unwrap_or("").to_ascii_lowercase();
    if ct.contains("image/png") {
        "png"
    } else if ct.contains("image/webp") {
        "webp"
    } else if ct.contains("image/gif") {
        "gif"
    } else {
        "jpg"
    }
}

/// Cover file extension from the allow-list (returned in lowercase).
fn image_extension(ext: &str) -> Result<String, MetadataError> {
    let lower = ext.to_ascii_lowercase();
    if IMAGE_EXTENSIONS.contains(&lower.as_str()) {
        Ok(lower)
    } else {
        Err(MetadataError::Query(format!(
            "Unsupported cover format: .{ext}"
        )))
    }
}

/// Reads a cover response: requires an `image/*` type (when the server sends one) and the size limit.
async fn read_image_body(resp: reqwest::Response) -> Result<Vec<u8>, MetadataError> {
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !content_type.is_empty() && !content_type.starts_with("image/") {
        return Err(MetadataError::Query(format!(
            "Server returned {content_type} instead of a cover image"
        )));
    }
    read_bounded_body(resp, MAX_COVER_BYTES)
        .await
        .map_err(|e| match e {
            BodyError::TooLarge => MetadataError::Query("The cover exceeds 20 MB".into()),
            BodyError::Network(e) => e.into(),
        })
}

/// The bytes of the picture at `url`, which may come from anywhere: `http` has to be a
/// [`LazyClient::public`].
pub async fn fetch_public_image(http: &LazyClient, url: &str) -> Result<Vec<u8>, MetadataError> {
    net_guard::ensure_public_https_url(url).await?;
    let resp = send_with_retry(http.client()?.get(url)).await?;
    if !resp.status().is_success() {
        return Err(MetadataError::Query(format!(
            "Server returned HTTP status {} while downloading the picture",
            resp.status()
        )));
    }
    read_image_body(resp).await
}

impl CoverArtArchiveClient {
    /// Downloads the cover (500px front thumbnail) for the given MBID and stores it in the cache.
    /// If the cover is already cached, returns the existing path immediately.
    pub async fn fetch_and_cache_cover(&self, mbid: &str) -> Result<PathBuf, MetadataError> {
        ensure_safe_token(mbid)?;
        let covers_dir = self.cache_dir.join("covers");
        let cached_file = covers_dir.join(format!("{mbid}.jpg"));
        if tokio::fs::try_exists(&cached_file).await.unwrap_or(false) {
            debug!("Cover Art Cache Hit: {:?}", cached_file);
            return Ok(cached_file);
        }

        let url = format!("https://coverartarchive.org/release/{mbid}/front-500");
        info!("Downloading cover from Cover Art Archive: {}", url);

        let request = self.http.client()?.get(&url);
        self.note_sent();
        let resp = send_with_retry(request).await?;
        self.note_image_answer(resp.status());

        if !resp.status().is_success() {
            warn!(
                "No cover in Cover Art Archive (HTTP {}) for MBID: {}",
                resp.status(),
                mbid
            );
            return Err(MetadataError::CoverNotFound(mbid.to_string()));
        }

        let bytes = read_image_body(resp).await?;
        if bytes.is_empty() {
            return Err(MetadataError::CoverNotFound(mbid.to_string()));
        }

        write_atomic_async(cached_file.clone(), bytes).await?;

        info!("Cover stored in the cache: {:?}", cached_file);
        Ok(cached_file)
    }

    /// Downloads a cover from the given direct URL and stores it in the cache under the chosen
    /// file stem with an extension matching the server's MIME type.
    pub async fn download_cover_from_url(
        &self,
        url: &str,
        file_stem: &str,
    ) -> Result<PathBuf, MetadataError> {
        ensure_safe_token(file_stem)?;
        net_guard::ensure_public_https_url(url).await?;
        let covers_dir = self.cache_dir.join("covers");
        let request = self.chosen_url_http.client()?.get(url);
        self.note_sent();
        let resp = send_with_retry(request).await?;
        self.note_image_answer(resp.status());

        if !resp.status().is_success() {
            return Err(MetadataError::Query(format!(
                "Server returned HTTP status {} while downloading the cover",
                resp.status()
            )));
        }

        let ext = ext_from_content_type(
            resp.headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
        );
        let cached_file = covers_dir.join(format!("{file_stem}.{ext}"));
        info!(
            "Downloading cover from URL: {} to file: {:?}",
            domain::redact::redact_urls(url),
            cached_file
        );

        let bytes = read_image_body(resp).await?;
        if bytes.is_empty() {
            return Err(MetadataError::CoverNotFound(url.to_string()));
        }

        write_atomic_async(cached_file.clone(), bytes).await?;

        info!("Cover stored successfully: {:?}", cached_file);
        Ok(cached_file)
    }

    /// Copies a custom cover file from the local disk into the Auralune cover cache directory.
    pub async fn save_custom_cover_file(
        &self,
        album_id: i64,
        source_path: impl AsRef<Path>,
    ) -> Result<PathBuf, MetadataError> {
        let src = source_path.as_ref();
        if !tokio::fs::try_exists(src).await.unwrap_or(false) {
            return Err(MetadataError::Io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "The given image file does not exist",
            )));
        }
        let ext = image_extension(src.extension().and_then(|e| e.to_str()).unwrap_or("jpg"))?;
        let covers_dir = self.cache_dir.join("covers");
        tokio::fs::create_dir_all(&covers_dir).await?;

        let cached_file = covers_dir.join(format!("custom_album_{album_id}.{ext}"));
        let staged = StagedFile::beside(&cached_file);
        tokio::fs::copy(src, staged.path()).await?;
        staged.persist(&cached_file)?;
        info!(
            "Stored custom cover for album #{}: {:?}",
            album_id, cached_file
        );
        Ok(cached_file)
    }

    /// Stores the binary data of a custom cover (e.g. from a dropped file / input) in the cache.
    pub async fn save_custom_cover_bytes(
        &self,
        album_id: i64,
        bytes: &[u8],
        ext: &str,
    ) -> Result<PathBuf, MetadataError> {
        let clean_ext = image_extension(if ext.is_empty() { "jpg" } else { ext })?;
        let covers_dir = self.cache_dir.join("covers");
        let cached_file = covers_dir.join(format!("custom_album_{album_id}.{clean_ext}"));
        write_atomic_async(cached_file.clone(), bytes.to_vec()).await?;
        info!(
            "Stored custom cover from binary data for album #{}: {:?}",
            album_id, cached_file
        );
        Ok(cached_file)
    }
}
