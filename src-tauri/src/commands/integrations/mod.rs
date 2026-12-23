//! External integrations: ListenBrainz, Last.fm, Discord RPC and profile backup.

mod backup;
mod scrobbling;
pub mod search;

pub use backup::*;
pub use scrobbling::*;
pub use search::*;

use super::error::CommandError;
use crate::AppState;
use desktop_integration::DEFAULT_DISCORD_CLIENT_ID;
use tauri::State;
use tracing::info;

#[tauri::command]
pub fn get_discord_rpc_status(
    state: State<'_, AppState>,
) -> Result<desktop_integration::DiscordRpcStatus, CommandError> {
    if let Some(discord) = &state.integrations.discord_rpc {
        Ok(discord.get_status())
    } else {
        Ok(desktop_integration::DiscordRpcStatus {
            enabled: false,
            connected: false,
            client_id: DEFAULT_DISCORD_CLIENT_ID.to_string(),
            current_activity: None,
        })
    }
}

#[tauri::command]
pub async fn set_discord_rpc_enabled(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_discord_rpc_enabled({})", enabled);
    if let Some(discord) = &state.integrations.discord_rpc {
        discord.set_enabled(enabled);
    }
    state
        .db
        .set_app_setting(
            "discord_rpc_enabled",
            if enabled { "true" } else { "false" },
        )
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn set_discord_rpc_client_id(
    client_id: String,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    info!("Tauri command: set_discord_rpc_client_id('{}')", client_id);
    let trimmed = client_id.trim();
    if let Some(discord) = &state.integrations.discord_rpc {
        discord.set_client_id(trimmed.to_string());
    }
    state
        .db
        .set_app_setting("discord_rpc_client_id", trimmed)
        .await?;
    Ok(())
}
