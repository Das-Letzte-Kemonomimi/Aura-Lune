use auralune_desktop::commands::uploads::decode_upload;
use base64::Engine;

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[test]
fn decodes_data_uris_and_bare_base64_up_to_the_limit() {
    let bytes = [7u8; 10];
    assert_eq!(decode_upload(&b64(&bytes), 10, "file").unwrap(), bytes);
    let uri = format!("data:image/png;base64,{}", b64(&bytes));
    assert_eq!(decode_upload(&uri, 10, "file").unwrap(), bytes);
    assert!(decode_upload(&b64(&[7u8; 11]), 10, "file").is_err());
}

#[test]
fn refuses_a_text_that_is_too_long_without_decoding_it() {
    // Not base64: decoding it would complain about the characters, not the length.
    let error = decode_upload(&"!".repeat(100), 10, "file").unwrap_err();
    assert!(error.to_string().contains("too large"), "{error}");
}
