//! Shared provider-agnostic catalog, capability, auth, and stream models.

use crate::ProviderError;
use serde::{Deserialize, Serialize};

/// Logical URI prefix stored in `PlaybackQueue` items for remote providers.
pub const PROVIDER_URI_SCHEME: &str = "auralune-provider";
/// Cover art proxy prefix served by `media_protocol.rs` under strict WebView CSP.
#[cfg(target_os = "windows")]
pub const PROVIDER_COVER_URL_PREFIX: &str = "https://auralune-media.localhost/provider-cover";
#[cfg(not(target_os = "windows"))]
pub const PROVIDER_COVER_URL_PREFIX: &str = "auralune-media://localhost/provider-cover";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderAuthKind {
    Guest,
    CookieSession,
    ServerCredentials,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LimitationSeverity {
    Info,
    Warning,
    Blocked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderLimitation {
    pub severity: LimitationSeverity,
    pub summary: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderCapabilities {
    pub supports_guest: bool,
    pub supports_sign_in: bool,
    pub requires_account: bool,
    pub supports_browse: bool,
    pub supports_collections: bool,
    #[serde(default)]
    pub supports_user_library: bool,
    pub supports_seek: bool,
    pub auth_kinds: Vec<ProviderAuthKind>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProviderAuthStatus {
    Guest { label: String },
    SignedIn { account_label: String },
    SignedOut,
    Error { message: String },
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderStatus {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub is_default: bool,
    pub is_active: bool,
    #[serde(default = "default_true")]
    pub is_enabled: bool,
    pub capabilities: ProviderCapabilities,
    pub auth_status: ProviderAuthStatus,
    pub limitation: Option<ProviderLimitation>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogItemKind {
    Track,
    Album,
    Artist,
    Playlist,
}

impl CatalogItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Track => "track",
            Self::Album => "album",
            Self::Artist => "artist",
            Self::Playlist => "playlist",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, ProviderError> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "track" | "song" => Ok(Self::Track),
            "album" => Ok(Self::Album),
            "artist" => Ok(Self::Artist),
            "playlist" => Ok(Self::Playlist),
            other => Err(ProviderError::Validation(format!(
                "Unsupported catalog item kind: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CatalogItem {
    pub id: String,
    pub provider_id: String,
    pub kind: CatalogItemKind,
    pub title: String,
    pub subtitle: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub cover_url: Option<String>,
    pub explicit: bool,
    pub browse_params: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowseCategory {
    pub id: String,
    pub provider_id: String,
    pub title: String,
    pub params: Option<String>,
    pub cover_url: Option<String>,
    #[serde(default)]
    pub section: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowseSection {
    pub id: String,
    pub title: String,
    pub items: Vec<CatalogItem>,
}

/// The sections of a category or of the user's library.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowsePage {
    pub sections: Vec<BrowseSection>,
    /// `false` when one of the requests for it failed: show it, but do not keep it.
    pub is_complete: bool,
}

impl BrowsePage {
    pub fn complete(sections: Vec<BrowseSection>) -> Self {
        Self {
            sections,
            is_complete: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchResults {
    pub provider_id: String,
    pub query: String,
    pub items: Vec<CatalogItem>,
    /// Asks for the next page of a search for one kind; `None` when nothing follows.
    pub next_cursor: Option<String>,
}

/// One page of a search, as a provider returns it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SearchPage {
    pub items: Vec<CatalogItem>,
    /// Opaque to the caller: pass it back to the same search to get the page after this one.
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CollectionDetail {
    pub id: String,
    pub provider_id: String,
    pub kind: CatalogItemKind,
    pub title: String,
    pub subtitle: Option<String>,
    pub cover_url: Option<String>,
    pub tracks: Vec<CatalogItem>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ResolvedStream {
    pub url: String,
    pub mime_type: Option<String>,
    pub bitrate_kbps: Option<u32>,
    #[serde(default)]
    pub codec: Option<String>,
    #[serde(default)]
    pub sample_rate_hz: Option<u32>,
    #[serde(default)]
    pub local_path: Option<String>,
    pub headers: Vec<(String, String)>,
    pub expires_at_epoch_ms: Option<u64>,
    pub duration_ms: Option<u64>,
    /// ReplayGain 2.0 track gain known for a stream that carries no gain tags (dB).
    #[serde(default)]
    pub replaygain_track_gain_db: Option<f64>,
    /// Track peak to go with [`Self::replaygain_track_gain_db`] (1.0 = 0 dBFS).
    #[serde(default)]
    pub replaygain_track_peak: Option<f64>,
}

/// Persisted/runtime track metadata & audio quality readout for queued/active remote items.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderTrackMeta {
    pub uri: String,
    pub provider_id: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<u64>,
    pub cover_url: Option<String>,
    pub codec: Option<String>,
    pub bitrate_kbps: Option<u32>,
    pub sample_rate_hz: Option<u32>,
    pub quality_label: String,
    pub is_cached: bool,
}

/// Snapshot & policy readout for the provider audio/artwork disk cache.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderCacheStats {
    pub cache_enabled: bool,
    pub max_mb: u64,
    pub used_bytes: u64,
    pub cached_tracks: usize,
    #[serde(default)]
    pub cached_covers: usize,
    #[serde(default)]
    pub cover_bytes: u64,
}

/// YouTube streams at or above this bitrate are the 256 kbps formats only Premium accounts get
/// (Opus 774, AAC 141); the free Opus stream stays around 130–160 kbps.
const YOUTUBE_PREMIUM_MIN_KBPS: u32 = 200;

/// Formats a compact queue quality badge label such as `YT - OPUS 160kbps 48kHz`,
/// `YT - OPUS 256kbps 48kHz · Premium` or `ND - FLAC 96kHz`.
pub fn format_provider_quality_label(
    provider_id: &str,
    codec: Option<&str>,
    bitrate_kbps: Option<u32>,
    sample_rate_hz: Option<u32>,
) -> String {
    let lower = provider_id.trim().to_ascii_lowercase();
    let prefix = match lower.as_str() {
        "youtube" => "YT",
        "navidrome" => "ND",
        "jellyfin" => "JF",
        other => {
            if other.is_empty() {
                "WEB"
            } else {
                other
            }
        }
    };
    let clean_codec = codec
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("none"))
        .map(|s| s.to_ascii_uppercase());
    let sr_part = sample_rate_hz.filter(|&sr| sr > 0).map(|sr| {
        if sr % 1000 == 0 {
            format!("{}kHz", sr / 1000)
        } else {
            let khz = (sr as f64) / 1000.0;
            format!("{khz:.1}kHz")
        }
    });
    let br_part = bitrate_kbps
        .filter(|&br| br > 0)
        .map(|br| format!("{br}kbps"));

    let mut details = Vec::new();
    if let Some(c) = clean_codec {
        details.push(c);
    }
    if let Some(b) = br_part {
        details.push(b);
    }
    if let Some(s) = sr_part {
        details.push(s);
    }
    if details.is_empty() {
        return format!("{prefix} - STREAM");
    }
    let premium =
        lower == "youtube" && bitrate_kbps.is_some_and(|br| br >= YOUTUBE_PREMIUM_MIN_KBPS);
    let label = format!("{prefix} - {}", details.join(" "));
    if premium {
        format!("{label} · Premium")
    } else {
        label
    }
}

/// Builds a logical queue URI (`auralune-provider://<provider_id>/<kind>/<external_id>`).
pub fn build_logical_uri(provider_id: &str, kind: CatalogItemKind, external_id: &str) -> String {
    let encoded_id = encode_uri_segment(external_id);
    format!(
        "{PROVIDER_URI_SCHEME}://{provider_id}/{}/{encoded_id}",
        kind.as_str()
    )
}

/// Parses a logical queue URI into `(provider_id, kind, external_id)`.
pub fn parse_logical_uri(uri: &str) -> Option<(String, CatalogItemKind, String)> {
    let rest = uri.strip_prefix(&format!("{PROVIDER_URI_SCHEME}://"))?;
    let mut parts = rest.splitn(3, '/');
    let provider_id = parts.next()?.trim();
    let kind_raw = parts.next()?.trim();
    let encoded_id = parts.next()?.trim();
    if provider_id.is_empty() || encoded_id.is_empty() {
        return None;
    }
    let kind = CatalogItemKind::parse(kind_raw).ok()?;
    let external_id = decode_uri_segment(encoded_id)?;
    Some((provider_id.to_string(), kind, external_id))
}

/// Builds a CSP-safe `auralune-media://localhost/provider-cover/...` URL.
pub fn build_provider_cover_url(provider_id: &str, cover_id: &str) -> String {
    let encoded = encode_uri_segment(cover_id);
    format!("{PROVIDER_COVER_URL_PREFIX}/{provider_id}/{encoded}")
}

/// Percent-encodes arbitrary provider IDs so they safely travel in path segments.
pub fn encode_uri_segment(raw: &str) -> String {
    domain::percent::encode(raw)
}

/// Decodes a percent-encoded URI path segment.
pub fn decode_uri_segment(encoded: &str) -> Option<String> {
    domain::percent::decode(encoded)
}
