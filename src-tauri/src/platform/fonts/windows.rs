//! Windows font enumeration via DirectWrite (`IDWriteFactory::GetSystemFontCollection`).

use super::parse_font_families;
use crate::commands::error::CommandError;
use windows::Win32::Graphics::DirectWrite::{
    DWRITE_FACTORY_TYPE_SHARED, DWriteCreateFactory, IDWriteFactory, IDWriteFontCollection,
};
use windows::core::{BOOL, w};

fn enumerate_directwrite_families() -> Result<Vec<String>, CommandError> {
    // SAFETY: Standard DirectWrite factory creation and read-only system font collection query.
    unsafe {
        let factory: IDWriteFactory =
            DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).map_err(|e| {
                CommandError::internal(format!("Failed to create DirectWrite factory: {e}"))
            })?;
        let mut collection: Option<IDWriteFontCollection> = None;
        factory
            .GetSystemFontCollection(&mut collection, false)
            .map_err(|e| {
                CommandError::internal(format!(
                    "Failed to read Windows system font collection: {e}"
                ))
            })?;
        let Some(collection) = collection else {
            return Ok(Vec::new());
        };

        let count = collection.GetFontFamilyCount();
        let mut names = Vec::with_capacity(count as usize);
        for i in 0..count {
            let Ok(family) = collection.GetFontFamily(i) else {
                continue;
            };
            let Ok(localized) = family.GetFamilyNames() else {
                continue;
            };
            let mut idx: u32 = 0;
            let mut exists = BOOL(0);
            let target_idx = if localized
                .FindLocaleName(w!("en-us"), &mut idx, &mut exists)
                .is_ok()
                && exists.as_bool()
            {
                idx
            } else if localized.GetCount() > 0 {
                0
            } else {
                continue;
            };
            let Ok(len) = localized.GetStringLength(target_idx) else {
                continue;
            };
            let mut buf = vec![0u16; (len as usize) + 1];
            if localized.GetString(target_idx, &mut buf).is_ok()
                && let Some(nul) = buf.iter().position(|&c| c == 0)
            {
                names.push(String::from_utf16_lossy(&buf[..nul]));
            }
        }
        Ok(parse_font_families(&names.join("\n")))
    }
}

/// Lists the locally installed font families.
pub async fn list_system_fonts() -> Result<Vec<String>, CommandError> {
    tokio::task::spawn_blocking(enumerate_directwrite_families)
        .await
        .map_err(|e| CommandError::internal(format!("Font enumeration task failed: {e}")))?
}
