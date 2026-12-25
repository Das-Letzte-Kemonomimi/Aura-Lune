//! Windows native dialogs (`rfd`), Explorer reveal (`SHOpenFolderAndSelectItems`),
//! `ShellExecuteW`, and Win32 `MessageBoxW` for fatal startup errors.

use crate::commands::error::CommandError;
use crate::platform::paths;
use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;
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

pub(super) fn pick_folder() -> Result<Option<String>, CommandError> {
    let mut dialog = rfd::FileDialog::new().set_title("Choose a music folder");
    if let Some(dir) = paths::default_music_dir().or_else(paths::home_dir) {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog.pick_folder().map(|p| {
        domain::paths::strip_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    }))
}

pub(super) fn pick_files() -> Result<Vec<String>, CommandError> {
    let mut dialog = rfd::FileDialog::new()
        .set_title("Choose audio files")
        .add_filter("Audio files", domain::paths::AUDIO_EXTENSIONS);
    if let Some(dir) = paths::default_music_dir().or_else(paths::home_dir) {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog
        .pick_files()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            domain::paths::strip_verbatim_prefix(p)
                .to_string_lossy()
                .into_owned()
        })
        .collect())
}

pub(super) fn pick_image_file() -> Result<Option<String>, CommandError> {
    let mut dialog = rfd::FileDialog::new()
        .set_title("Choose a wallpaper or animated video background")
        .add_filter(
            "Images and video",
            &["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"],
        );
    if let Some(dir) = paths::default_pictures_dir().or_else(paths::home_dir) {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog.pick_file().map(|p| {
        domain::paths::strip_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    }))
}

pub(super) fn pick_single_audio_file() -> Result<Option<String>, CommandError> {
    let mut dialog = rfd::FileDialog::new()
        .set_title("Choose a source file to transcode")
        .add_filter("Audio files", domain::paths::AUDIO_EXTENSIONS);
    if let Some(dir) = paths::default_music_dir().or_else(paths::home_dir) {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog.pick_file().map(|p| {
        domain::paths::strip_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    }))
}

pub(super) fn pick_save_destination(
    default_name: &str,
    extension: &str,
) -> Result<Option<String>, CommandError> {
    let ext = extension.trim_start_matches('.');
    let mut dialog = rfd::FileDialog::new()
        .set_title("Choose where to save")
        .set_file_name(default_name);
    if !ext.is_empty() {
        dialog = dialog.add_filter(format!("Files (*.{ext})"), &[ext]);
    }
    if let Some(dir) = paths::home_dir() {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog.save_file().map(|p| {
        domain::paths::strip_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    }))
}

pub(super) fn pick_custom_file(title: &str, filter: &str) -> Result<Option<String>, CommandError> {
    let mut dialog = rfd::FileDialog::new().set_title(title);
    let (label, exts) = parse_filter_extensions(filter);
    if !exts.is_empty() {
        dialog = dialog.add_filter(label, &exts);
    }
    if let Some(dir) = paths::home_dir() {
        dialog = dialog.set_directory(dir);
    }
    Ok(dialog.pick_file().map(|p| {
        domain::paths::strip_verbatim_prefix(p)
            .to_string_lossy()
            .into_owned()
    }))
}

pub(super) fn open_containing_folder(file_path: &str) -> Result<String, CommandError> {
    let p = domain::paths::strip_verbatim_prefix(audio_engine::uri::local_path(file_path));
    let abs_path = if p.is_absolute() {
        p
    } else {
        std::env::current_dir().unwrap_or_default().join(p)
    };
    let target_dir = if abs_path.is_dir() {
        abs_path.clone()
    } else {
        abs_path
            .parent()
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("."))
    };

    if abs_path.exists() && !abs_path.is_dir() {
        // SAFETY: COM apartment initialized on this blocking thread; PIDL is freed before exit.
        unsafe {
            let co_ok = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let wide = to_wide_null(&abs_path);
            let pidl = ILCreateFromPathW(PCWSTR(wide.as_ptr()));
            let opened = if !pidl.is_null() {
                let res = SHOpenFolderAndSelectItems(pidl, None, 0).is_ok();
                ILFree(Some(pidl));
                res
            } else {
                false
            };
            if co_ok {
                CoUninitialize();
            }
            if opened {
                return Ok(target_dir.to_string_lossy().into_owned());
            }
        }
    }

    let wide_dir = to_wide_null(&target_dir);
    // SAFETY: `wide_dir` is NUL-terminated UTF-16 valid for the call duration.
    let res = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide_dir.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err(CommandError::internal(
            "Failed to open the folder in File Explorer",
        ));
    }
    Ok(target_dir.to_string_lossy().into_owned())
}

pub(super) fn open_external_url(url: &str) -> Result<(), CommandError> {
    let wide_url = to_wide_null(url);
    // SAFETY: `wide_url` is NUL-terminated UTF-16 valid for the call duration.
    let res = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide_url.as_ptr()),
            None,
            None,
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err(CommandError::internal(
            "Failed to open the link in the browser",
        ));
    }
    Ok(())
}

pub(super) fn report_fatal_startup_error(message: &str) {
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

/// A message box always has the buttons Yes and No.
pub(super) fn ask_at_startup(question: &str, _yes: &str) -> bool {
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
