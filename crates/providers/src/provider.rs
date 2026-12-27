//! Core `MusicProvider` trait (interface) implemented by every streaming or self-hosted integration.

use crate::ProviderError;
use crate::model::{
    BrowseCategory, BrowsePage, CatalogItem, CatalogItemKind, CollectionDetail, ProviderAuthStatus,
    ProviderCapabilities, ProviderLimitation, ResolvedStream, SearchPage,
};
use async_trait::async_trait;
use std::collections::HashMap;

/// Provider-agnostic interface implemented by YouTube Music, Navidrome, and Jellyfin.
///
/// Search, browse, queue playback, and cover proxying talk only to this
/// trait so the Tauri host and frontend UI stay completely decoupled from provider internals.
#[async_trait]
pub trait MusicProvider: Send + Sync {
    /// Stable lowercase identifier (`"youtube"`, `"navidrome"`, …).
    fn id(&self) -> &'static str;

    /// Tells apart the servers one provider can be pointed at, whose item ids repeat. Made from
    /// the server's address, without the account. Empty for a service with one catalogue.
    fn origin_scope(&self) -> String {
        String::new()
    }

    /// Human-readable name displayed in UI pickers and headers.
    fn display_name(&self) -> &'static str;

    /// Short summary shown in the Providers switcher.
    fn description(&self) -> &'static str;

    /// Capability flags driving which UI sections and actions are enabled.
    fn capabilities(&self) -> ProviderCapabilities;

    /// Current authentication / guest / error state (never includes raw secrets).
    fn auth_status(&self) -> ProviderAuthStatus;

    /// Write access to the user's own server; `None` for read-only services.
    fn server_sync(&self) -> Option<&dyn crate::sync::ServerSync> {
        None
    }

    /// Optional service constraint note (e.g., missing tool or server setup).
    fn limitation(&self) -> Option<ProviderLimitation> {
        None
    }

    /// Searches catalog items, optionally filtered by `kind`, one page at a time.
    ///
    /// Without `cursor` this is the first page. A search for one kind gives a `next_cursor` while
    /// more may follow; passing it back with the same `query` and `kind` gives the next page. A
    /// search for every kind (`None`) has no further pages. Pages may repeat items, and a page may
    /// hold fewer than `limit` (or none) and still have a `next_cursor`.
    async fn search(
        &self,
        query: &str,
        kind: Option<CatalogItemKind>,
        limit: usize,
        cursor: Option<&str>,
    ) -> Result<SearchPage, ProviderError>;

    /// Texts to search for that complete `query`, best first. Asked for while the user types.
    async fn suggest(&self, _query: &str) -> Result<Vec<String>, ProviderError> {
        Ok(Vec::new())
    }

    /// Resolves a playable audio stream URL for a track item (or first playable item).
    async fn resolve_stream(
        &self,
        kind: CatalogItemKind,
        external_id: &str,
    ) -> Result<ResolvedStream, ProviderError>;

    /// Invalidates any cached stream URL for an item (e.g., after an HTTP 403/expiry error).
    async fn invalidate_stream(&self, _kind: CatalogItemKind, _external_id: &str) {}

    /// Fetches `"Browse all"` mood/genre/shelf tiles when `supports_browse` is true.
    async fn browse_categories(&self) -> Result<Vec<BrowseCategory>, ProviderError> {
        Err(ProviderError::Unsupported(format!(
            "{} does not support category browsing",
            self.display_name()
        )))
    }

    /// Lazily resolves category thumbnail images (e.g., cover of the first playlist per category).
    async fn resolve_category_covers(
        &self,
        _categories: &[BrowseCategory],
    ) -> HashMap<String, String> {
        HashMap::new()
    }

    /// Fetches horizontal carousels for a selected mood/genre category.
    async fn browse_category_items(
        &self,
        _category_id: &str,
        _params: Option<&str>,
    ) -> Result<BrowsePage, ProviderError> {
        Err(ProviderError::Unsupported(format!(
            "{} does not support category drill-down",
            self.display_name()
        )))
    }

    /// Fetches the tracks inside an album, playlist, or artist top-songs view.
    async fn get_collection_tracks(
        &self,
        _kind: CatalogItemKind,
        _external_id: &str,
        _params: Option<&str>,
    ) -> Result<CollectionDetail, ProviderError> {
        Err(ProviderError::Unsupported(format!(
            "{} does not support collection drill-down",
            self.display_name()
        )))
    }

    /// Fetches rich single-item metadata (cover URL, album, artist, duration) for async enrichment.
    async fn get_track_info(
        &self,
        _kind: CatalogItemKind,
        _external_id: &str,
    ) -> Result<CatalogItem, ProviderError> {
        Err(ProviderError::Unsupported(format!(
            "{} does not support single-item lookup",
            self.display_name()
        )))
    }

    /// Returns an already-cached local audio file path if present on disk without triggering downloads.
    async fn cached_audio_path(&self, _external_id: &str) -> Option<std::path::PathBuf> {
        None
    }

    /// Fetches signed-in user library shelves (personal playlists, favorites, liked tracks).
    async fn get_user_library(&self) -> Result<BrowsePage, ProviderError> {
        Ok(BrowsePage::complete(Vec::new()))
    }

    /// Clears any local disk/memory stream caches owned by this provider, returning bytes freed.
    async fn clear_stream_cache(&self) -> Result<u64, ProviderError> {
        Ok(0)
    }

    /// Fetches authenticated or LAN cover bytes for the `auralune-media://` protocol proxy.
    async fn fetch_cover_bytes(&self, _cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        Err(ProviderError::Unsupported(format!(
            "{} does not proxy cover art",
            self.display_name()
        )))
    }
}
