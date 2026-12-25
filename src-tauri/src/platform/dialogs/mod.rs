//! Native file dialogs, file manager reveal, external URL launch, and fatal error reporting façade.

use crate::commands::error::CommandError;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as imp;

#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as imp;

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

pub fn pick_folder() -> Result<Option<String>, CommandError> {
    imp::pick_folder()
}

pub fn pick_files() -> Result<Vec<String>, CommandError> {
    imp::pick_files()
}

pub fn pick_image_file() -> Result<Option<String>, CommandError> {
    imp::pick_image_file()
}

pub fn pick_single_audio_file() -> Result<Option<String>, CommandError> {
    imp::pick_single_audio_file()
}

pub fn pick_save_destination(
    default_name: &str,
    extension: &str,
) -> Result<Option<String>, CommandError> {
    imp::pick_save_destination(default_name, extension)
}

pub fn pick_custom_file(title: &str, filter: &str) -> Result<Option<String>, CommandError> {
    imp::pick_custom_file(title, filter)
}

pub fn open_containing_folder(file_path: &str) -> Result<String, CommandError> {
    imp::open_containing_folder(file_path)
}

pub fn open_external_url(url: &str) -> Result<(), CommandError> {
    imp::open_external_url(url)
}

pub fn report_fatal_startup_error(message: &str) {
    imp::report_fatal_startup_error(message);
}

/// Asks a yes-or-no question before the app window exists. `false` when it could not be asked.
/// `yes` is the label of the button that agrees, where the system lets it be named.
pub fn ask_at_startup(question: &str, yes: &str) -> bool {
    imp::ask_at_startup(question, yes)
}
