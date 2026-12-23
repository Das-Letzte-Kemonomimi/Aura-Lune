//! Its own test binary because it changes `$HOME`, which other tests read.

#![cfg(unix)]

use downloads::validate_safe_destination_path;
use std::fs;

#[test]
fn test_destination_policy_follows_a_symlinked_home() {
    use std::os::unix::fs::symlink;

    let base = std::env::temp_dir().join(format!("auralune_linked_home_{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(base.join("var_home/.local/share")).unwrap();
    let base = base.canonicalize().unwrap();
    let real_home = base.join("var_home");
    let home = base.join("home");
    symlink(&real_home, &home).unwrap();
    // SAFETY: this is the only test in the binary and it starts no threads.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::remove_var("XDG_DATA_HOME");
        std::env::remove_var("XDG_CACHE_HOME");
    }

    for spelling in [&home, &real_home] {
        let allowed = |p: &str| validate_safe_destination_path(&spelling.join(p)).is_ok();
        assert!(allowed("Music/x.flac"));
        assert!(allowed(".local/share/auralune/models/htdemucs_v4.onnx"));
        assert!(!allowed(".bashrc"));
        assert!(!allowed(".config/autostart/x.desktop"));
    }

    let _ = fs::remove_dir_all(base);
}
