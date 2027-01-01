//! Windows native dialogs (`rfd`), Explorer reveal (`SHOpenFolderAndSelectItems`),
//! `ShellExecuteW`, and Win32 `MessageBoxW` for fatal startup errors.

use crate::commands::error::CommandError;
use crate::platform::paths;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use tracing::error;
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize};
use windows::Win32::UI::Shell::{
    ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    IDYES, MB_ICONERROR, MB_ICONWARNING, MB_OK, MB_YESNO, MessageBoxW, SW_SHOWNORMAL,
};
use windows::core::{PCWSTR, w};

fn to_wide_null(s: impl AsRef<OsStr>) -> Vec<u16> {
    s.as_ref().encode_wide().chain(std::iter::once(0)).collect()
}

fn parse_filter_extensions(filter: &str) -> (String, Vec<String>) {
    let (globs, label) = match filter.split_once('|') {
        Some((g, l)) => (g, l.trim().to_string()),
        None => (filter, "Files".to_string()),
    };
    let exts: Vec<String> = globs
        .split_whitespace()
        .filter_map(|token| {
            let trimmed = token
                .trim()
                .trim_start_matches("*.")
                .trim_start_matches('.');
            (!trimmed.is_empty() && trimmed != "*").then(|| trimmed.to_ascii_lowercase())
        })
        .collect();
    (label, exts)
}

fn dialog(title: &str, start: Option<PathBuf>) -> rfd::FileDialog {
    let dialog = rfd::FileDialog::new().set_title(title);
    match start {
        Some(dir) => dialog.set_directory(dir),
        None => dialog,
    }
}

fn music_dir() -> Option<PathBuf> {
    paths::default_music_dir().or_else(paths::home_dir)
}

fn path_text(path: PathBuf) -> String {
    domain::paths::strip_verbatim_prefix(path)
        .to_string_lossy()
        .into_owned()
}

pub fn pick_folder() -> Result<Option<String>, CommandError> {
    let picked = dialog("Choose a music folder", music_dir()).pick_folder();
    Ok(picked.map(path_text))
}

pub fn pick_files() -> Result<Vec<String>, CommandError> {
    let picked = dialog("Choose audio files", music_dir())
        .add_filter("Audio files", domain::paths::AUDIO_EXTENSIONS)
        .pick_files();
    Ok(picked
        .unwrap_or_default()
        .into_iter()
        .map(path_text)
        .collect())
}

pub fn pick_image_file() -> Result<Option<String>, CommandError> {
    let pictures = paths::default_pictures_dir().or_else(paths::home_dir);
    let picked = dialog("Choose a wallpaper or animated video background", pictures)
        .add_filter(
            "Images and video",
            &["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"],
        )
        .pick_file();
    Ok(picked.map(path_text))
}

pub fn pick_single_audio_file() -> Result<Option<String>, CommandError> {
    let picked = dialog("Choose a source file to transcode", music_dir())
        .add_filter("Audio files", domain::paths::AUDIO_EXTENSIONS)
        .pick_file();
    Ok(picked.map(path_text))
}

#[expect(clippy::unnecessary_wraps, reason = "on Linux the dialog can fail")]
pub(super) fn pick_save_destination(
    default_name: &str,
    extension: &str,
) -> Result<Option<String>, CommandError> {
    let ext = extension.trim_start_matches('.');
    let mut dialog = dialog("Choose where to save", paths::home_dir()).set_file_name(default_name);
    if !ext.is_empty() {
        dialog = dialog.add_filter(format!("Files (*.{ext})"), &[ext]);
    }
    Ok(dialog.save_file().map(path_text))
}

pub fn pick_custom_file(title: &str, filter: &str) -> Result<Option<String>, CommandError> {
    let mut dialog = dialog(title, paths::home_dir());
    let (label, exts) = parse_filter_extensions(filter);
    if !exts.is_empty() {
        dialog = dialog.add_filter(label, &exts);
    }
    Ok(dialog.pick_file().map(path_text))
}

/// Opens a folder or an address with the program Windows has for it.
fn shell_open(target: impl AsRef<OsStr>) -> bool {
    let target = to_wide_null(target);
    // SAFETY: `target` is NUL-terminated UTF-16 valid for the call duration.
    let res = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(target.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    (res.0 as isize) > 32
}

fn select_in_explorer(file: &Path) -> bool {
    // SAFETY: COM apartment initialized on this blocking thread; PIDL is freed before exit.
    unsafe {
        let co_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let wide = to_wide_null(file);
        let pidl = ILCreateFromPathW(PCWSTR(wide.as_ptr()));
        let opened = !pidl.is_null() && {
            let res = SHOpenFolderAndSelectItems(pidl, None, 0).is_ok();
            ILFree(Some(pidl));
            res
        };
        if co_ok {
            CoUninitialize();
        }
        opened
    }
}

pub(super) fn show_in_file_manager(file: Option<&Path>, folder: &Path) -> Result<(), CommandError> {
    if file.is_some_and(select_in_explorer) || shell_open(folder) {
        return Ok(());
    }
    Err(CommandError::internal(
        "Failed to open the folder in File Explorer",
    ))
}

pub fn open_external_url(url: &str) -> Result<(), CommandError> {
    if shell_open(url) {
        return Ok(());
    }
    Err(CommandError::internal(
        "Failed to open the link in the browser",
    ))
}

pub fn report_fatal_startup_error(message: &str) {
    error!("Fatal error while starting Auralune: {message}");
    eprintln!("Auralune: {message}");
    let text = format!("Auralune cannot start:\n\n{message}");
    let wide_text = to_wide_null(text);
    // SAFETY: `wide_text` and literal title are NUL-terminated UTF-16 strings.
    unsafe {
        let _ = MessageBoxW(
            None,
            PCWSTR(wide_text.as_ptr()),
            w!("Auralune"),
            MB_OK | MB_ICONERROR,
        );
    }
}

/// Asks a yes-or-no question before the app window exists. `false` when it could not be asked.
/// `yes` is the label of the button that agrees, where the system lets it be named.
pub fn ask_at_startup(question: &str, _yes: &str) -> bool {
    let wide_text = to_wide_null(question);
    // SAFETY: `wide_text` and literal title are NUL-terminated UTF-16 strings.
    let answer = unsafe {
        MessageBoxW(
            None,
            PCWSTR(wide_text.as_ptr()),
            w!("Aura-Lune"),
            MB_YESNO | MB_ICONWARNING,
        )
    };
    answer == IDYES
}
