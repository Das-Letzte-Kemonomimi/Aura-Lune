//! Error types for metadata retrieval, cover art lookup and scrobbling clients.

use thiserror::Error;

#[derive(Debug, Error)]
pub enum MetadataError {
    #[error("HTTP network error: {0}")]
    Network(#[from] reqwest::Error),
    #[error("JSON parse error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("No cover found for release MBID: {0}")]
    CoverNotFound(String),
    #[error("MusicBrainz query error: {0}")]
    Query(String),
    #[error("AcoustID / Chromaprint error: {0}")]
    AcoustId(String),
}

/// Scrobbling client errors (Last.fm, ListenBrainz).
#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum ScrobbleError {
    /// Missing or empty input (token, session key).
    #[error("{0}")]
    Validation(String),
    /// No connection / HTTP transport error.
    #[error("{0}")]
    Network(String),
    /// Unexpected response format.
    #[error("{0}")]
    Parse(String),
    /// The service answered with an error (HTTP status, invalid token, rejected scrobble).
    #[error("{0}")]
    Service(String),
}
