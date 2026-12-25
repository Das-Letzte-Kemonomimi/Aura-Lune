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

/// Resolves the symlinks of the nearest existing ancestor (the target file usually
/// does not exist yet) and appends the remaining components.
///
/// Inspects entries with `symlink_metadata` so dangling symlinks are detected and rejected
/// rather than treated as missing files.
pub fn resolve_for_write(path: &Path) -> io::Result<PathBuf> {
    let mut existing = path;
    let mut rest = Vec::new();
    loop {
        match std::fs::symlink_metadata(existing) {
            Ok(meta) => {
                let canonical = existing.canonicalize().map_err(|e| {
                    let reason = if meta.file_type().is_symlink() {
                        "dangling or unresolvable symlink"
                    } else {
                        "path cannot be resolved"
                    };
                    io::Error::new(e.kind(), format!("{reason} ({e})"))
                })?;
                let mut resolved = domain::paths::strip_verbatim_prefix(canonical);
                resolved.extend(rest.into_iter().rev());
                return Ok(resolved);
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                match (existing.parent(), existing.file_name()) {
                    (Some(parent), Some(name)) if !parent.as_os_str().is_empty() => {
                        rest.push(name);
                        existing = parent;
                    }
                    _ => return Ok(path.to_path_buf()),
                }
            }
            Err(err) => {
                return Err(io::Error::new(
                    err.kind(),
                    format!("cannot inspect path ({err})"),
                ));
            }
        }
    }
}
