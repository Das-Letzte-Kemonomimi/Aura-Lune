//! Installed fonts, for the UI font setting.

use super::error::CommandError;

pub use crate::platform::fonts::parse_font_families;

/// Lists the locally installed font families.
#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<String>, CommandError> {
    crate::platform::fonts::list_system_fonts().await
}
