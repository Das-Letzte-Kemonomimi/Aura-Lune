//! The Recap share card export: only real PNGs, only `.png` targets, only writable places.

use auralune_desktop::commands::recap::{decode_recap_png, write_recap_png};
use base64::Engine;

const PNG_HEADER: &[u8] = &[
    0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', 0, 0, 0, 13,
];

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[test]
fn decodes_a_png_data_url_and_bare_base64() {
    let data_url = format!("data:image/png;base64,{}", b64(PNG_HEADER));
    assert_eq!(decode_recap_png(&data_url).unwrap(), PNG_HEADER);
    assert_eq!(decode_recap_png(&b64(PNG_HEADER)).unwrap(), PNG_HEADER);
}

#[test]
fn refuses_data_that_is_not_a_png() {
    assert!(decode_recap_png(&b64(b"GIF89a....")).is_err());
    assert!(decode_recap_png("not base64 at all!").is_err());
    assert!(decode_recap_png("").is_err());
}

#[test]
fn writes_only_png_files_inside_allowed_places() {
    let dir = std::env::temp_dir().join(format!("auralune_recap_export_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();

    let target = dir.join("recap.png");
    write_recap_png(&target, PNG_HEADER).unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), PNG_HEADER);

    let wrong_ext = dir.join("recap.jpg");
    assert!(write_recap_png(&wrong_ext, PNG_HEADER).is_err());
    assert!(!wrong_ext.exists());

    assert!(write_recap_png(std::path::Path::new("/etc/auralune-recap.png"), PNG_HEADER).is_err());
    let _ = std::fs::remove_dir_all(&dir);
}
