//! Online AutoEQ catalog: the AutoEq index and the 10-band profile of one headphone.
//!
//! All traffic stays in Rust (`metadata::autoeq`). Nothing is downloaded until the user asks:
//! `autoeq_refresh_catalog` is the only command that fetches the index, and
//! `autoeq_fetch_profile` the only one that fetches a profile. The UI never sends a path; it
//! names an entry of the cached index (source, rig, form, name), and the client requests nothing
//! else.

use super::error::CommandError;
use crate::AppState;
use ::domain::autoeq::{AutoEqForm, AutoEqPage, AutoEqQuery, FixedBandProfile};
use ::metadata::autoeq::CatalogStatus;
use tauri::State;
use tracing::info;

fn parse_form(name: &str) -> Result<AutoEqForm, CommandError> {
    AutoEqForm::from_name(name)
        .ok_or_else(|| CommandError::validation(format!("Unknown headphone type: {name}")))
}

/// State of the cached catalog (never touches the network).
#[tauri::command]
pub async fn autoeq_catalog_status(
    state: State<'_, AppState>,
) -> Result<CatalogStatus, CommandError> {
    Ok(state.autoeq.status().await)
}

/// Downloads the index and replaces the cache.
#[tauri::command]
pub async fn autoeq_refresh_catalog(
    state: State<'_, AppState>,
) -> Result<CatalogStatus, CommandError> {
    info!("Tauri command: autoeq_refresh_catalog");
    state
        .autoeq
        .refresh()
        .await
        .map_err(|e| CommandError::from(e).context("Failed to download the AutoEQ catalog"))?;
    Ok(state.autoeq.status().await)
}

/// One page of search results from the cached index.
#[tauri::command]
pub async fn autoeq_search_catalog(
    query: String,
    form: Option<String>,
    source: Option<String>,
    offset: u32,
    limit: u32,
    state: State<'_, AppState>,
) -> Result<AutoEqPage, CommandError> {
    if state.autoeq.cached_index().await.is_none() {
        return Err(CommandError::not_found(
            "The AutoEQ catalog has not been downloaded yet",
        ));
    }
    let query = AutoEqQuery {
        text: query,
        form: form.as_deref().map(parse_form).transpose()?,
        source: source.filter(|s| !s.is_empty()),
    };
    state
        .autoeq
        .search(&query, offset as usize, limit as usize)
        .await
        .map_err(CommandError::from)
}

/// The 10-band profile of one catalog entry (downloaded once, then cached).
#[tauri::command]
pub async fn autoeq_fetch_profile(
    source: String,
    rig: String,
    form: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<FixedBandProfile, CommandError> {
    let form = parse_form(&form)?;
    info!("Tauri command: autoeq_fetch_profile('{name}')");
    state
        .autoeq
        .fetch_profile(&source, &rig, form, &name)
        .await
        .map_err(|e| CommandError::from(e).context("Failed to load the AutoEQ profile"))
}
