//! Tests for Windows portable archive staging, PowerShell helper scripts, and (on Windows)
//! end-to-end swap and rollback execution.

use auralune_desktop::updater::portable::{PortableManifest, stage_portable_archive};
use auralune_desktop::updater::windows_script::{
    build_nsis_update_script, build_portable_update_script, encode_powershell_utf16le_base64,
};
use auralune_desktop::updater::{
    PORTABLE_BACKUP_DIR_NAME, PORTABLE_EXE_NAME, PORTABLE_MANIFEST_NAME, PORTABLE_MARKER_NAME,
    PORTABLE_STAGE_DIR_NAME, PORTABLE_STAGE_TMP_NAME,
};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use zip::write::SimpleFileOptions;

static TEMP_SEQ: AtomicU64 = AtomicU64::new(1);

fn temp_dir(label: &str) -> PathBuf {
    let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "auralune-portable-test-{label}-{}-{seq}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

type ZipEntry<'a> = (&'a str, &'a [u8], Option<u32>);

fn write_zip(path: &Path, entries: &[ZipEntry<'_>]) {
    let file = std::fs::File::create(path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    for (name, bytes, mode) in entries {
        let opts = SimpleFileOptions::default();
        if *mode == Some(0o120777) {
            let target = std::str::from_utf8(bytes).unwrap();
            writer.add_symlink(*name, target, opts).unwrap();
        } else if name.ends_with('/') {
            writer.add_directory(*name, opts).unwrap();
        } else {
            writer.start_file(*name, opts).unwrap();
            writer.write_all(bytes).unwrap();
        }
    }
    writer.finish().unwrap();
}

#[test]
fn stages_flat_portable_archive_and_writes_manifest() {
    let dir = temp_dir("flat");
    let exe_dir = dir.join("app");
    std::fs::create_dir_all(&exe_dir).unwrap();
    let zip_path = dir.join("portable.zip");
    write_zip(
        &zip_path,
        &[
            (PORTABLE_EXE_NAME, b"MZ\x90\x00new-exe", None),
            ("foo.dll", b"MZ\x90\x00dll", None),
            ("gstreamer/lib/gstreamer-1.0/gstcore.dll", b"MZplugin", None),
            ("README.txt", b"hello", None),
        ],
    );

    let stage = stage_portable_archive(&zip_path, &exe_dir).unwrap();
    assert_eq!(stage, exe_dir.join(PORTABLE_STAGE_DIR_NAME));
    assert!(!exe_dir.join(PORTABLE_STAGE_TMP_NAME).exists());
    assert!(stage.join(PORTABLE_EXE_NAME).is_file());
    assert!(stage.join(PORTABLE_MARKER_NAME).is_file());
    assert!(
        stage
            .join("gstreamer/lib/gstreamer-1.0/gstcore.dll")
            .is_file()
    );

    let manifest_raw = std::fs::read_to_string(stage.join(PORTABLE_MANIFEST_NAME)).unwrap();
    let manifest: PortableManifest = serde_json::from_str(&manifest_raw).unwrap();
    assert_eq!(manifest.version, 1);
    for expected in [
        PORTABLE_EXE_NAME,
        "foo.dll",
        "gstreamer",
        "README.txt",
        PORTABLE_MARKER_NAME,
        PORTABLE_MANIFEST_NAME,
    ] {
        assert!(
            manifest.entries.iter().any(|e| e == expected),
            "manifest missing {expected}: {:?}",
            manifest.entries
        );
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn stages_wrapped_portable_archive_stripping_top_level_dir() {
    let dir = temp_dir("wrapped");
    let exe_dir = dir.join("app");
    std::fs::create_dir_all(&exe_dir).unwrap();
    let zip_path = dir.join("portable.zip");
    write_zip(
        &zip_path,
        &[
            ("Auralune-3.1.0/", b"", None),
            (
                "Auralune-3.1.0/auralune-desktop.exe",
                b"MZ\x90\x00new",
                None,
            ),
            ("Auralune-3.1.0/.portable", b"portable\n", None),
            (
                "Auralune-3.1.0/gstreamer/lib/gstreamer-1.0/gstcore.dll",
                b"MZplugin",
                None,
            ),
        ],
    );

    let stage = stage_portable_archive(&zip_path, &exe_dir).unwrap();
    assert!(stage.join(PORTABLE_EXE_NAME).is_file());
    assert!(stage.join(PORTABLE_MARKER_NAME).is_file());
    assert!(
        stage
            .join("gstreamer/lib/gstreamer-1.0/gstcore.dll")
            .is_file()
    );
    assert!(!stage.join("Auralune-3.1.0").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rejects_unsafe_or_invalid_portable_archives_and_cleans_up() {
    let dir = temp_dir("reject");
    let exe_dir = dir.join("app");
    std::fs::create_dir_all(&exe_dir).unwrap();

    let cases: &[(&str, &[ZipEntry<'_>])] = &[
        (
            "traversal",
            &[
                ("../evil.dll", b"bad", None),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            "absolute",
            &[
                ("/Windows/evil.dll", b"bad", None),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            "drive-prefix",
            &[
                ("C:/evil.dll", b"bad", None),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            // Windows' `PathBuf::push("C:")` replaces the whole destination path.
            "drive-prefix-below-the-top",
            &[
                ("gstreamer/C:/evil.dll", b"bad", None),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            "reserved-name",
            &[
                ("CON.txt", b"bad", None),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            "symlink",
            &[
                ("link", b"target", Some(0o120777)),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            "non-mz-exe",
            &[
                (PORTABLE_EXE_NAME, b"not-a-pe", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
        (
            "missing-gst-plugins",
            &[
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("README.txt", b"hi", None),
            ],
        ),
        (
            "reserved-updater-entry",
            &[
                (".auralune-update-backup/x", b"bad", None),
                (PORTABLE_EXE_NAME, b"MZok", None),
                ("gstreamer/lib/gstreamer-1.0/gst.dll", b"MZ", None),
            ],
        ),
    ];

    for (name, entries) in cases {
        let zip_path = dir.join(format!("{name}.zip"));
        write_zip(&zip_path, entries);
        let err = stage_portable_archive(&zip_path, &exe_dir).unwrap_err();
        assert_eq!(
            serde_json::to_value(&err).unwrap()["code"],
            "validation",
            "case {name} expected validation error, got {err:?}"
        );
        assert!(
            !exe_dir.join(PORTABLE_STAGE_TMP_NAME).exists(),
            "case {name} left temp staging dir behind"
        );
        assert!(
            !exe_dir.join(PORTABLE_STAGE_DIR_NAME).exists(),
            "case {name} committed an invalid stage dir"
        );
    }

    // Non-zip file header is also rejected cleanly.
    let fake_zip = dir.join("fake.zip");
    std::fs::write(&fake_zip, b"<html>not a zip</html>").unwrap();
    assert!(stage_portable_archive(&fake_zip, &exe_dir).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn powershell_scripts_encode_utf16le_and_contain_required_safeguards() {
    let sample = "Write-Host 'Auralune 日本語 $env:TEST'";
    let encoded = encode_powershell_utf16le_base64(sample);
    let bytes = BASE64_STANDARD.decode(encoded).unwrap();
    assert_eq!(bytes.len() % 2, 0);
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes(*c))
        .collect();
    assert_eq!(String::from_utf16(&units).unwrap(), sample);

    let nsis = build_nsis_update_script();
    for needle in [
        "AURALUNE_UPDATE_PID",
        "AURALUNE_UPDATE_INSTALLER",
        "AURALUNE_UPDATE_LOG_PATH",
        "'/P', '/UPDATE'",
        "'/R'",
        "-Wait",
        "Remove-Item -LiteralPath",
    ] {
        assert!(nsis.contains(needle), "NSIS script missing {needle}");
    }

    let portable = build_portable_update_script();
    for needle in [
        "AURALUNE_UPDATE_PID",
        "AURALUNE_UPDATE_EXE_DIR",
        "AURALUNE_UPDATE_STAGE_DIR",
        "AURALUNE_UPDATE_BACKUP_DIR",
        "AURALUNE_UPDATE_EXE_PATH",
        "Test-FileUnlocked",
        "rolling back",
        ".portable",
        "-LiteralPath",
    ] {
        assert!(
            portable.contains(needle),
            "Portable script missing {needle}"
        );
    }
    let _ = PORTABLE_BACKUP_DIR_NAME;
}

#[cfg(target_os = "windows")]
#[test]
fn windows_portable_helper_swaps_managed_files_and_preserves_user_data() {
    let dir = temp_dir("ps-swap");
    let exe_dir = dir.join("portable [test]");
    std::fs::create_dir_all(exe_dir.join("gstreamer/lib/gstreamer-1.0")).unwrap();
    std::fs::create_dir_all(exe_dir.join("music")).unwrap();
    std::fs::write(exe_dir.join(PORTABLE_EXE_NAME), b"MZ\x90\x00old-version").unwrap();
    std::fs::write(exe_dir.join("old-orphan.dll"), b"old-dll").unwrap();
    std::fs::write(
        exe_dir.join("gstreamer/lib/gstreamer-1.0/old.dll"),
        b"old-gst",
    )
    .unwrap();
    std::fs::write(exe_dir.join(PORTABLE_MARKER_NAME), b"portable\n").unwrap();
    std::fs::write(exe_dir.join("my-notes.txt"), b"keep me").unwrap();
    std::fs::write(exe_dir.join("music/track.flac"), b"audio data").unwrap();

    let zip_path = dir.join("new.zip");
    write_zip(
        &zip_path,
        &[
            (PORTABLE_EXE_NAME, b"MZ\x90\x00new-version", None),
            ("new.dll", b"MZnew-dll", None),
            ("gstreamer/lib/gstreamer-1.0/new.dll", b"MZnew-gst", None),
            ("README.txt", b"new readme", None),
        ],
    );
    let stage = stage_portable_archive(&zip_path, &exe_dir).unwrap();
    let log_path = dir.join("updater.log");
    let encoded = encode_powershell_utf16le_base64(build_portable_update_script());

    let status = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ])
        .env("AURALUNE_UPDATE_PID", "0")
        .env("AURALUNE_UPDATE_EXE_DIR", &exe_dir)
        .env("AURALUNE_UPDATE_STAGE_DIR", &stage)
        .env(
            "AURALUNE_UPDATE_BACKUP_DIR",
            exe_dir.join(PORTABLE_BACKUP_DIR_NAME),
        )
        .env("AURALUNE_UPDATE_EXE_PATH", exe_dir.join(PORTABLE_EXE_NAME))
        .env(
            "AURALUNE_UPDATE_CURRENT_EXE",
            exe_dir.join(PORTABLE_EXE_NAME),
        )
        .env("AURALUNE_UPDATE_LOG_PATH", &log_path)
        .env("AURALUNE_UPDATE_MAX_RETRIES", "5")
        .env("AURALUNE_UPDATE_RETRY_DELAY_MS", "50")
        .env("AURALUNE_UPDATE_SKIP_LAUNCH", "1")
        .status()
        .unwrap();

    assert!(
        status.success(),
        "PowerShell portable swap failed: {:?}\nlog:\n{}",
        status,
        std::fs::read_to_string(&log_path).unwrap_or_default()
    );
    assert_eq!(
        std::fs::read(exe_dir.join(PORTABLE_EXE_NAME)).unwrap(),
        b"MZ\x90\x00new-version"
    );
    assert!(exe_dir.join("new.dll").is_file());
    assert!(!exe_dir.join("old-orphan.dll").exists());
    assert!(
        exe_dir
            .join("gstreamer/lib/gstreamer-1.0/new.dll")
            .is_file()
    );
    assert!(!exe_dir.join("gstreamer/lib/gstreamer-1.0/old.dll").exists());
    assert!(exe_dir.join(PORTABLE_MARKER_NAME).is_file());
    assert!(exe_dir.join(PORTABLE_MANIFEST_NAME).is_file());
    assert_eq!(
        std::fs::read(exe_dir.join("my-notes.txt")).unwrap(),
        b"keep me"
    );
    assert_eq!(
        std::fs::read(exe_dir.join("music/track.flac")).unwrap(),
        b"audio data"
    );
    assert!(!exe_dir.join(PORTABLE_STAGE_DIR_NAME).exists());
    assert!(!exe_dir.join(PORTABLE_BACKUP_DIR_NAME).exists());
    assert!(log_path.is_file());
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(target_os = "windows")]
#[test]
fn windows_portable_helper_rolls_back_when_managed_file_is_locked() {
    use std::os::windows::fs::OpenOptionsExt;

    let dir = temp_dir("ps-rollback");
    let exe_dir = dir.join("portable");
    std::fs::create_dir_all(exe_dir.join("gstreamer/lib/gstreamer-1.0")).unwrap();
    std::fs::write(exe_dir.join(PORTABLE_EXE_NAME), b"MZ\x90\x00old-version").unwrap();
    let locked_dll = exe_dir.join("old-orphan.dll");
    std::fs::write(&locked_dll, b"locked-old-dll").unwrap();
    std::fs::write(
        exe_dir.join("gstreamer/lib/gstreamer-1.0/old.dll"),
        b"old-gst",
    )
    .unwrap();
    std::fs::write(exe_dir.join(PORTABLE_MARKER_NAME), b"portable\n").unwrap();
    std::fs::write(exe_dir.join("user.txt"), b"untouched").unwrap();

    // Hold an exclusive handle with share_mode(0) so moving the managed DLL fails.
    let lock_handle = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&locked_dll)
        .unwrap();

    let zip_path = dir.join("new.zip");
    write_zip(
        &zip_path,
        &[
            (PORTABLE_EXE_NAME, b"MZ\x90\x00new-version", None),
            ("gstreamer/lib/gstreamer-1.0/new.dll", b"MZnew-gst", None),
        ],
    );
    let stage = stage_portable_archive(&zip_path, &exe_dir).unwrap();
    let log_path = dir.join("updater.log");
    let encoded = encode_powershell_utf16le_base64(build_portable_update_script());

    let status = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encoded,
        ])
        .env("AURALUNE_UPDATE_PID", "0")
        .env("AURALUNE_UPDATE_EXE_DIR", &exe_dir)
        .env("AURALUNE_UPDATE_STAGE_DIR", &stage)
        .env(
            "AURALUNE_UPDATE_BACKUP_DIR",
            exe_dir.join(PORTABLE_BACKUP_DIR_NAME),
        )
        .env("AURALUNE_UPDATE_EXE_PATH", exe_dir.join(PORTABLE_EXE_NAME))
        .env(
            "AURALUNE_UPDATE_CURRENT_EXE",
            exe_dir.join(PORTABLE_EXE_NAME),
        )
        .env("AURALUNE_UPDATE_LOG_PATH", &log_path)
        .env("AURALUNE_UPDATE_MAX_RETRIES", "2")
        .env("AURALUNE_UPDATE_RETRY_DELAY_MS", "50")
        .env("AURALUNE_UPDATE_UNLOCK_TIMEOUT_MS", "500")
        .env("AURALUNE_UPDATE_SKIP_LAUNCH", "1")
        .status()
        .unwrap();

    drop(lock_handle);
    assert!(
        !status.success(),
        "Expected portable swap to fail when a managed DLL is exclusively locked"
    );
    assert_eq!(
        std::fs::read(exe_dir.join(PORTABLE_EXE_NAME)).unwrap(),
        b"MZ\x90\x00old-version"
    );
    assert_eq!(
        std::fs::read(exe_dir.join("gstreamer/lib/gstreamer-1.0/old.dll")).unwrap(),
        b"old-gst"
    );
    assert!(exe_dir.join(PORTABLE_MARKER_NAME).is_file());
    assert_eq!(
        std::fs::read(exe_dir.join("user.txt")).unwrap(),
        b"untouched"
    );
    assert!(log_path.is_file());
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(target_os = "windows")]
#[test]
fn windows_portable_helper_of_a_quit_leaves_a_reopened_app_alone() {
    use std::os::windows::fs::OpenOptionsExt;

    let dir = temp_dir("ps-reopened");
    let exe_dir = dir.join("portable");
    std::fs::create_dir_all(&exe_dir).unwrap();
    let exe = exe_dir.join(PORTABLE_EXE_NAME);
    std::fs::write(&exe, b"MZ\x90\x00old-version").unwrap();

    let zip_path = dir.join("new.zip");
    write_zip(
        &zip_path,
        &[
            (PORTABLE_EXE_NAME, b"MZ\x90\x00new-version", None),
            ("gstreamer/lib/gstreamer-1.0/new.dll", b"MZnew-gst", None),
        ],
    );
    let stage = stage_portable_archive(&zip_path, &exe_dir).unwrap();

    // An exclusive handle stands in for the running app.
    let lock_handle = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&exe)
        .unwrap();

    let status = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &encode_powershell_utf16le_base64(build_portable_update_script()),
        ])
        .env("AURALUNE_UPDATE_PID", "0")
        .env("AURALUNE_UPDATE_EXE_DIR", &exe_dir)
        .env("AURALUNE_UPDATE_STAGE_DIR", &stage)
        .env(
            "AURALUNE_UPDATE_BACKUP_DIR",
            exe_dir.join(PORTABLE_BACKUP_DIR_NAME),
        )
        .env("AURALUNE_UPDATE_EXE_PATH", &exe)
        .env("AURALUNE_UPDATE_CURRENT_EXE", &exe)
        .env("AURALUNE_UPDATE_UNLOCK_TIMEOUT_MS", "500")
        .env("AURALUNE_UPDATE_SKIP_LAUNCH", "1")
        .status()
        .unwrap();

    drop(lock_handle);
    assert!(!status.success());
    assert_eq!(std::fs::read(&exe).unwrap(), b"MZ\x90\x00old-version");
    assert!(stage.join(PORTABLE_EXE_NAME).is_file());
    assert!(!exe_dir.join(PORTABLE_BACKUP_DIR_NAME).exists());
    let _ = std::fs::remove_dir_all(&dir);
}
