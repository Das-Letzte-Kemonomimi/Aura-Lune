//! Search suggestions. They are asked for while the user types, so always as a guest: half-typed
//! words stay out of the signed-in Google account.

use super::{YouTubeMusicProvider, parser};
use crate::ProviderError;
use crate::shared::MAX_SUGGESTIONS;
use serde_json::json;

impl YouTubeMusicProvider {
    pub(super) async fn load_suggestions(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let body = self
            .innertube
            .post_ytm(
                "music/get_search_suggestions",
                json!({ "input": trimmed }),
                None,
            )
            .await?;
        Ok(parser::parse_search_suggestions(&body, MAX_SUGGESTIONS))
    }
}
