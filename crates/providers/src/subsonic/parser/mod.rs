//! Pure JSON parsers for Subsonic / OpenSubsonic REST API (`f=json`).

mod browse;
mod details;
mod items;

use crate::ProviderError;
use crate::model::{
    BrowseCategory, BrowseSection, CatalogItem, CatalogItemKind, CollectionDetail,
    build_provider_cover_url,
};
pub use browse::*;
pub use details::*;
pub use items::*;
use serde_json::Value;

const PROVIDER_ID: &str = "navidrome";

pub fn unwrap_subsonic_response(body: &Value) -> Result<&Value, ProviderError> {
    let root = body.get("subsonic-response").ok_or_else(|| {
        ProviderError::Network("Invalid Subsonic response: missing 'subsonic-response'".to_string())
    })?;
    let status = root.get("status").and_then(Value::as_str).unwrap_or("");
    if status == "failed" {
        let err = root.get("error");
        let code = err.and_then(|e| e.get("code")).and_then(Value::as_u64);
        let msg = err
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("Subsonic request failed");
        return match code {
            Some(40) | Some(41) | Some(50) => Err(ProviderError::Auth(format!(
                "Navidrome authentication error: {msg}"
            ))),
            Some(70) => Err(ProviderError::NotFound(msg.to_string())),
            _ => Err(ProviderError::Network(format!("Navidrome error: {msg}"))),
        };
    }
    if status != "ok" {
        return Err(ProviderError::Network(format!(
            "Unexpected Subsonic status: '{status}'"
        )));
    }
    Ok(root)
}
