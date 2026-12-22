//! Unix private per-user directories for files that must not live in the shared `/tmp`.
//!
//! Another system user can create a predictable path such as `/tmp/auralune/models` first
//! and plant files there (an AI model, a cached stem). Every directory created here has
//! mode `0700` and is verified (owner, not a link, no access for others) before use.

use std::ffi::OsString;
use std::fs;
use std::io;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tracing::{error, warn};

static CURRENT_UID_CACHE: OnceLock<Option<u32>> = OnceLock::new();
static FALLBACK_BASE_CACHE: OnceLock<PathBuf> = OnceLock::new();

/// How many fresh `mkdtemp`-style names are tried when the preferred directory is taken.
const FRESH_DIR_ATTEMPTS: u32 = 16;

/// UID of the current process (the owner of `/proc/self`), without `unsafe` or a libc dependency.
pub fn current_uid() -> Option<u32> {
    *CURRENT_UID_CACHE.get_or_init(|| fs::metadata("/proc/self").ok().map(|m| m.uid()))
}

/// Creates the `0700` directory and checks that it is a private directory of the current user.
pub fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    match fs::DirBuilder::new().mode(0o700).create(dir) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    let meta = fs::symlink_metadata(dir)?;
    if !meta.file_type().is_dir() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{} is not a directory", dir.display()),
        ));
    }
    if Some(meta.uid()) != current_uid() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            format!("{} is owned by another user", dir.display()),
        ));
    }
    if meta.mode() & 0o077 != 0 {
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

/// Last-resort base directory for app data when neither the XDG variables nor `HOME` are set.
///
/// Resolved once per process so that every caller sees the same directory.
pub fn fallback_base_dir() -> PathBuf {
    FALLBACK_BASE_CACHE
        .get_or_init(|| {
            resolve_fallback_base_dir(std::env::var_os("XDG_RUNTIME_DIR"), &std::env::temp_dir())
        })
        .clone()
}

/// Picks the fallback base: `$XDG_RUNTIME_DIR/auralune` (already private to the user), else a
/// verified `<temp_root>/auralune-<uid>`, else a freshly created `0700` directory under `temp_root`.
pub fn resolve_fallback_base_dir(xdg_runtime_dir: Option<OsString>, temp_root: &Path) -> PathBuf {
    if let Some(dir) = xdg_runtime_dir.filter(|d| Path::new(d).is_absolute()) {
        return PathBuf::from(dir).join("auralune");
    }
    let uid = current_uid().unwrap_or(0);
    let preferred = temp_root.join(format!("auralune-{uid}"));
    let Err(e) = ensure_private_dir(&preferred) else {
        return preferred;
    };
    warn!(
        "Refusing {} as the fallback data directory ({e}); creating a fresh one",
        preferred.display()
    );
    let pid = std::process::id();
    for attempt in 0..FRESH_DIR_ATTEMPTS {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.subsec_nanos())
            .unwrap_or(0);
        let candidate = temp_root.join(format!("auralune-{uid}-{pid}-{nanos:08x}-{attempt}"));
        // `create` (not `create_all`) fails on an existing path, so a pre-planted one is never reused.
        if fs::DirBuilder::new().mode(0o700).create(&candidate).is_ok() {
            return candidate;
        }
    }
    error!(
        "Could not create a private fallback data directory under {}",
        temp_root.display()
    );
    preferred
}
