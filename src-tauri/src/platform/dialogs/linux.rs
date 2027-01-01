//! Linux native dialogs (kdialog / zenity), Dolphin/FileManager1/xdg-open, and fatal startup error dialog.

use super::{DialogOutcome, dialog_answer, dialog_outcome, show_items_args, zenity_filter};
use crate::commands::error::{CommandError, ErrorCode};
use crate::platform::env::{host_command, spawn_and_reap};
use crate::platform::paths;
use std::path::Path;
use std::process::Stdio;
use tracing::error;

const AUDIO_FILTER_KDIALOG: &str = "*.flac *.mp3 *.ogg *.opus *.wav *.m4a *.aac *.alac *.aiff *.aif *.wv *.ape|Audio files (*.flac, *.mp3, *.ogg, *.opus, *.wav, *.m4a)";
const AUDIO_FILTER_ZENITY: &str = "--file-filter=Audio files (FLAC, MP3, OGG, OPUS, WAV, M4A) | *.flac *.mp3 *.ogg *.opus *.wav *.m4a *.aac *.alac *.aiff *.aif *.wv *.ape";

fn is_kde_environment() -> bool {
    std::env::var("XDG_CURRENT_DESKTOP").is_ok_and(|d| d.to_uppercase().contains("KDE"))
        || std::env::var("KDE_FULL_SESSION").is_ok()
}

fn run_dialog_command(program: &str, args: &[&str]) -> DialogOutcome {
    match host_command(program).args(args).output() {
        Ok(output) => dialog_outcome(
            output.status.code(),
            &String::from_utf8_lossy(&output.stdout),
        ),
        Err(_) => DialogOutcome::Failed,
    }
}

fn pick_with_desktop_dialog(
    kdialog_args: &[&str],
    zenity_args: &[&str],
) -> Result<Option<String>, CommandError> {
    let mut programs = [("kdialog", kdialog_args), ("zenity", zenity_args)];
    if !is_kde_environment() {
        programs.reverse();
    }
    for (program, args) in programs {
        match run_dialog_command(program, args) {
            DialogOutcome::Picked(out) => return Ok(Some(out)),
            DialogOutcome::Cancelled => return Ok(None),
            DialogOutcome::Failed => {}
        }
    }
    Err(CommandError::new(
        ErrorCode::NotFound,
        "No file dialog available: install kdialog or zenity",
    ))
}

fn home_dir_or_dot() -> String {
    std::env::var("HOME").unwrap_or_else(|_| ".".to_string())
}

pub fn pick_folder() -> Result<Option<String>, CommandError> {
    let home = home_dir_or_dot();
    pick_with_desktop_dialog(
        &[
            "--getexistingdirectory",
            &home,
            "--title",
            "Choose a music folder (Dolphin)",
        ],
        &[
            "--file-selection",
            "--directory",
            "--title=Choose a music folder",
        ],
    )
}

pub fn pick_files() -> Result<Vec<String>, CommandError> {
    let home = home_dir_or_dot();
    let kdialog_args = [
        "--getopenfilename",
        &home,
        AUDIO_FILTER_KDIALOG,
        "--multiple",
        "--separate-output",
        "--title",
        "Choose audio files (Dolphin)",
    ];
    let zenity_args = [
        "--file-selection",
        "--multiple",
        "--separator=\n",
        "--title=Choose audio files",
        AUDIO_FILTER_ZENITY,
    ];
    let picked = pick_with_desktop_dialog(&kdialog_args, &zenity_args)?;
    Ok(picked
        .unwrap_or_default()
        .lines()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect())
}

pub fn pick_image_file() -> Result<Option<String>, CommandError> {
    let pictures = paths::default_pictures_dir()
        .or_else(paths::home_dir)
        .map_or_else(|| ".".to_string(), |dir| dir.to_string_lossy().into_owned());
    pick_with_desktop_dialog(
        &[
            "--getopenfilename",
            &pictures,
            "*.png *.jpg *.jpeg *.webp *.gif *.mp4 *.webm|Wallpapers and animated video (*.png, *.jpg, *.mp4, *.webm)",
            "--title",
            "Choose a wallpaper or animated video background (Dolphin)",
        ],
        &[
            "--file-selection",
            "--title=Choose a wallpaper or animated video background",
            "--file-filter=Images and video (PNG, JPG, WebP, MP4, WebM) | *.png *.jpg *.jpeg *.webp *.gif *.mp4 *.webm",
        ],
    )
}

pub fn pick_single_audio_file() -> Result<Option<String>, CommandError> {
    let home = home_dir_or_dot();
    pick_with_desktop_dialog(
        &[
            "--getopenfilename",
            &home,
            AUDIO_FILTER_KDIALOG,
            "--title",
            "Choose a source file to transcode (Dolphin)",
        ],
        &[
            "--file-selection",
            "--title=Choose a source file to transcode",
            AUDIO_FILTER_ZENITY,
        ],
    )
}

pub(super) fn pick_save_destination(
    default_name: &str,
    extension: &str,
) -> Result<Option<String>, CommandError> {
    let home = home_dir_or_dot();
    let target_file = format!("{home}/{default_name}");
    let filter = format!("*.{extension}|Files (*.{extension})");
    let filename_arg = format!("--filename={target_file}");
    pick_with_desktop_dialog(
        &[
            "--getsavefilename",
            &target_file,
            &filter,
            "--title",
            "Choose where to save (Dolphin)",
        ],
        &[
            "--file-selection",
            "--save",
            "--confirm-overwrite",
            &filename_arg,
            "--title=Choose where to save",
        ],
    )
}

pub fn pick_custom_file(title: &str, filter: &str) -> Result<Option<String>, CommandError> {
    let home = home_dir_or_dot();
    let filter_arg = format!("--file-filter={}", zenity_filter(filter));
    let title_arg = format!("--title={title}");
    pick_with_desktop_dialog(
        &["--getopenfilename", &home, filter, "--title", title],
        &["--file-selection", &title_arg, &filter_arg],
    )
}

pub(super) fn show_in_file_manager(file: Option<&Path>, folder: &Path) -> Result<(), CommandError> {
    if is_kde_environment() {
        let mut dolphin = host_command("dolphin");
        match file {
            Some(file) => dolphin.arg("--select").arg(file),
            None => dolphin.arg(folder),
        };
        if spawn_and_reap(&mut dolphin).is_ok() {
            return Ok(());
        }
    }
    if let Some(file) = file {
        // Most file managers offer this service (Dolphin, Nautilus, Nemo, Thunar).
        let uri = audio_engine::uri::media_uri(&file.to_string_lossy());
        let shown = host_command("dbus-send")
            .args(show_items_args(&uri))
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        if shown.is_ok_and(|status| status.success()) {
            return Ok(());
        }
        for file_manager in ["nautilus", "nemo", "thunar"] {
            if spawn_and_reap(host_command(file_manager).arg("--select").arg(file)).is_ok() {
                return Ok(());
            }
        }
    }
    spawn_and_reap(host_command("xdg-open").arg(folder))
        .map_err(|e| CommandError::from(e).context("Failed to open the folder in the file manager"))
}

pub fn open_external_url(url: &str) -> Result<(), CommandError> {
    spawn_and_reap(host_command("xdg-open").arg(url))
        .map_err(|e| CommandError::from(e).context("Failed to open the link in the browser"))
}

pub fn report_fatal_startup_error(message: &str) {
    error!("Fatal error while starting Auralune: {message}");
    eprintln!("Auralune: {message}");
    let text = format!("Auralune cannot start:\n\n{message}");
    let shown = host_command("zenity")
        .args(["--error", "--title=Auralune", "--no-wrap", "--text"])
        .arg(&text)
        .status()
        .is_ok_and(|s| s.success());
    if !shown {
        let _ = host_command("kdialog")
            .args(["--title", "Auralune", "--error"])
            .arg(&text)
            .status();
    }
}

/// Asks a yes-or-no question before the app window exists. `false` when it could not be asked.
/// `yes` is the label of the button that agrees, where the system lets it be named.
pub fn ask_at_startup(question: &str, yes: &str) -> bool {
    let zenity: (&str, &[&str]) = (
        "zenity",
        &[
            "--question",
            "--title=Aura-Lune",
            "--no-wrap",
            "--ok-label",
            yes,
            "--cancel-label=Close",
            "--text",
            question,
        ],
    );
    let kdialog: (&str, &[&str]) = (
        "kdialog",
        &[
            "--title",
            "Aura-Lune",
            "--yes-label",
            yes,
            "--no-label",
            "Close",
            "--warningyesno",
            question,
        ],
    );
    let programs = if is_kde_environment() {
        [kdialog, zenity]
    } else {
        [zenity, kdialog]
    };
    for (program, args) in programs {
        let status = host_command(program).args(args).status();
        if let Some(answer) = dialog_answer(status.ok().and_then(|status| status.code())) {
            return answer;
        }
    }
    error!("Could not ask, as neither zenity nor kdialog works: {question}");
    false
}
