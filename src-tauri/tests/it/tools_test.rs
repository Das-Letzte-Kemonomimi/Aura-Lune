//! Tests for the external tools manager (managed yt-dlp and Deno): pure helpers and zip extraction.

use auralune_desktop::commands::tools::ToolId;
use auralune_desktop::commands::tools::auto_update::{check_is_due, is_update_available};
use auralune_desktop::commands::tools::install::{
    extract_zip_entry, install_spec, install_spec_for,
};
use auralune_desktop::commands::tools::versions::{
    DENO_MIN_VERSION, DenoCandidate, choose_js_runtime, deno_asset_name, deno_asset_name_for,
    meets_min_version, parse_version_triplet, version_token, ytdlp_asset_name,
    ytdlp_asset_name_for,
};
use auralune_desktop::platform::TargetOs;
use auralune_desktop::platform::env::JsRuntimeKind;
use std::io::Write;
use std::path::PathBuf;

#[test]
fn asset_names_cover_supported_architectures_only() {
    assert_eq!(
        ytdlp_asset_name_for(TargetOs::Linux, "x86_64"),
        Some("yt-dlp_linux")
    );
    assert_eq!(
        ytdlp_asset_name_for(TargetOs::Linux, "aarch64"),
        Some("yt-dlp_linux_aarch64")
    );
    assert_eq!(
        deno_asset_name_for(TargetOs::Linux, "x86_64"),
        Some("deno-x86_64-unknown-linux-gnu.zip")
    );
    assert_eq!(
        deno_asset_name_for(TargetOs::Linux, "aarch64"),
        Some("deno-aarch64-unknown-linux-gnu.zip")
    );
    assert!(ytdlp_asset_name("x86_64").is_some());
    assert!(deno_asset_name("x86_64").is_some());
    assert_eq!(ytdlp_asset_name("riscv64"), None);
    assert!(install_spec(ToolId::Deno, "riscv64").is_err());
}

#[test]
fn install_specs_point_at_github_assets_and_checksums() {
    let ytdlp = install_spec_for(ToolId::YtDlp, TargetOs::Linux, "x86_64").unwrap();
    assert!(
        ytdlp
            .asset_url
            .starts_with("https://github.com/yt-dlp/yt-dlp/releases/latest/download/")
    );
    assert!(ytdlp.checksum_url.ends_with("/SHA2-256SUMS"));
    assert_eq!(ytdlp.archive_entry, None);

    let deno = install_spec_for(ToolId::Deno, TargetOs::Linux, "x86_64").unwrap();
    assert!(
        deno.asset_url
            .starts_with("https://github.com/denoland/deno/releases/latest/download/")
    );
    assert_eq!(deno.checksum_url, format!("{}.sha256sum", deno.asset_url));
    assert_eq!(deno.archive_entry, Some("deno"));

    assert!(install_spec(ToolId::YtDlp, "x86_64").is_ok());
    assert!(install_spec(ToolId::Deno, "x86_64").is_ok());
}

#[test]
fn version_output_is_parsed_for_each_tool() {
    assert_eq!(
        version_token("deno 2.9.8 (stable, release, x86_64-unknown-linux-gnu)\nv8 14.0"),
        Some("2.9.8".to_string())
    );
    assert_eq!(version_token("v22.11.0\n"), Some("22.11.0".to_string()));
    assert_eq!(
        version_token("2026.12.06\n"),
        Some("2026.12.06".to_string())
    );
    assert_eq!(version_token("garbage"), None);

    assert_eq!(
        parse_version_triplet("2026.03.17.post1"),
        Some((2026, 3, 17))
    );
    assert_eq!(parse_version_triplet("deno 2.3"), Some((2, 3, 0)));
    assert_eq!(parse_version_triplet("invalid"), None);
}

#[test]
fn deno_minimum_version_gate() {
    assert!(meets_min_version(Some("2.3.0"), DENO_MIN_VERSION));
    assert!(meets_min_version(Some("2.9.8"), DENO_MIN_VERSION));
    assert!(!meets_min_version(Some("2.2.12"), DENO_MIN_VERSION));
    assert!(!meets_min_version(Some("1.46.3"), DENO_MIN_VERSION));
    // An unreadable version is never treated as recent enough.
    assert!(!meets_min_version(None, DENO_MIN_VERSION));
}

#[test]
fn js_runtime_choice_prefers_recent_deno_then_node() {
    let deno = |path: &str, version: Option<&str>| DenoCandidate {
        path: PathBuf::from(path),
        version: version.map(str::to_string),
    };
    let managed_new = deno("/data/bin/deno", Some("2.9.8"));
    let system_new = deno("/usr/bin/deno", Some("2.5.0"));
    let system_old = deno("/usr/bin/deno", Some("2.0.0"));
    let node = PathBuf::from("/usr/bin/node");

    assert_eq!(
        choose_js_runtime(Some(&managed_new), Some(&system_new), Some(&node)),
        Some((JsRuntimeKind::Deno, PathBuf::from("/data/bin/deno")))
    );
    assert_eq!(
        choose_js_runtime(None, Some(&system_new), Some(&node)),
        Some((JsRuntimeKind::Deno, PathBuf::from("/usr/bin/deno")))
    );
    // An old system Deno loses to node.
    assert_eq!(
        choose_js_runtime(None, Some(&system_old), Some(&node)),
        Some((JsRuntimeKind::Node, node.clone()))
    );
    // With nothing better, an old Deno is still passed (yt-dlp then reports it clearly).
    assert_eq!(
        choose_js_runtime(None, Some(&system_old), None),
        Some((JsRuntimeKind::Deno, PathBuf::from("/usr/bin/deno")))
    );
    assert_eq!(choose_js_runtime(None, None, None), None);
}

#[test]
fn update_checks_compare_recorded_asset_checksums() {
    let latest = "AB".repeat(32);
    assert!(!is_update_available(Some(&latest.to_lowercase()), &latest));
    assert!(is_update_available(Some(&"cd".repeat(32)), &latest));
    // A managed copy with no manifest entry predates the manifest and is refreshed.
    assert!(is_update_available(None, &latest));

    let day_ms = 24 * 60 * 60 * 1000;
    assert!(check_is_due(None, 1_000));
    assert!(!check_is_due(Some(10 * day_ms), 10 * day_ms + 1_000));
    assert!(check_is_due(Some(10 * day_ms), 11 * day_ms));
}

#[test]
fn zip_extraction_copies_only_the_named_entry() {
    let dir = std::env::temp_dir().join(format!("auralune-tools-zip-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let archive = dir.join("deno.zip");
    {
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("README.md", options).unwrap();
        writer.write_all(b"not the binary").unwrap();
        writer.start_file("deno", options).unwrap();
        writer.write_all(b"\x7fELF fake deno").unwrap();
        writer.finish().unwrap();
    }

    let dest = dir.join("deno.out");
    extract_zip_entry(&archive, "deno", &dest).unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), b"\x7fELF fake deno");

    let missing = extract_zip_entry(&archive, "denort", &dir.join("other"));
    assert!(missing.is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn tool_ids_serialize_as_snake_case() {
    assert_eq!(serde_json::to_value(ToolId::YtDlp).unwrap(), "yt_dlp");
    assert_eq!(serde_json::to_value(ToolId::Deno).unwrap(), "deno");
}

/// Live install against GitHub (about 80 MB). Run with
/// `AURALUNE_LIVE_TOOLS_DIR=<scratch> cargo test -p auralune-desktop --test tools_test -- --ignored --nocapture`.
#[tokio::test]
#[ignore = "downloads yt-dlp and Deno from GitHub"]
async fn live_install_puts_managed_tools_in_use() {
    use auralune_desktop::commands::tools::auto_update::check_managed_updates;
    use auralune_desktop::commands::tools::install::install_tool;
    use auralune_desktop::commands::tools::{ToolSource, refresh_tools_sync};

    let root = PathBuf::from(
        std::env::var("AURALUNE_LIVE_TOOLS_DIR").expect("set AURALUNE_LIVE_TOOLS_DIR"),
    );
    // The download crate only writes below `$XDG_DATA_HOME/<app id>`.
    // SAFETY: this ignored test is run on its own, and nothing has been spawned yet.
    unsafe { std::env::set_var("XDG_DATA_HOME", &root) };
    let data_dir = root.join("com.auralune.player");
    std::fs::create_dir_all(&data_dir).unwrap();

    for tool in ToolId::ALL {
        let started = std::time::Instant::now();
        install_tool(&data_dir, tool, None)
            .await
            .unwrap_or_else(|e| panic!("installing {} failed: {e:?}", tool.label()));
        eprintln!("{} installed in {:?}", tool.label(), started.elapsed());
    }

    let status = refresh_tools_sync(&data_dir);
    eprintln!("{status:#?}");
    assert_eq!(status.yt_dlp.source, ToolSource::Managed);
    assert_eq!(status.deno.source, ToolSource::Managed);
    assert!(status.deno.meets_min_version);
    let runtime = status.js_runtime.expect("a JS runtime is chosen");
    assert_eq!(runtime.name, "deno");
    assert!(runtime.path.starts_with(&*data_dir.to_string_lossy()));

    let pending = check_managed_updates(&data_dir).await.unwrap();
    assert!(
        pending.is_empty(),
        "fresh installs report updates: {pending:?}"
    );
}

#[test]
fn ytdlp_js_runtime_options_need_2025_11_12_or_newer() {
    use auralune_desktop::commands::tools::versions::{
        YTDLP_MIN_VERSION, meets_min_version, ytdlp_supports_js_runtimes,
    };
    assert!(!ytdlp_supports_js_runtimes(Some("2025.10.22")));
    assert!(ytdlp_supports_js_runtimes(Some("2025.11.12")));
    assert!(ytdlp_supports_js_runtimes(Some("2026.03.17.post1")));
    assert!(ytdlp_supports_js_runtimes(None));
    // The same bar decides whether Settings offers an update.
    assert!(!meets_min_version(Some("2024.04.09"), YTDLP_MIN_VERSION));
    assert!(meets_min_version(Some("2026.12.06"), YTDLP_MIN_VERSION));
}

#[test]
fn windows_tool_asset_names_and_specs() {
    use auralune_desktop::commands::tools::install::install_spec_for;
    use auralune_desktop::commands::tools::versions::{
        deno_archive_entry_for, deno_asset_name_for, tool_executable_name_for, ytdlp_asset_name_for,
    };
    use auralune_desktop::platform::TargetOs;

    assert_eq!(
        ytdlp_asset_name_for(TargetOs::Windows, "x86_64"),
        Some("yt-dlp.exe")
    );
    assert_eq!(
        deno_asset_name_for(TargetOs::Windows, "x86_64"),
        Some("deno-x86_64-pc-windows-msvc.zip")
    );
    assert_eq!(deno_archive_entry_for(TargetOs::Windows), "deno.exe");
    assert_eq!(deno_archive_entry_for(TargetOs::Linux), "deno");
    assert_eq!(
        tool_executable_name_for(TargetOs::Windows, ToolId::YtDlp),
        "yt-dlp.exe"
    );
    assert_eq!(
        tool_executable_name_for(TargetOs::Windows, ToolId::Deno),
        "deno.exe"
    );
    assert_eq!(ytdlp_asset_name_for(TargetOs::Windows, "aarch64"), None);

    let ytdlp = install_spec_for(ToolId::YtDlp, TargetOs::Windows, "x86_64").unwrap();
    assert_eq!(ytdlp.asset_name, "yt-dlp.exe");
    assert_eq!(ytdlp.archive_entry, None);

    let deno = install_spec_for(ToolId::Deno, TargetOs::Windows, "x86_64").unwrap();
    assert_eq!(deno.asset_name, "deno-x86_64-pc-windows-msvc.zip");
    assert_eq!(deno.archive_entry, Some("deno.exe"));
}
