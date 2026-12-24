//! Writing files so that a reader, or a crash, never sees half of one.

use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// A new file next to the one it will replace. Dropped without [`Self::persist`], it is removed.
pub struct StagedFile {
    path: PathBuf,
    persisted: bool,
}

impl StagedFile {
    /// Picks a free name beside `target`, on the same file system. Nothing is created yet.
    /// The cache clean-ups skip names with `.tmp.` in them.
    pub fn beside(target: &Path) -> Self {
        static SEQ: AtomicU64 = AtomicU64::new(1);
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let name = target.file_name().unwrap_or_default().to_string_lossy();
        Self {
            path: target.with_file_name(format!("{name}.tmp.{}.{seq}", std::process::id())),
            persisted: false,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Moves the file to `target`, replacing what is there. Close it first: Windows does not
    /// rename open files.
    pub fn persist(mut self, target: &Path) -> io::Result<()> {
        std::fs::rename(&self.path, target)?;
        self.persisted = true;
        Ok(())
    }
}

impl Drop for StagedFile {
    fn drop(&mut self) {
        if !self.persisted {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// Replaces `path` with `bytes` in one step. Creates its folder when missing.
pub fn write_atomic(path: &Path, bytes: impl AsRef<[u8]>) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let staged = StagedFile::beside(path);
    std::fs::write(staged.path(), bytes)?;
    staged.persist(path)
}

/// [`write_atomic`] on a blocking thread, for async code.
pub async fn write_atomic_async(
    path: PathBuf,
    bytes: impl AsRef<[u8]> + Send + 'static,
) -> io::Result<()> {
    tokio::task::spawn_blocking(move || write_atomic(&path, bytes))
        .await
        .map_err(io::Error::other)?
}
