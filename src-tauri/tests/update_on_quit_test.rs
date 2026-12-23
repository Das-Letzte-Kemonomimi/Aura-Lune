//! Applying a downloaded Windows update when the app quits.

use auralune_desktop::updater::InstallKind;
use auralune_desktop::updater::on_quit::{PendingUpdate, apply_may_be_running};
use auralune_desktop::updater::windows_script::{
    build_nsis_update_script, build_portable_update_script,
};
use std::fs::{File, FileTimes};
use std::time::{Duration, SystemTime};

#[test]
fn quitting_applies_a_downloaded_windows_update_once() {
    for kind in [InstallKind::WindowsNsis, InstallKind::WindowsPortable] {
        let pending = PendingUpdate::new();
        pending.staged(kind);
        assert_eq!(pending.take_on_quit(false, false), Some(kind));
        assert_eq!(pending.take_on_quit(false, false), None);
    }
}

#[test]
fn quitting_starts_nothing_without_an_update_waiting() {
    let pending = PendingUpdate::new();
    assert_eq!(pending.take_on_quit(false, false), None);

    // An AppImage is replaced as soon as it is downloaded.
    pending.staged(InstallKind::AppImageManaged);
    assert_eq!(pending.take_on_quit(false, false), None);

    // "Restart now" has started the helper already.
    pending.staged(InstallKind::WindowsNsis);
    pending.handed_over();
    assert_eq!(pending.take_on_quit(false, false), None);
}

#[test]
fn quitting_applies_nothing_while_windows_shuts_down_or_a_download_runs() {
    for (session_ending, installing) in [(true, false), (false, true)] {
        let pending = PendingUpdate::new();
        pending.staged(InstallKind::WindowsPortable);
        assert_eq!(pending.take_on_quit(session_ending, installing), None);
    }
}

#[test]
fn update_files_are_kept_only_while_the_helper_may_still_run() {
    let marker = std::env::temp_dir().join(format!("auralune-apply-{}", std::process::id()));
    let _ = std::fs::remove_file(&marker);
    assert!(!apply_may_be_running(&marker));

    let file = File::create(&marker).unwrap();
    assert!(apply_may_be_running(&marker));

    let an_hour_ago = SystemTime::now() - Duration::from_secs(3600);
    file.set_times(FileTimes::new().set_modified(an_hour_ago))
        .unwrap();
    assert!(!apply_may_be_running(&marker));
    let _ = std::fs::remove_file(&marker);
}

// PowerShell runs only on Windows, so these two look for the lines that carry the rule.
#[test]
fn the_helper_of_a_quit_does_not_reopen_the_app() {
    let nsis = build_nsis_update_script();
    assert!(nsis.contains("if (-not $skipLaunch) { $installerArgs += '/R' }"));
}

#[test]
fn the_portable_helper_of_a_quit_stops_when_the_app_is_open_again() {
    let portable = build_portable_update_script();
    assert!(portable.contains("if ($skipLaunch) { exit 1 }"));
}
