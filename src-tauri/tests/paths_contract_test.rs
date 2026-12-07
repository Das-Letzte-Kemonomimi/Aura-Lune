use auralune_desktop::commands::integrations::search::secrets::write_private_file_0600;
use auralune_desktop::commands::paths::ensure_writable;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

struct TempDir(PathBuf);

impl TempDir {
    fn new(prefix: &str) -> Self {
        let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("auralune_{prefix}_{}_{}", std::process::id(), seq));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
#[test]
fn ensure_writable_rejects_dangling_and_redirected_symlinks() {
    use std::os::unix::fs::symlink;

    let temp = TempDir::new("paths_symlink");
    let dangling = temp.0.join("dangling_out.flac");
    symlink("/etc/auralune-never-write.flac", &dangling).unwrap();
    assert!(
        ensure_writable(&dangling).is_err(),
        "dangling symlink must be rejected by ensure_writable"
    );

    let real_hidden_dir = temp.0.join("target_dir");
    fs::create_dir_all(&real_hidden_dir).unwrap();
    let dangling_dir = temp.0.join("dangling_dir");
    symlink(temp.0.join("missing_target"), &dangling_dir).unwrap();
    assert!(
        ensure_writable(&dangling_dir.join("out.flac")).is_err(),
        "path traversing a dangling symlink directory must be rejected"
    );
}

#[test]
fn write_private_file_0600_writes_content_with_private_mode() {
    let temp = TempDir::new("private_secret");
    let target = temp.0.join("providers").join(".secrets.json");
    write_private_file_0600(&target, br#"{"k":"v"}"#, "test secret write").unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"k":"v"}"#);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&target).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
}
