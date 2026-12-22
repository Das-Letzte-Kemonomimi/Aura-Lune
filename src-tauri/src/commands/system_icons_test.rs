use super::{app_icon_bytes, normalize_icon_style};

#[test]
fn test_normalize_icon_style_defaults_to_lineout() {
    assert_eq!(normalize_icon_style("classic"), "classic");
    assert_eq!(normalize_icon_style("lineout"), "lineout");
    assert_eq!(normalize_icon_style(""), "lineout");
    assert_eq!(normalize_icon_style("unknown"), "lineout");
}

#[test]
fn test_app_icon_bytes_decodes_distinct_styles() {
    let lineout = app_icon_bytes("lineout");
    let classic = app_icon_bytes("classic");
    let fallback = app_icon_bytes("anything_else");

    assert_eq!(fallback, lineout);
    assert_ne!(lineout, classic);
    assert!(tauri::image::Image::from_bytes(lineout).is_ok());
    assert!(tauri::image::Image::from_bytes(classic).is_ok());
}
