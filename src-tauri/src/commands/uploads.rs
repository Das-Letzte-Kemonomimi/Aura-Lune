//! Files the UI sends as base64 text.

use super::error::CommandError;
use base64::Engine;

/// Decodes a `data:` URI or bare base64 of at most `max_bytes`. Base64 text is a third longer than
/// what it holds, so a text that is too long is refused before any memory is spent on it.
/// `what` names the file in errors, e.g. `"cover image"`.
pub fn decode_upload(data: &str, max_bytes: usize, what: &str) -> Result<Vec<u8>, CommandError> {
    let payload = data
        .split_once(',')
        .map_or(data, |(_, payload)| payload)
        .trim();
    let too_large = || {
        CommandError::validation(format!(
            "The {what} is too large (max. {} MB)",
            max_bytes / (1024 * 1024)
        ))
    };
    if payload.len() > max_bytes.div_ceil(3) * 4 {
        return Err(too_large());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| CommandError::validation(format!("Invalid data of the {what}: {e}")))?;
    if bytes.len() > max_bytes {
        return Err(too_large());
    }
    Ok(bytes)
}
