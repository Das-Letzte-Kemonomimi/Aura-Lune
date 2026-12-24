//! The headphone protection limiter.

use serde::{Deserialize, Serialize};

/// Headphone protection limiter configuration
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct LimiterConfig {
    /// Whether the peak limiter is active
    pub enabled: bool,
    /// Ceiling level in dBFS (e.g. -0.2 dBFS)
    pub ceiling_db: f32,
}

impl Default for LimiterConfig {
    fn default() -> Self {
        Self {
            enabled: true, // Hearing protection is on by default
            ceiling_db: -0.2,
        }
    }
}
