//! AutoEq catalog client: the upstream index and the 10-band `FixedBandEQ.txt` of one headphone.
//!
//! All traffic stays in Rust (the WebView CSP never allows network access). The client only talks
//! to `raw.githubusercontent.com`, builds every URL from validated path segments of the index (the
//! UI never supplies a path), caps the size of each download, and accepts a profile only when
//! `domain::autoeq` finds exactly the ten expected filters.
//!
//! The index is cached as compact JSON in `<cache dir>/autoeq/index.json` and each fetched profile
//! in `<cache dir>/autoeq/profiles/<hash>.json`. Nothing is downloaded unless the caller asks:
//! reads use the cache, [`AutoEqCatalogClient::refresh`] is explicit, and a stale profile is still
//! served when the network is down.

use crate::error::MetadataError;
use crate::http;
use crate::lastfm::md5_hex;
use domain::autoeq::{
    index_sources, parse_fixed_band_eq, parse_index_md, search_index, AutoEqForm, AutoEqIndexEntry,
    AutoEqPage, AutoEqQuery, FixedBandProfile,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;
use tracing::{debug, warn};

/// The only host the client talks to.
pub const AUTOEQ_HOST: &str = "raw.githubusercontent.com";
/// Base address of the upstream `results/` directory.
pub const DEFAULT_BASE_URL: &str =
    "https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results";
/// Largest accepted `INDEX.md` (the real one is about 850 KB).
pub const MAX_INDEX_BYTES: u64 = 4 * 1024 * 1024;
/// Largest accepted `FixedBandEQ.txt` (the real ones are about 500 bytes).
pub const MAX_PROFILE_BYTES: u64 = 8 * 1024;
/// How long cached data counts as fresh.
pub const CATALOG_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);

const CACHE_SCHEMA: u32 = 1;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);

/// Whether `url` is an address the client may request: https on the pinned host.
pub fn is_allowed_url(url: &str) -> bool {
    reqwest::Url::parse(url)
        .is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some(AUTOEQ_HOST))
}

#[derive(Serialize, Deserialize)]
struct IndexCacheFile {
    schema: u32,
    fetched_at_secs: u64,
    entries: Vec<AutoEqIndexEntry>,
}

#[derive(Serialize, Deserialize)]
struct ProfileCacheFile {
    schema: u32,
    fetched_at_secs: u64,
    profile: FixedBandProfile,
}

/// The index in memory.
#[derive(Debug)]
pub struct CatalogIndex {
    pub entries: Vec<AutoEqIndexEntry>,
    pub fetched_at_secs: u64,
    /// Measurement sources, most profiles first.
    pub sources: Vec<String>,
}

impl CatalogIndex {
    fn new(entries: Vec<AutoEqIndexEntry>, fetched_at_secs: u64) -> Self {
        let sources = index_sources(&entries);
        Self {
            entries,
            fetched_at_secs,
            sources,
        }
    }
}

/// What the UI needs to know about the cached catalog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogStatus {
    pub cached: bool,
    pub entry_count: usize,
    pub fetched_at_secs: Option<u64>,
    /// The cache is older than the time-to-live: a refresh is due.
    pub stale: bool,
    pub sources: Vec<String>,
}

pub struct AutoEqCatalogClient {
    http: reqwest::Client,
    dir: PathBuf,
    base_url: String,
    /// Production clients only talk to [`AUTOEQ_HOST`] over https; tests point at a local server.
    pinned: bool,
    ttl: Duration,
    index: RwLock<Option<Arc<CatalogIndex>>>,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn query_error(message: impl Into<String>) -> MetadataError {
    MetadataError::Query(message.into())
}

impl AutoEqCatalogClient {
    /// Client for the real upstream catalog, caching below `cache_dir/autoeq`.
    pub fn new(cache_dir: impl AsRef<Path>) -> Self {
        Self::build(cache_dir, DEFAULT_BASE_URL, CATALOG_TTL, true)
    }

    /// Client for a local test server. Unlike [`Self::new`] it is not pinned to the real host.
    pub fn with_base_url(
        cache_dir: impl AsRef<Path>,
        base_url: impl Into<String>,
        ttl: Duration,
    ) -> Self {
        Self::build(cache_dir, &base_url.into(), ttl, false)
    }

    fn build(cache_dir: impl AsRef<Path>, base_url: &str, ttl: Duration, pinned: bool) -> Self {
        Self {
            http: http::build_client(REQUEST_TIMEOUT),
            dir: cache_dir.as_ref().join("autoeq"),
            base_url: base_url.trim_end_matches('/').to_string(),
            pinned,
            ttl,
            index: RwLock::new(None),
        }
    }

    fn index_path(&self) -> PathBuf {
        self.dir.join("index.json")
    }

    fn profile_path(&self, entry: &AutoEqIndexEntry) -> PathBuf {
        let key = format!(
            "{}|{}|{}|{}",
            entry.source,
            entry.rig,
            entry.form.as_str(),
            entry.name
        );
        self.dir
            .join("profiles")
            .join(format!("{}.json", md5_hex(key.as_bytes())))
    }

    fn is_fresh(&self, fetched_at_secs: u64) -> bool {
        now_secs().saturating_sub(fetched_at_secs) < self.ttl.as_secs()
    }

    /// Builds a download address from path segments (each one percent-encoded) below the base URL.
    fn url_for(&self, segments: &[String]) -> Result<reqwest::Url, MetadataError> {
        let mut url = reqwest::Url::parse(&self.base_url)
            .map_err(|e| query_error(format!("Invalid AutoEq base URL: {e}")))?;
        url.path_segments_mut()
            .map_err(|()| query_error("The AutoEq base URL cannot hold a path"))?
            .pop_if_empty()
            .extend(segments);
        if self.pinned && !is_allowed_url(url.as_str()) {
            return Err(query_error(format!(
                "Only https://{AUTOEQ_HOST} is allowed, not {url}"
            )));
        }
        Ok(url)
    }

    /// Downloads a text file, refusing anything larger than `max_bytes` (checked while streaming,
    /// so a server without `Content-Length` cannot exceed it either).
    async fn get_text(&self, url: reqwest::Url, max_bytes: u64) -> Result<String, MetadataError> {
        let resp = http::send_with_retry(self.http.get(url.clone())).await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(query_error(format!(
                "AutoEq returned HTTP {status} for {url}"
            )));
        }
        if resp.content_length().is_some_and(|len| len > max_bytes) {
            return Err(query_error(format!(
                "AutoEq response is larger than {max_bytes} bytes"
            )));
        }
        let mut resp = resp;
        let mut bytes: Vec<u8> = Vec::new();
        while let Some(chunk) = resp.chunk().await? {
            if bytes.len() as u64 + chunk.len() as u64 > max_bytes {
                return Err(query_error(format!(
                    "AutoEq response is larger than {max_bytes} bytes"
                )));
            }
            bytes.extend_from_slice(&chunk);
        }
        String::from_utf8(bytes).map_err(|_| query_error("AutoEq response is not valid UTF-8"))
    }

    async fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), MetadataError> {
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        let tmp = path.with_extension(format!("tmp{}", std::process::id()));
        tokio::fs::write(&tmp, bytes).await?;
        tokio::fs::rename(&tmp, path).await?;
        Ok(())
    }

    async fn read_cache<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
        let raw = tokio::fs::read(path).await.ok()?;
        match serde_json::from_slice(&raw) {
            Ok(value) => Some(value),
            Err(e) => {
                warn!("Ignoring unreadable AutoEq cache {}: {e}", path.display());
                None
            }
        }
    }

    /// The cached index (memory first, then disk). `None` while it has never been downloaded.
    pub async fn cached_index(&self) -> Option<Arc<CatalogIndex>> {
        if let Some(index) = self.index.read().await.clone() {
            return Some(index);
        }
        let file: IndexCacheFile = Self::read_cache(&self.index_path()).await?;
        if file.schema != CACHE_SCHEMA {
            return None;
        }
        let index = Arc::new(CatalogIndex::new(file.entries, file.fetched_at_secs));
        *self.index.write().await = Some(index.clone());
        Some(index)
    }

    /// State of the cached catalog; never touches the network.
    pub async fn status(&self) -> CatalogStatus {
        match self.cached_index().await {
            Some(index) => CatalogStatus {
                cached: true,
                entry_count: index.entries.len(),
                fetched_at_secs: Some(index.fetched_at_secs),
                stale: !self.is_fresh(index.fetched_at_secs),
                sources: index.sources.clone(),
            },
            None => CatalogStatus {
                cached: false,
                entry_count: 0,
                fetched_at_secs: None,
                stale: false,
                sources: Vec::new(),
            },
        }
    }

    /// Downloads the index and replaces the cache. A bad answer (no usable entries) leaves the
    /// existing cache untouched.
    pub async fn refresh(&self) -> Result<Arc<CatalogIndex>, MetadataError> {
        let url = self.url_for(&["INDEX.md".to_string()])?;
        debug!("Refreshing the AutoEq index from {url}");
        let text = self.get_text(url, MAX_INDEX_BYTES).await?;

        let entries = parse_index_md(&text);
        if entries.is_empty() {
            return Err(query_error("The AutoEq index has no usable entries"));
        }
        let fetched_at_secs = now_secs();
        let file = IndexCacheFile {
            schema: CACHE_SCHEMA,
            fetched_at_secs,
            entries,
        };
        Self::write_atomic(&self.index_path(), &serde_json::to_vec(&file)?).await?;

        let index = Arc::new(CatalogIndex::new(file.entries, fetched_at_secs));
        *self.index.write().await = Some(index.clone());
        Ok(index)
    }

    /// One page of search results from the cached index.
    pub async fn search(
        &self,
        query: &AutoEqQuery,
        offset: usize,
        limit: usize,
    ) -> Result<AutoEqPage, MetadataError> {
        let index = self
            .cached_index()
            .await
            .ok_or_else(|| query_error("The AutoEq catalog has not been downloaded yet"))?;
        Ok(search_index(&index.entries, query, offset, limit))
    }

    /// The 10-band profile of one headphone from the index. The four fields must name an entry
    /// that is in the cached index; nothing else is ever requested. A cached copy is used while
    /// it is fresh, and also when the network fails.
    pub async fn fetch_profile(
        &self,
        source: &str,
        rig: &str,
        form: AutoEqForm,
        name: &str,
    ) -> Result<FixedBandProfile, MetadataError> {
        let index = self
            .cached_index()
            .await
            .ok_or_else(|| query_error("The AutoEq catalog has not been downloaded yet"))?;
        let entry = index
            .entries
            .iter()
            .find(|e| e.source == source && e.rig == rig && e.form == form && e.name == name)
            .ok_or_else(|| query_error(format!("{name} is not in the AutoEq index")))?;

        let cache_path = self.profile_path(entry);
        let cached: Option<ProfileCacheFile> = Self::read_cache(&cache_path)
            .await
            .filter(|file: &ProfileCacheFile| file.schema == CACHE_SCHEMA);
        if let Some(file) = &cached {
            if self.is_fresh(file.fetched_at_secs) {
                return Ok(file.profile.clone());
            }
        }

        match self.download_profile(entry).await {
            Ok(profile) => {
                let file = ProfileCacheFile {
                    schema: CACHE_SCHEMA,
                    fetched_at_secs: now_secs(),
                    profile: profile.clone(),
                };
                if let Err(e) = Self::write_atomic(&cache_path, &serde_json::to_vec(&file)?).await {
                    warn!("Could not cache the AutoEq profile {name}: {e}");
                }
                Ok(profile)
            }
            Err(e) => match cached {
                Some(file) => {
                    warn!("AutoEq download failed ({e}); using the cached copy of {name}");
                    Ok(file.profile)
                }
                None => Err(e),
            },
        }
    }

    async fn download_profile(
        &self,
        entry: &AutoEqIndexEntry,
    ) -> Result<FixedBandProfile, MetadataError> {
        if !entry.is_valid() {
            return Err(query_error("The AutoEq entry has an unsafe name"));
        }
        let url = self.url_for(&entry.profile_path_segments())?;
        let text = self.get_text(url, MAX_PROFILE_BYTES).await?;
        parse_fixed_band_eq(&text).map_err(|e| query_error(e.to_string()))
    }
}
