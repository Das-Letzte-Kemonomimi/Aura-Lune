//! The YouTube sign-in as a cookie file for yt-dlp.
//!
//! yt-dlp writes its cookies back when it ends, which may be long after a sign-out or a change of
//! account. So each run gets a copy of its own, and what it changed is taken over only while the
//! sign-in it was copied from is still there.

use super::secrets::write_private_file_0600;
use crate::commands::error::CommandError;
use crate::platform::secrets::open_private_file_create_new;
use audio_engine::sync::LockExt;
use providers::youtube::innertube::{extract_sapisid, to_cookie_header, to_netscape_cookies_txt};
use providers::youtube::{YtDlpRequest, run_ytdlp_command};
use providers::{ProviderError, ResolvedStream};
use std::collections::BTreeSet;
use std::hash::BuildHasher;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tracing::warn;

/// The cookie files somebody is signed in with. Held while such a file is read, written or removed.
static SIGNED_IN: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

/// Holds one folder per run, beside the cookie file.
const COPIES_DIR: &str = "yt-dlp-runs";

fn copies_dir(cookies_file: &Path) -> PathBuf {
    cookies_file.with_file_name(COPIES_DIR)
}

/// Saves the cookies of a new sign-in.
pub fn store(cookies_file: &Path, raw_cookie: &str) -> Result<(), CommandError> {
    let _signed_in = SIGNED_IN.lock_safe();
    write(cookies_file, raw_cookie)
}

fn write(cookies_file: &Path, raw_cookie: &str) -> Result<(), CommandError> {
    write_private_file_0600(
        cookies_file,
        to_netscape_cookies_txt(raw_cookie).as_bytes(),
        "Failed to store provider cookie file",
    )
}

/// Lets yt-dlp use the sign-in. An existing file is kept: yt-dlp may have refreshed it.
pub fn activate(cookies_file: &Path, raw_cookie: &str) {
    let mut signed_in = SIGNED_IN.lock_safe();
    if !cookies_file.exists()
        && let Err(e) = write(cookies_file, raw_cookie)
    {
        warn!("{e}");
    }
    signed_in.insert(cookies_file.to_path_buf());
}

/// Ends the use of the sign-in, and removes the file unless `keep_file`.
pub fn deactivate(cookies_file: &Path, keep_file: bool) {
    let mut signed_in = SIGNED_IN.lock_safe();
    signed_in.remove(cookies_file);
    if keep_file {
        return;
    }
    if let Err(e) = std::fs::remove_file(cookies_file)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        warn!("Could not remove the YouTube cookie file: {e}");
    }
}

/// Removes the copies of runs that a crash cut short. Only for the start, before any run.
pub fn remove_leftover_copies(cookies_file: &Path) {
    if let Err(e) = std::fs::remove_dir_all(copies_dir(cookies_file))
        && e.kind() != std::io::ErrorKind::NotFound
    {
        warn!("Could not remove old copies of the YouTube cookies: {e}");
    }
}

/// The cookies of one yt-dlp run, removed when dropped. In a folder of its own: a part of yt-dlp
/// that outlives a cancel cannot write the file again once the folder is gone.
pub struct CookieCopy {
    cookies_file: PathBuf,
    dir: PathBuf,
    file: PathBuf,
    original: Vec<u8>,
}

impl CookieCopy {
    /// `None` when nobody is signed in.
    pub async fn of(cookies_file: &Path) -> Option<Self> {
        let cookies_file = cookies_file.to_path_buf();
        let made = tokio::task::spawn_blocking(move || Self::create(cookies_file)).await;
        match made {
            Ok(Ok(copy)) => copy,
            Ok(Err(e)) => {
                warn!("Running yt-dlp signed out, its copy of the cookies failed: {e}");
                None
            }
            Err(e) => {
                warn!("Running yt-dlp signed out, its copy of the cookies failed: {e}");
                None
            }
        }
    }

    fn create(cookies_file: PathBuf) -> std::io::Result<Option<Self>> {
        let original = {
            let signed_in = SIGNED_IN.lock_safe();
            if !signed_in.contains(&cookies_file) {
                return Ok(None);
            }
            std::fs::read(&cookies_file)?
        };
        let id = std::hash::RandomState::new().hash_one(std::process::id());
        let dir = copies_dir(&cookies_file).join(format!("{id:016x}"));
        std::fs::create_dir_all(&dir)?;
        // From here on the folder goes with the value, also when writing fails.
        let copy = Self {
            file: dir.join("cookies.txt"),
            cookies_file,
            dir,
            original,
        };
        open_private_file_create_new(&copy.file)?.write_all(&copy.original)?;
        Ok(Some(copy))
    }

    pub fn path(&self) -> &Path {
        &self.file
    }

    /// Takes over what yt-dlp changed, unless the listener signed out or in again meanwhile. Only
    /// for a run that ended by itself.
    pub async fn keep_refreshed(self) {
        let _ = tokio::task::spawn_blocking(move || {
            if let Err(e) = self.copy_back() {
                warn!("Could not keep the refreshed YouTube cookies: {e}");
            }
        })
        .await;
    }

    fn copy_back(&self) -> Result<(), CommandError> {
        let refreshed = std::fs::read(&self.file)?;
        if refreshed == self.original || !holds_sign_in(&refreshed) {
            return Ok(());
        }
        let signed_in = SIGNED_IN.lock_safe();
        let unchanged = signed_in.contains(&self.cookies_file)
            && std::fs::read(&self.cookies_file).is_ok_and(|now| now == self.original);
        if !unchanged {
            return Ok(());
        }
        write_private_file_0600(
            &self.cookies_file,
            &refreshed,
            "Failed to store provider cookie file",
        )
    }
}

impl Drop for CookieCopy {
    fn drop(&mut self) {
        if let Err(e) = std::fs::remove_dir_all(&self.dir)
            && e.kind() != std::io::ErrorKind::NotFound
        {
            warn!("Could not remove a copy of the YouTube cookies: {e}");
        }
    }
}

fn holds_sign_in(cookies: &[u8]) -> bool {
    let text = String::from_utf8_lossy(cookies);
    extract_sapisid(&to_cookie_header(&text)).is_some()
}

/// Runs yt-dlp for playback with a private copy of the cookies `request` names.
pub async fn run_with_cookie_copy(
    cmd: tokio::process::Command,
    request: &YtDlpRequest<'_>,
) -> Result<ResolvedStream, ProviderError> {
    let copy = match request.cookies_path {
        Some(cookies_file) => CookieCopy::of(cookies_file).await,
        None => None,
    };
    let request = YtDlpRequest {
        cookies_path: copy.as_ref().map(CookieCopy::path),
        ..*request
    };
    let outcome = run_ytdlp_command(cmd, &request).await;
    if let Some(copy) = copy
        && outcome.is_ok()
    {
        copy.keep_refreshed().await;
    }
    outcome
}
