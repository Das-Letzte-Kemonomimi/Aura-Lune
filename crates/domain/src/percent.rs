//! Percent-coding of URI segments and query values.

/// Encodes everything but the unreserved characters (letters, digits, `-`, `_`, `.`, `~`).
pub fn encode(raw: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(raw.len());
    for &byte in raw.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
            continue;
        }
        out.push('%');
        out.push(HEX[usize::from(byte >> 4)] as char);
        out.push(HEX[usize::from(byte & 0xf)] as char);
    }
    out
}

/// Decodes `%XX` sequences. `None` for a cut-off or malformed one, and for bytes that are not
/// UTF-8.
pub fn decode(encoded: &str) -> Option<String> {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != b'%' {
            out.push(bytes[i]);
            i += 1;
            continue;
        }
        let high = char::from(*bytes.get(i + 1)?).to_digit(16)?;
        let low = char::from(*bytes.get(i + 2)?).to_digit(16)?;
        out.push((high * 16 + low) as u8);
        i += 3;
    }
    String::from_utf8(out).ok()
}
