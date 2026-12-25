use auralune_desktop::commands::integrations::search::secrets::write_private_file_0600;
#[cfg(unix)]
use auralune_desktop::commands::paths::{ensure_writable, ensure_writable_in, in_chosen_folder};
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

/// Fedora Atomic links `/home` to `/var/home`: `$HOME` names the link, targets resolve past it.
#[cfg(unix)]
#[test]
fn ensure_writable_applies_home_rules_when_home_is_a_symlink() {
    use std::os::unix::fs::symlink;

    let temp = TempDir::new("paths_linked_home");
    let base = temp.0.canonicalize().unwrap();
    let real_home = base.join("var_home");
    fs::create_dir_all(real_home.join("Music")).unwrap();
    let home = base.join("home");
    symlink(&real_home, &home).unwrap();
    let app_dirs = [home.join(".local/share/com.auralune.player")];
    let check = |p: PathBuf| ensure_writable_in(&p, Some(&home), &app_dirs);

    for spelling in [&home, &real_home] {
        assert_eq!(
            check(spelling.join("Music/out.flac")).unwrap(),
            real_home.join("Music/out.flac")
        );
        assert!(check(spelling.join(".local/share/com.auralune.player/export.json")).is_ok());
        for hidden in [".bashrc", ".ssh/authorized_keys"] {
            assert!(
                check(spelling.join(hidden)).is_err(),
                "{hidden} must be rejected through {}",
                spelling.display()
            );
        }
        assert!(
            check(spelling.join(".local/share/com.auralune.player/providers/youtube/cookies.txt"))
                .is_err()
        );
    }
}

#[cfg(unix)]
#[test]
fn a_written_file_is_named_through_the_link_the_user_chose() {
    use std::os::unix::fs::symlink;

    let temp = TempDir::new("chosen_folder");
    let base = temp.0.canonicalize().unwrap();
    let (real, link) = (base.join("real"), base.join("link"));
    fs::create_dir_all(&real).unwrap();
    symlink(&real, &link).unwrap();

    assert_eq!(
        in_chosen_folder(&link.join("song.opus"), real.join("song (2).opus")),
        link.join("song (2).opus")
    );
    // The chosen name was itself a link into another folder.
    assert_eq!(
        in_chosen_folder(&base.join("song.opus"), real.join("song.opus")),
        real.join("song.opus")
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
