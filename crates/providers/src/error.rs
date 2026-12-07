//! Error types for streaming & self-hosted music providers.

use thiserror::Error;

#[derive(Debug, Error)]
pub enum ProviderError {
    #[error("{0}")]
    Validation(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    Auth(String),

    #[error("{0}")]
    ToolMissing(String),

    #[error("{0}")]
    Unsupported(String),

    #[error("{0}")]
    Network(String),

    #[error("{0}")]
    Internal(String),
}
