//! Tests for the external tools manager (managed yt-dlp and Deno): pure helpers and zip extraction.

use auralune_desktop::commands::tools::auto_update::{check_is_due, is_update_available};
use auralune_desktop::commands::tools::install::{extract_zip_entry, install_spec};
use auralune_desktop::commands::tools::versions::{
    choose_js_runtime, deno_asset_name, meets_min_version, parse_version_triplet, version_token,
    ytdlp_asset_name, DenoCandidate, DENO_MIN_VERSION,
};
use auralune_desktop::commands::tools::ToolId;
use auralune_desktop::setup::JsRuntimeKind;
use std::io::Write;
use std::path::PathBuf;

#[test]
fn asset_names_cover_supported_architectures_only() {
    assert_eq!(ytdlp_asset_name("x86_64"), Some("yt-dlp_linux"));
    assert_eq!(ytdlp_asset_name("aarch64"), Some("yt-dlp_linux_aarch64"));
    assert_eq!(
        deno_asset_name("x86_64"),
        Some("deno-x86_64-unknown-linux-gnu.zip")
    );
    assert_eq!(
        deno_asset_name("aarch64"),
        Some("deno-aarch64-unknown-linux-gnu.zip")
    );
    assert_eq!(ytdlp_asset_name("riscv64"), None);
    assert!(install_spec(ToolId::Deno, "riscv64").is_err());
}

#[test]
fn install_specs_point_at_github_assets_and_checksums() {
    let ytdlp = install_spec(ToolId::YtDlp, "x86_64").unwrap();
    assert!(ytdlp
        .asset_url
        .starts_with("https://github.com/yt-dlp/yt-dlp/releases/latest/download/"));
    assert!(ytdlp.checksum_url.ends_with("/SHA2-256SUMS"));
    assert_eq!(ytdlp.archive_entry, None);

    let deno = install_spec(ToolId::Deno, "x86_64").unwrap();
    assert!(deno
        .asset_url
        .starts_with("https://github.com/denoland/deno/releases/latest/download/"));
    assert_eq!(deno.checksum_url, format!("{}.sha256sum", deno.asset_url));
    assert_eq!(deno.archive_entry, Some("deno"));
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
