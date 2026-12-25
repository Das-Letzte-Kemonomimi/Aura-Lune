use auralune_desktop::commands::integrations::search::secrets::write_private_file_0600;
use auralune_desktop::commands::library_refresh::validate_library_folder;

fn unique_temp_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "auralune_win_compat_{name}_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn test_validate_library_folder_strips_verbatim_prefix() {
    let dir = unique_temp_dir("lib_folder");
    let canonical = validate_library_folder(&dir).expect("temp dir should be valid");
    let rendered = canonical.to_string_lossy();
    assert!(
        !rendered.starts_with(r"\\?\"),
        "validate_library_folder must strip verbatim prefix, got: {rendered}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn test_write_private_file_0600_creates_and_overwrites() {
    let dir = unique_temp_dir("secrets");
    let path = dir.join(".secrets.json");
    write_private_file_0600(&path, br#"{"a":"1"}"#, "write first").expect("first write");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), r#"{"a":"1"}"#);
    write_private_file_0600(&path, br#"{"a":"2"}"#, "overwrite second").expect("second write");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), r#"{"a":"2"}"#);
    let _ = std::fs::remove_dir_all(&dir);
}
