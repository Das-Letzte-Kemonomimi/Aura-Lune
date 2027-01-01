//! Native file dialogs, file manager reveal, external URL launch, and fatal error reporting façade.

use crate::commands::error::CommandError;
use domain::renamer::sanitize_filename_part;

#[cfg_attr(target_os = "windows", path = "windows.rs")]
#[cfg_attr(not(target_os = "windows"), path = "linux.rs")]
mod imp;
pub use imp::{
    ask_at_startup, open_external_url, pick_custom_file, pick_files, pick_folder, pick_image_file,
    pick_single_audio_file, report_fatal_startup_error,
};

/// How one run of a Linux dialog program ended (pure type kept cross-platform for tests).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DialogOutcome {
    Picked(String),
    /// The user closed the dialog: no other program may be opened.
    Cancelled,
    /// The program is missing or broke: the other one gets a try.
    Failed,
}

/// Both kdialog and zenity exit with 1 when the user cancels.
pub fn dialog_outcome(exit_code: Option<i32>, stdout: &str) -> DialogOutcome {
    let picked = stdout.trim();
    match exit_code {
        Some(0) if !picked.is_empty() => DialogOutcome::Picked(picked.to_string()),
        Some(0 | 1) => DialogOutcome::Cancelled,
        _ => DialogOutcome::Failed,
    }
}

/// The answer to a yes-or-no question of kdialog or zenity; `None` when it could not be asked.
pub fn dialog_answer(exit_code: Option<i32>) -> Option<bool> {
    match exit_code {
        Some(0) => Some(true),
        Some(1) => Some(false),
        _ => None,
    }
}

/// A kdialog filter (`*.a *.b|Label`) in the order zenity wants (`Label | *.a *.b`).
pub fn zenity_filter(kdialog_filter: &str) -> String {
    match kdialog_filter.split_once('|') {
        Some((globs, label)) => format!("{} | {}", label.trim(), globs.trim()),
        None => kdialog_filter.to_string(),
    }
}

/// `default_name` as a file name every system accepts. The extension stays even for a long name.
pub fn suggested_file_name(default_name: &str, extension: &str) -> String {
    let suffix = format!(".{extension}");
    let (stem, suffix) = match default_name.strip_suffix(&suffix) {
        Some(stem) => (stem, suffix.as_str()),
        None => (default_name, ""),
    };
    format!("{}{suffix}", sanitize_filename_part(stem))
}

/// The `dbus-send` arguments that ask the file manager to show the file at `uri`.
///
/// Only with `--print-reply` does `dbus-send` fail when no file manager offers the service, which it
/// reports at once. The timeout leaves a file manager time to start.
pub fn show_items_args(uri: &str) -> Vec<String> {
    // An array ends its items at a comma, and file URIs may hold one as it is.
    let uri = uri.replace(',', "%2C");
    vec![
        "--session".to_string(),
        "--print-reply".to_string(),
        "--reply-timeout=5000".to_string(),
        "--dest=org.freedesktop.FileManager1".to_string(),
        "--type=method_call".to_string(),
        "/org/freedesktop/FileManager1".to_string(),
        "org.freedesktop.FileManager1.ShowItems".to_string(),
        format!("array:string:{uri}"),
        "string:".to_string(),
    ]
}

pub fn pick_save_destination(
    default_name: &str,
    extension: &str,
) -> Result<Option<String>, CommandError> {
    imp::pick_save_destination(&suggested_file_name(default_name, extension), extension)
}

/// Shows a file in the file manager, or opens a folder there. Returns the folder.
pub fn open_containing_folder(file_path: &str) -> Result<String, CommandError> {
    let path = domain::paths::strip_verbatim_prefix(audio_engine::uri::local_path(file_path));
    let path = std::env::current_dir().unwrap_or_default().join(path);
    let folder = match path.parent() {
        Some(parent) if !path.is_dir() => parent,
        _ => &path,
    };
    let file = (path.exists() && !path.is_dir()).then_some(path.as_path());
    imp::show_in_file_manager(file, folder)?;
    Ok(folder.to_string_lossy().into_owned())
}

#[cfg(test)]
#[path = "dialogs_test.rs"]
mod tests;
