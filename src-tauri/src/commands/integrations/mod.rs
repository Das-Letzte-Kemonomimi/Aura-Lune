//! External integrations: ListenBrainz, Last.fm, and Discord RPC.

mod scrobbling;
pub mod search;

pub use scrobbling::*;
pub use search::*;

use super::error::CommandError;
use crate::AppState;
use desktop_integration::{DEFAULT_DISCORD_CLIENT_ID, DiscordRpcStatus};
use tauri::State;
use tracing::info;

#[tauri::command]
pub fn get_discord_rpc_status(
    state: State<'_, AppState>,
) -> Result<DiscordRpcStatus, CommandError> {
    let discord = state.integrations.discord_rpc.as_ref();
    Ok(discord.map_or_else(
        || DiscordRpcStatus {
            enabled: false,
            connected: false,
            client_id: DEFAULT_DISCORD_CLIENT_ID.to_string(),
            current_activity: None,
        },
        |discord| discord.get_status(),
    ))
}

#[tauri::command]
pub async fn set_discord_rpc_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_discord_rpc_enabled({enabled})");
    if let Some(discord) = &state.integrations.discord_rpc {
        discord.set_enabled(enabled);
    }
    Ok(state
        .db
        .set_app_setting("discord_rpc_enabled", &enabled.to_string())
        .await?)
}

#[tauri::command]
pub async fn set_discord_rpc_client_id(
    client_id: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_discord_rpc_client_id('{client_id}')");
    let client_id = client_id.trim();
    if let Some(discord) = &state.integrations.discord_rpc {
        discord.set_client_id(client_id.to_string());
    }
    Ok(state
        .db
        .set_app_setting("discord_rpc_client_id", client_id)
        .await?)
}
