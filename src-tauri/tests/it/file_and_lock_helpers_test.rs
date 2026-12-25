use auralune_desktop::fs_util::{StagedFile, write_atomic};
use auralune_desktop::single_flight::SingleFlightLocks;
use std::path::{Path, PathBuf};
use std::sync::Arc;

struct TestDir(PathBuf);

impl TestDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("auralune_{name}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn file_names(dir: &Path) -> Vec<String> {
    let entries = std::fs::read_dir(dir).unwrap();
    entries
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect()
}

#[test]
fn write_atomic_creates_the_folder_and_replaces_the_file() {
    let dir = TestDir::new("files_1");
    let path = dir.path().join("cache").join("meta.json");
    write_atomic(&path, "old").unwrap();
    write_atomic(&path, "new").unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
    assert_eq!(file_names(path.parent().unwrap()), ["meta.json"]);
}

#[test]
fn a_staged_file_that_is_not_persisted_leaves_nothing_behind() {
    let dir = TestDir::new("files_2");
    let target = dir.path().join("cover.jpg");
    std::fs::write(&target, "kept").unwrap();
    let staged = StagedFile::beside(&target);
    std::fs::write(staged.path(), "half").unwrap();
    drop(staged);
    assert_eq!(file_names(dir.path()), ["cover.jpg"]);
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "kept");
}

#[test]
fn a_failed_write_atomic_removes_its_staged_file() {
    let dir = TestDir::new("files_3");
    // A folder with something in it cannot be replaced by a file.
    let target = dir.path().join("taken");
    std::fs::create_dir(&target).unwrap();
    std::fs::write(target.join("inside"), "x").unwrap();
    assert!(write_atomic(&target, "x").is_err());
    assert_eq!(file_names(dir.path()), ["taken"]);
}

#[test]
fn single_flight_shares_a_lock_per_key_while_it_is_held() {
    let locks = SingleFlightLocks::<String>::default();
    let first = locks.get("a");
    assert!(Arc::ptr_eq(&first, &locks.get("a")));
    assert!(!Arc::ptr_eq(&first, &locks.get("b")));
}
