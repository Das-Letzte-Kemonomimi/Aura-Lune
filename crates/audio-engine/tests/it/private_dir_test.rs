use audio_engine::private_dir::ensure_private_dir;
#[cfg(unix)]
use audio_engine::private_dir::{current_uid, resolve_fallback_base_dir};
#[cfg(unix)]
use std::ffi::OsString;
use std::fs;
use std::path::PathBuf;

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "auralune_private_dir_test_{name}_{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("scratch dir");
    dir
}

#[test]
fn ensures_a_private_directory_exists_and_is_a_dir() {
    let temp_root = scratch("portable");
    let target = temp_root.join("private_sub");
    ensure_private_dir(&target).expect("ensure_private_dir");
    assert!(target.is_dir());
    let _ = fs::remove_dir_all(&temp_root);
}

#[cfg(unix)]
#[test]
fn prefers_the_user_runtime_dir() {
    let temp_root = scratch("runtime");
    let base = resolve_fallback_base_dir(Some(OsString::from("/run/user/4242")), &temp_root);
    assert_eq!(base, PathBuf::from("/run/user/4242/auralune"));
    let _ = fs::remove_dir_all(&temp_root);
}

#[cfg(unix)]
#[test]
fn ignores_a_relative_runtime_dir() {
    let temp_root = scratch("relative");
    let base = resolve_fallback_base_dir(Some(OsString::from("relative/run")), &temp_root);
    assert!(base.starts_with(&temp_root));
    let _ = fs::remove_dir_all(&temp_root);
}

#[cfg(unix)]
#[test]
fn creates_a_private_per_user_dir_without_a_runtime_dir() {
    use std::os::unix::fs::MetadataExt;
    let temp_root = scratch("per_user");
    let base = resolve_fallback_base_dir(None, &temp_root);

    let uid = current_uid().expect("uid");
    assert_eq!(base, temp_root.join(format!("auralune-{uid}")));
    let meta = fs::symlink_metadata(&base).unwrap();
    assert!(meta.is_dir());
    assert_eq!(meta.mode() & 0o777, 0o700);
    let _ = fs::remove_dir_all(&temp_root);
}

#[cfg(unix)]
#[test]
fn never_reuses_a_planted_per_user_path() {
    use std::os::unix::fs::{MetadataExt, symlink};
    let temp_root = scratch("planted");
    let uid = current_uid().expect("uid");
    let planted_target = temp_root.join("attacker");
    fs::create_dir(&planted_target).unwrap();
    let preferred = temp_root.join(format!("auralune-{uid}"));
    symlink(&planted_target, &preferred).unwrap();

    let base = resolve_fallback_base_dir(None, &temp_root);

    assert_ne!(base, preferred);
    assert!(base.starts_with(&temp_root));
    let meta = fs::symlink_metadata(&base).unwrap();
    assert!(meta.is_dir());
    assert_eq!(meta.mode() & 0o777, 0o700);
    let _ = fs::remove_dir_all(&temp_root);
}
