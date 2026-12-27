//! Linux native dialogs (kdialog / zenity), Dolphin/FileManager1/xdg-open, and fatal startup error dialog.

use super::{DialogOutcome, dialog_answer, dialog_outcome, zenity_filter};
use crate::commands::error::{CommandError, ErrorCode};
use crate::platform::env::host_command;
use crate::platform::paths;
use tracing::error;

const AUDIO_FILTER_GLOBS: &str =
    "*.flac *.mp3 *.ogg *.opus *.wav *.m4a *.aac *.alac *.aiff *.aif *.wv *.ape";
const BG_FILTER_GLOBS: &str = "*.png *.jpg *.jpeg *.webp *.gif *.mp4 *.webm";

fn is_kde_environment() -> bool {
    std::env::var("XDG_CURRENT_DESKTOP")
        .map(|d| d.to_uppercase().contains("KDE"))
        .unwrap_or(false)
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

pub(super) fn pick_folder() -> Result<Option<String>, CommandError> {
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

pub(super) fn pick_files() -> Result<Vec<String>, CommandError> {
    let home = home_dir_or_dot();
    let kdialog_filter =
        format!("{AUDIO_FILTER_GLOBS}|Audio files (*.flac, *.mp3, *.ogg, *.opus, *.wav, *.m4a)");
    let zenity_filter = format!(
        "--file-filter=Audio files (FLAC, MP3, OGG, OPUS, WAV, M4A) | {AUDIO_FILTER_GLOBS}"
    );
    let kdialog_args = [
        "--getopenfilename",
        &home,
        &kdialog_filter,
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
        &zenity_filter,
    ];
    let picked = pick_with_desktop_dialog(&kdialog_args, &zenity_args)?;
    Ok(picked
        .unwrap_or_default()
        .lines()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect())
}

pub(super) fn pick_image_file() -> Result<Option<String>, CommandError> {
    let pictures = paths::default_pictures_dir()
        .or_else(paths::home_dir)
        .map_or_else(|| ".".to_string(), |dir| dir.to_string_lossy().into_owned());
    let kdialog_filter =
        format!("{BG_FILTER_GLOBS}|Wallpapers and animated video (*.png, *.jpg, *.mp4, *.webm)");
    let zenity_filter =
        format!("--file-filter=Images and video (PNG, JPG, WebP, MP4, WebM) | {BG_FILTER_GLOBS}");
    pick_with_desktop_dialog(
        &[
            "--getopenfilename",
            &pictures,
            &kdialog_filter,
            "--title",
            "Choose a wallpaper or animated video background (Dolphin)",
        ],
        &[
            "--file-selection",
            "--title=Choose a wallpaper or animated video background",
            &zenity_filter,
        ],
    )
}

pub(super) fn pick_single_audio_file() -> Result<Option<String>, CommandError> {
    let home = home_dir_or_dot();
    let kdialog_filter =
        format!("{AUDIO_FILTER_GLOBS}|Audio files (*.flac, *.mp3, *.ogg, *.opus, *.wav, *.m4a)");
    let zenity_filter = format!(
        "--file-filter=Audio files (FLAC, MP3, OGG, OPUS, WAV, M4A) | {AUDIO_FILTER_GLOBS}"
    );
    pick_with_desktop_dialog(
        &[
            "--getopenfilename",
            &home,
            &kdialog_filter,
            "--title",
            "Choose a source file to transcode (Dolphin)",
        ],
        &[
            "--file-selection",
            "--title=Choose a source file to transcode",
            &zenity_filter,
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

pub(super) fn pick_custom_file(title: &str, filter: &str) -> Result<Option<String>, CommandError> {
    let home = home_dir_or_dot();
    let filter_arg = format!("--file-filter={}", zenity_filter(filter));
    let title_arg = format!("--title={title}");
    pick_with_desktop_dialog(
        &["--getopenfilename", &home, filter, "--title", title],
        &["--file-selection", &title_arg, &filter_arg],
    )
}

pub(super) fn open_containing_folder(file_path: &str) -> Result<String, CommandError> {
    let clean = file_path.strip_prefix("file://").unwrap_or(file_path);

    let p = std::path::Path::new(clean);
    let abs_path = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(p)
    };

    let target_dir = if abs_path.is_dir() {
        abs_path.clone()
    } else {
        abs_path
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| std::path::PathBuf::from("."))
    };

    // 1. On KDE Plasma, use the native Dolphin command with --select
    if is_kde_environment() {
        if abs_path.exists() && !abs_path.is_dir() {
            if host_command("dolphin")
                .arg("--select")
                .arg(&abs_path)
                .spawn()
                .map(reap_in_background)
                .is_ok()
            {
                return Ok(target_dir.to_string_lossy().to_string());
            }
        } else if host_command("dolphin")
            .arg(&target_dir)
            .spawn()
            .map(reap_in_background)
            .is_ok()
        {
            return Ok(target_dir.to_string_lossy().to_string());
        }
    }

    // 2. Standard DBus: org.freedesktop.FileManager1.ShowItems (Dolphin, Nautilus, Nemo, Thunar)
    if abs_path.exists() && !abs_path.is_dir() {
        let uri = audio_engine::uri::media_uri(&abs_path.to_string_lossy());
        if let Ok(mut child) = host_command("dbus-send")
            .args([
                "--session",
                "--dest=org.freedesktop.FileManager1",
                "--type=method_call",
                "/org/freedesktop/FileManager1",
                "org.freedesktop.FileManager1.ShowItems",
                &format!("array:string:{uri}"),
                "string:\"\"",
            ])
            .spawn()
            && let Ok(status) = child.wait()
            && status.success()
        {
            return Ok(target_dir.to_string_lossy().to_string());
        }
    }

    // 3. Fallback for file managers with a --select flag (e.g. Nautilus / Nemo / Thunar)
    if abs_path.exists() && !abs_path.is_dir() {
        for fm in &["nautilus", "nemo", "thunar"] {
            if host_command(fm)
                .arg("--select")
                .arg(&abs_path)
                .spawn()
                .map(reap_in_background)
                .is_ok()
            {
                return Ok(target_dir.to_string_lossy().to_string());
            }
        }
    }

    // 4. Universal fallback: xdg-open on the parent directory
    host_command("xdg-open")
        .arg(&target_dir)
        .spawn()
        .map(reap_in_background)
        .map_err(|e| {
            CommandError::from(e).context("Failed to open the folder in the file manager")
        })?;

    Ok(target_dir.to_string_lossy().to_string())
}

pub(super) fn open_external_url(url: &str) -> Result<(), CommandError> {
    host_command("xdg-open")
        .arg(url)
        .spawn()
        .map(reap_in_background)
        .map_err(|e| CommandError::from(e).context("Failed to open the link in the browser"))?;
    Ok(())
}

pub(super) fn report_fatal_startup_error(message: &str) {
    error!("Fatal error while starting Auralune: {message}");
    eprintln!("Auralune: {message}");
    let text = format!("Auralune cannot start:\n\n{message}");
    let shown = host_command("zenity")
        .args(["--error", "--title=Auralune", "--no-wrap", "--text"])
        .arg(&text)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !shown {
        let _ = host_command("kdialog")
            .args(["--title", "Auralune", "--error"])
            .arg(&text)
            .status();
    }
}

/// Collects the exit status of a background process so it does not stay a zombie.
fn reap_in_background(mut child: std::process::Child) {
    let _ = std::thread::Builder::new()
        .name("auralune-child-reaper".into())
        .spawn(move || {
            let _ = child.wait();
        });
}

pub(super) fn ask_at_startup(question: &str, yes: &str) -> bool {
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
