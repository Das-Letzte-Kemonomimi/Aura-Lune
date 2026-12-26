//! Update logic: asset choice, checksums, release comparison and throttling, plus
//! release checks against a local HTTP server (without access to GitHub).

#[cfg(target_os = "linux")]
use auralune_desktop::commands::error::{CommandError, ErrorCode};
use auralune_desktop::platform::TargetOs;
#[cfg(target_os = "linux")]
use auralune_desktop::platform::updater::finalize_install;
use auralune_desktop::updater::check::{
    CheckContext, GhAsset, GhRelease, check_release, digest_sha256, evaluate_stable, find_previous,
    is_bazzite_like, parse_sha256sums, resolve_sha256, select_asset, select_asset_for,
    select_asset_for_kind, select_previous, target_os_for_install_kind,
};
#[cfg(target_os = "linux")]
use auralune_desktop::updater::install::restart_target;
use auralune_desktop::updater::install::{looks_like_appimage, staging_path, validate_asset_url};
use auralune_desktop::updater::{
    CHECK_INTERVAL_SECS, InstallKind, RETRY_AFTER_FAILURE_SECS, STARTUP_MIN_GAP_SECS, UpdateAsset,
    background_check_due, can_self_install, checks_for_updates, retry_paused, should_check,
    skips_left_version, startup_check_due,
};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;

const SHA_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SHA_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

fn asset(name: &str) -> GhAsset {
    GhAsset {
        name: name.to_string(),
        browser_download_url: format!("https://github.com/o/r/releases/download/t/{name}"),
        size: 10,
        digest: None,
    }
}

fn release(tag: &str, commitish: &str, assets: Vec<GhAsset>) -> GhRelease {
    GhRelease {
        tag_name: tag.to_string(),
        html_url: "https://github.com/o/r/releases/tag/t".to_string(),
        target_commitish: commitish.to_string(),
        body: Some("notes".to_string()),
        draft: false,
        prerelease: false,
        assets,
    }
}

fn ctx<'a>(
    channel: &'a str,
    version: &'a str,
    commit: &'a str,
    kind: InstallKind,
) -> CheckContext<'a> {
    CheckContext {
        api_base: "http://unused",
        channel,
        version,
        commit,
        install_kind: kind,
        prefer_bazzite: false,
        now: 42,
    }
}

#[test]
fn asset_selection_prefers_bazzite_only_when_asked() {
    let assets = vec![
        asset("Auralune_1.2.0_bazzite_amd64.AppImage"),
        asset("Auralune_1.2.0_amd64.AppImage"),
        asset("SHA256SUMS"),
    ];
    assert_eq!(
        select_asset_for(&assets, TargetOs::Linux, true)
            .unwrap()
            .name,
        "Auralune_1.2.0_bazzite_amd64.AppImage"
    );
    assert_eq!(
        select_asset_for(&assets, TargetOs::Linux, false)
            .unwrap()
            .name,
        "Auralune_1.2.0_amd64.AppImage"
    );
}

#[test]
fn asset_selection_falls_back_and_ignores_non_appimages() {
    let generic_only = vec![asset("Auralune_1.2.0_amd64.AppImage"), asset("notes.txt")];
    assert_eq!(
        select_asset_for(&generic_only, TargetOs::Linux, true)
            .unwrap()
            .name,
        "Auralune_1.2.0_amd64.AppImage"
    );
    let bazzite_only = vec![asset("Auralune_1.2.0_bazzite_amd64.AppImage")];
    assert!(select_asset_for(&bazzite_only, TargetOs::Linux, false).is_none());
    assert!(select_asset_for(&[asset("SHA256SUMS")], TargetOs::Linux, false).is_none());

    let with_bundler_tools = vec![
        asset("linuxdeploy-plugin-appimage.AppImage"),
        asset("linuxdeploy-07333c6-x86_64.AppImage"),
        asset("Auralune_1.2.0_amd64.AppImage"),
    ];
    assert_eq!(
        select_asset_for(&with_bundler_tools, TargetOs::Linux, false)
            .unwrap()
            .name,
        "Auralune_1.2.0_amd64.AppImage"
    );
    assert!(
        select_asset_for(
            &[asset("linuxdeploy-plugin-appimage.AppImage")],
            TargetOs::Linux,
            false
        )
        .is_none()
    );
}

#[test]
fn windows_asset_selection_matches_install_kind() {
    let assets = vec![
        asset("Auralune_2.7.1_amd64.AppImage"),
        asset("Auralune_2.7.1_x64-portable.zip"),
        asset("Auralune_2.7.1_x64-setup.exe"),
        asset("helper-tool.exe"),
        asset("SHA256SUMS"),
    ];
    assert_eq!(
        select_asset_for(&assets, TargetOs::Windows, false)
            .unwrap()
            .name,
        "Auralune_2.7.1_x64-setup.exe"
    );
    assert_eq!(
        select_asset_for_kind(&assets, InstallKind::WindowsNsis, false)
            .unwrap()
            .name,
        "Auralune_2.7.1_x64-setup.exe"
    );
    assert_eq!(
        select_asset_for_kind(&assets, InstallKind::WindowsPortable, false)
            .unwrap()
            .name,
        "Auralune_2.7.1_x64-portable.zip"
    );
    assert_eq!(
        select_asset_for_kind(&assets, InstallKind::WindowsPortableReadOnly, false)
            .unwrap()
            .name,
        "Auralune_2.7.1_x64-portable.zip"
    );
    assert_eq!(
        select_asset_for(&assets, TargetOs::Linux, false)
            .unwrap()
            .name,
        "Auralune_2.7.1_amd64.AppImage"
    );
    let current = select_asset(&assets, false).unwrap();
    assert_eq!(
        current.name,
        select_asset_for(&assets, TargetOs::CURRENT, false)
            .unwrap()
            .name
    );
    assert_eq!(
        target_os_for_install_kind(InstallKind::WindowsNsis),
        TargetOs::Windows
    );
    assert_eq!(
        target_os_for_install_kind(InstallKind::WindowsPortable),
        TargetOs::Windows
    );
    assert_eq!(
        target_os_for_install_kind(InstallKind::WindowsPortableReadOnly),
        TargetOs::Windows
    );
    assert!(
        select_asset_for(
            &[asset("Auralune_2.7.1_x64-portable.zip")],
            TargetOs::Windows,
            false
        )
        .is_none()
    );

    // evaluate_stable sets can_install correctly for Windows portable variants.
    let portable_ctx = ctx("stable", "2.7.0", "x", InstallKind::WindowsPortable);
    let with_zip =
        evaluate_stable(&release("v2.7.1", "main", assets.clone()), &portable_ctx).unwrap();
    assert!(with_zip.available && with_zip.can_install);
    assert_eq!(
        with_zip.asset.unwrap().name,
        "Auralune_2.7.1_x64-portable.zip"
    );

    let without_zip = evaluate_stable(
        &release(
            "v2.7.1",
            "main",
            vec![asset("Auralune_2.7.1_x64-setup.exe")],
        ),
        &portable_ctx,
    )
    .unwrap();
    assert!(without_zip.available && !without_zip.can_install);

    let ro_ctx = ctx("stable", "2.7.0", "x", InstallKind::WindowsPortableReadOnly);
    let ro_info = evaluate_stable(&release("v2.7.1", "main", assets), &ro_ctx).unwrap();
    assert!(ro_info.available && !ro_info.can_install);
    assert_eq!(
        ro_info.asset.unwrap().name,
        "Auralune_2.7.1_x64-portable.zip"
    );
}

#[test]
fn bazzite_detection_matches_install_sh_rules() {
    assert!(is_bazzite_like("NAME=Bazzite\nID=bazzite\n"));
    assert!(is_bazzite_like("ID=fedora\n"));
    assert!(is_bazzite_like(
        "ID=nobara\nID_LIKE=\"rhel centos fedora\"\n"
    ));
    assert!(!is_bazzite_like("ID=arch\nID_LIKE=archlinux\n"));
    assert!(!is_bazzite_like("ID=ubuntu\nID_LIKE=debian\n"));
}

#[test]
fn sha256sums_are_parsed_in_text_and_binary_mode() {
    let text = format!("{SHA_A}  Auralune_1.2.0_amd64.AppImage\n{SHA_B} *other.AppImage\n");
    assert_eq!(
        parse_sha256sums(&text, "Auralune_1.2.0_amd64.AppImage").as_deref(),
        Some(SHA_A)
    );
    assert_eq!(
        parse_sha256sums(&text, "other.AppImage").as_deref(),
        Some(SHA_B)
    );
    assert_eq!(parse_sha256sums(&text, "missing.AppImage"), None);
    // A similar name (suffix/prefix) must not match, and a short checksum is rejected.
    assert_eq!(parse_sha256sums(&text, "amd64.AppImage"), None);
    assert_eq!(
        parse_sha256sums("abc123  file.AppImage\n", "file.AppImage"),
        None
    );
}

#[test]
fn sha256sums_parse_powershell_get_filehash_format() {
    let deno_hash_upper = "A450F28DE01BCAD49005EB4A1963883E871C19A0A1F642292882E5D079F3482D";
    let deno_hash_lower = deno_hash_upper.to_ascii_lowercase();
    let single = format!(
        "\u{feff}\r\nAlgorithm : SHA256\r\nHash      : {deno_hash_upper}\r\nPath      : C:\\a\\deno\\deno\\target\\release\\deno-x86_64-pc-windows-msvc.zip\r\n\r\n"
    );
    assert_eq!(
        parse_sha256sums(&single, "deno-x86_64-pc-windows-msvc.zip").as_deref(),
        Some(deno_hash_lower.as_str())
    );
    assert_eq!(parse_sha256sums(&single, "other.zip"), None);

    let multi = format!(
        "Algorithm : SHA256\r\nHash      : {}\r\nPath      : C:\\build\\first.zip\r\n\r\nAlgorithm : SHA256\r\nHash      : {}\r\nPath      : /tmp/second.zip\r\n",
        SHA_A.to_ascii_uppercase(),
        SHA_B.to_ascii_uppercase()
    );
    assert_eq!(
        parse_sha256sums(&multi, "first.zip").as_deref(),
        Some(SHA_A)
    );
    assert_eq!(
        parse_sha256sums(&multi, "second.zip").as_deref(),
        Some(SHA_B)
    );

    let no_blank_sep = format!(
        "Algorithm : SHA256\nHash : {SHA_A}\nPath : C:\\first.zip\nAlgorithm : SHA256\nHash : {SHA_B}\nPath : C:\\second.zip\n"
    );
    assert_eq!(
        parse_sha256sums(&no_blank_sep, "first.zip").as_deref(),
        Some(SHA_A)
    );
    assert_eq!(
        parse_sha256sums(&no_blank_sep, "second.zip").as_deref(),
        Some(SHA_B)
    );

    let sha512 = format!("Algorithm : SHA512\nHash : {SHA_A}\nPath : C:\\file.zip\n");
    assert_eq!(parse_sha256sums(&sha512, "file.zip"), None);

    let md5 = "Algorithm : MD5\nHash : d41d8cd98f00b204e9800998ecf8427e\nPath : C:\\file.zip\n";
    assert_eq!(parse_sha256sums(md5, "file.zip"), None);

    let short_hash = "Algorithm : SHA256\nHash : abcdef\nPath : C:\\file.zip\n";
    assert_eq!(parse_sha256sums(short_hash, "file.zip"), None);
}

#[test]
fn api_digest_must_be_a_full_sha256() {
    assert_eq!(
        digest_sha256(&format!("sha256:{SHA_A}")).as_deref(),
        Some(SHA_A)
    );
    assert_eq!(
        digest_sha256(&format!("sha256:{}", SHA_A.to_uppercase())).as_deref(),
        Some(SHA_A)
    );
    assert_eq!(digest_sha256("sha1:abcd"), None);
    assert_eq!(digest_sha256("sha256:abcd"), None);
}

#[test]
fn stable_update_uses_semver_not_string_order() {
    let c = ctx("stable", "1.1.10", "x", InstallKind::AppImageManaged);
    let newer = release("v1.2.0", "main", vec![asset("a_amd64.AppImage")]);
    let info = evaluate_stable(&newer, &c).unwrap();
    assert!(info.available && info.can_install);
    assert_eq!(info.latest_version.as_deref(), Some("1.2.0"));

    let same = evaluate_stable(&release("v1.1.10", "main", vec![]), &c).unwrap();
    assert!(!same.available);

    // Release 1.1.6 is newer than the developer version 1.1.6-dev of the same number.
    let dev_build = ctx("stable", "1.1.6-dev", "x", InstallKind::System);
    let release_116 = release("v1.1.6", "main", vec![asset("a.AppImage")]);
    let info = evaluate_stable(&release_116, &dev_build).unwrap();
    assert!(info.available);
    assert!(
        !info.can_install,
        "system packages are updated by the package manager"
    );

    assert!(evaluate_stable(&release("not-a-version", "main", vec![]), &c).is_err());
}

fn full_release(tag: &str) -> GhRelease {
    let assets = vec![
        asset("Auralune_amd64.AppImage"),
        asset("Auralune_x64-setup.exe"),
        asset("Auralune_x64-portable.zip"),
        asset("SHA256SUMS"),
    ];
    release(tag, "main", assets)
}

fn previous_of(releases: &[GhRelease], version: &str, kind: InstallKind) -> Option<String> {
    select_previous(releases, &ctx("stable", version, "x", kind), "3.2.0")
        .unwrap()
        .map(|previous| previous.version)
}

#[test]
fn the_previous_version_is_the_newest_older_release() {
    let kind = InstallKind::AppImageManaged;
    // GitHub sorts by date: a fix for an old version may come first.
    let releases = ["v3.2.1", "v3.10.0", "v3.9.0", "v3.3.0", "v3.2.0", "v3.1.0"].map(full_release);
    assert_eq!(previous_of(&releases, "3.10.0", kind).unwrap(), "3.9.0");
    assert_eq!(previous_of(&releases, "3.3.0", kind).unwrap(), "3.2.1");
    assert_eq!(
        previous_of(&releases, "3.10.1-dev", kind).unwrap(),
        "3.10.0"
    );
    // 3.1.0 cannot work with the library of this version.
    assert_eq!(previous_of(&releases, "3.2.0", kind), None);
    assert_eq!(previous_of(&[], "3.3.0", kind), None);
}

#[test]
fn drafts_test_versions_and_releases_without_a_fitting_file_are_not_offered() {
    let mut draft = full_release("v3.2.9");
    draft.draft = true;
    let mut prerelease = full_release("v3.2.8");
    prerelease.prerelease = true;
    let releases = [
        draft,
        prerelease,
        full_release("v3.2.7-rc.1"),
        full_release("nightly"),
        release("v3.2.6", "main", vec![asset("Auralune_amd64.AppImage")]),
        full_release("v3.2.5"),
    ];
    let previous = |kind| previous_of(&releases, "3.3.0", kind);
    assert_eq!(previous(InstallKind::AppImageManaged).unwrap(), "3.2.6");
    assert_eq!(previous(InstallKind::WindowsNsis).unwrap(), "3.2.5");

    let windows = ctx("stable", "3.3.0", "x", InstallKind::WindowsPortable);
    let found = select_previous(&releases, &windows, "3.2.0").unwrap();
    assert_eq!(found.unwrap().asset.name, "Auralune_x64-portable.zip");
}

#[test]
fn going_back_skips_the_version_left_but_keeps_a_newer_skipped_one() {
    assert!(skips_left_version("3.3.0", None));
    assert!(skips_left_version("3.3.0", Some("")));
    assert!(skips_left_version("3.3.0", Some("3.2.0")));
    assert!(!skips_left_version("3.3.0", Some("3.4.0")));
}

#[test]
fn background_checks_are_throttled_to_six_hours() {
    let now = 1_000_000;
    assert!(should_check(now, None, false));
    assert!(!should_check(now, Some(now - 60), false));
    assert!(!should_check(
        now,
        Some(now - CHECK_INTERVAL_SECS + 1),
        false
    ));
    assert!(should_check(now, Some(now - CHECK_INTERVAL_SECS), false));
    assert!(
        should_check(now, Some(now - 60), true),
        "force bypasses throttling"
    );
    assert!(
        should_check(now, Some(now + 500), false),
        "clock set back → check again"
    );
}

#[test]
fn background_loop_follows_the_saved_last_check_not_its_own_timer() {
    let now = 1_000_000;
    assert!(background_check_due(now, None, None), "never checked");
    assert!(
        !background_check_due(now, Some(now - CHECK_INTERVAL_SECS + 1), None),
        "restart just before the 6 h mark: wait for the remaining seconds, not another 6 h"
    );
    assert!(
        background_check_due(now, Some(now - CHECK_INTERVAL_SECS), None),
        "6 h of wall-clock time (e.g. after suspend) makes a check due"
    );
}

#[test]
fn startup_check_runs_on_every_open_but_not_twice_within_five_minutes() {
    let now = 1_000_000;
    assert!(startup_check_due(now, None, false), "never checked");
    assert!(
        startup_check_due(now, Some(now - 60 * 60), true),
        "opened within the 6 h window still checks"
    );
    assert!(
        !startup_check_due(now, Some(now - 60), true),
        "quick re-open"
    );
    assert!(!startup_check_due(
        now,
        Some(now - STARTUP_MIN_GAP_SECS + 1),
        true
    ));
    assert!(startup_check_due(
        now,
        Some(now - STARTUP_MIN_GAP_SECS),
        true
    ));
    assert!(
        startup_check_due(now, Some(now + 500), true),
        "clock set back"
    );
}

#[test]
fn first_open_after_an_update_checks_even_right_after_the_previous_check() {
    let now = 1_000_000;
    assert!(
        startup_check_due(now, Some(now - 60), false),
        "installing checks just before the restart, but that result is for the old build"
    );
}

#[test]
fn retry_pause_ends_at_its_deadline() {
    let now = 1_000_000;
    assert!(!retry_paused(now, None));
    assert!(retry_paused(now, Some(now + 1)));
    assert!(!retry_paused(now, Some(now)));
}

#[test]
fn background_loop_pauses_after_a_failed_check() {
    let now = 1_000_000;
    let old = Some(now - CHECK_INTERVAL_SECS - 10);
    assert!(background_check_due(now, old, None));
    assert!(
        !background_check_due(now, old, Some(now + RETRY_AFTER_FAILURE_SECS)),
        "no hammering GitHub while offline or rate limited"
    );
    assert!(background_check_due(
        now + RETRY_AFTER_FAILURE_SECS,
        old,
        Some(now + RETRY_AFTER_FAILURE_SECS)
    ));
    assert!(
        !background_check_due(now, Some(now - 60), Some(now - 1)),
        "an expired pause does not override the 6 h throttle"
    );
}

#[test]
fn flatpak_installs_leave_updates_to_flatpak() {
    assert!(!checks_for_updates(InstallKind::Flatpak));
    assert!(!can_self_install(InstallKind::Flatpak));
    assert!(checks_for_updates(InstallKind::System));
}

#[test]
fn asset_urls_must_be_https_github() {
    assert!(validate_asset_url("https://github.com/o/r/releases/download/t/a.AppImage").is_ok());
    assert!(validate_asset_url("https://objects.githubusercontent.com/x/a").is_ok());
    for bad in [
        "http://github.com/o/r/a.AppImage",
        "https://evil.example.com/a.AppImage",
        "https://github.com.evil.example/a",
        "https://notgithub.com/a",
        "file:///etc/passwd",
        "not a url",
    ] {
        assert!(validate_asset_url(bad).is_err(), "{bad}");
    }
}

#[test]
fn staging_file_sits_next_to_the_target() {
    let target = Path::new("/home/u/.local/share/auralune/auralune.AppImage");
    assert_eq!(
        staging_path(target),
        Path::new("/home/u/.local/share/auralune/auralune.AppImage.update")
    );
}

/// HTTP server answering the paths from the map: `path → (status, extra headers, body)`.
fn serve(routes: HashMap<&'static str, (u16, &'static str, String)>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let request = String::from_utf8_lossy(&buf[..n]).to_string();
            let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
            let (status, headers, body) =
                routes
                    .get(path.as_str())
                    .cloned()
                    .unwrap_or((404, "", String::new()));
            let _ = write!(
                stream,
                "HTTP/1.1 {status} X\r\n{headers}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    base
}

fn release_json(tag: &str, commitish: &str) -> String {
    serde_json::json!({
        "tag_name": tag,
        "html_url": "https://github.com/o/r/releases/tag/x",
        "target_commitish": commitish,
        "body": "changelog",
        "assets": [
            { "name": "Auralune_amd64.AppImage", "browser_download_url": "https://github.com/o/r/releases/download/x/Auralune_amd64.AppImage", "size": 1234, "digest": format!("sha256:{SHA_A}") },
            { "name": "SHA256SUMS", "browser_download_url": "https://github.com/o/r/releases/download/x/SHA256SUMS", "size": 100 }
        ]
    })
    .to_string()
}

fn http_ctx<'a>(
    base: &'a str,
    channel: &'a str,
    version: &'a str,
    commit: &'a str,
) -> CheckContext<'a> {
    CheckContext {
        api_base: base,
        channel,
        version,
        commit,
        install_kind: InstallKind::AppImageManaged,
        prefer_bazzite: false,
        now: 7,
    }
}

#[tokio::test]
async fn stable_channel_reads_releases_latest_only() {
    let mut routes = HashMap::new();
    routes.insert(
        "/releases/latest",
        (200, "", release_json("v1.3.0", "main")),
    );
    let base = serve(routes);
    let client = metadata::http::build_client(std::time::Duration::from_secs(5)).unwrap();

    let info = check_release(&client, &http_ctx(&base, "stable", "1.1.6", "x"))
        .await
        .unwrap();
    assert!(info.available);
    assert_eq!(info.latest_version.as_deref(), Some("1.3.0"));
    let asset = info.asset.unwrap();
    assert_eq!(asset.sha256.as_deref(), Some(SHA_A));
    assert!(asset.checksums_url.is_some());
}

#[tokio::test]
async fn the_previous_version_comes_from_the_list_of_releases() {
    let list = format!(
        "[{},{}]",
        release_json("v3.3.0", "main"),
        release_json("v3.2.0", "main")
    );
    let base = serve(HashMap::from([("/releases?per_page=30", (200, "", list))]));
    let client = metadata::http::build_client(std::time::Duration::from_secs(5)).unwrap();

    let previous = find_previous(&client, &http_ctx(&base, "stable", "3.3.0", "x"), "3.2.0")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(previous.version, "3.2.0");
    assert_eq!(previous.asset.sha256.as_deref(), Some(SHA_A));
}

#[tokio::test]
async fn rate_limit_and_missing_release_are_reported_with_codes() {
    let mut routes = HashMap::new();
    routes.insert(
        "/releases/latest",
        (
            403,
            "X-RateLimit-Remaining: 0\r\nX-RateLimit-Reset: 1900000000\r\n",
            String::new(),
        ),
    );
    let base = serve(routes);
    let client = metadata::http::build_client(std::time::Duration::from_secs(5)).unwrap();

    let limited = check_release(&client, &http_ctx(&base, "stable", "1.1.6", "x"))
        .await
        .unwrap_err();
    assert_eq!(serde_json::to_value(&limited).unwrap()["code"], "network");
    assert!(limited.message.contains("1900000000"));

    let empty_base = serve(HashMap::new());
    let missing = check_release(&client, &http_ctx(&empty_base, "stable", "1.1.6", "x"))
        .await
        .unwrap_err();
    assert_eq!(serde_json::to_value(&missing).unwrap()["code"], "not_found");
}

#[tokio::test]
async fn checksum_comes_from_digest_then_sha256sums_and_is_otherwise_refused() {
    let mut routes = HashMap::new();
    routes.insert(
        "/SHA256SUMS",
        (200, "", format!("{SHA_B}  Auralune_amd64.AppImage\n")),
    );
    let base = serve(routes);
    let client = metadata::http::build_client(std::time::Duration::from_secs(5)).unwrap();
    let mut asset = UpdateAsset {
        name: "Auralune_amd64.AppImage".to_string(),
        url: "https://github.com/o/r/a".to_string(),
        size: 1,
        sha256: Some(SHA_A.to_string()),
        checksums_url: Some(format!("{base}/SHA256SUMS")),
    };
    assert_eq!(resolve_sha256(&client, &asset).await.unwrap(), SHA_A);

    asset.sha256 = None;
    assert_eq!(resolve_sha256(&client, &asset).await.unwrap(), SHA_B);

    asset.name = "unlisted.AppImage".to_string();
    let err = resolve_sha256(&client, &asset).await.unwrap_err();
    assert_eq!(serde_json::to_value(&err).unwrap()["code"], "validation");

    asset.checksums_url = None;
    let err = resolve_sha256(&client, &asset).await.unwrap_err();
    assert_eq!(serde_json::to_value(&err).unwrap()["code"], "validation");
}

#[cfg(target_os = "linux")]
#[test]
fn downloaded_file_must_look_like_an_elf_appimage() {
    let dir = std::env::temp_dir().join(format!("auralune-update-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let elf = dir.join("ok.AppImage");
    let html = dir.join("bad.AppImage");
    std::fs::write(&elf, b"\x7fELF\x02\x01\x01").unwrap();
    std::fs::write(&html, b"<html>rate limited</html>").unwrap();
    assert!(looks_like_appimage(&elf));
    assert!(!looks_like_appimage(&html));
    assert!(!looks_like_appimage(&dir.join("missing")));
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(target_os = "windows")]
#[test]
fn downloaded_file_must_look_like_a_windows_pe_installer() {
    let dir = std::env::temp_dir().join(format!("auralune-update-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let pe = dir.join("ok-setup.exe");
    let html = dir.join("bad-setup.exe");
    let elf = dir.join("linux.AppImage");
    std::fs::write(&pe, b"MZ\x90\x00").unwrap();
    std::fs::write(&html, b"<html>rate limited</html>").unwrap();
    std::fs::write(&elf, b"\x7fELF\x02\x01\x01").unwrap();
    assert!(looks_like_appimage(&pe));
    assert!(!looks_like_appimage(&html));
    assert!(!looks_like_appimage(&elf));
    assert!(!looks_like_appimage(&dir.join("missing")));
    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(target_os = "linux")]
#[test]
fn restart_prefers_the_launcher_and_falls_back_to_the_appimage() {
    let home = std::env::temp_dir().join(format!("auralune-restart-test-{}", std::process::id()));
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    let appimage = "/home/u/.local/share/auralune/auralune.AppImage";
    assert_eq!(
        restart_target(InstallKind::AppImageManaged, Some(&home), Some(appimage)),
        Some(Path::new(appimage).to_path_buf())
    );
    assert_eq!(
        restart_target(InstallKind::AppImageManaged, Some(&home), None),
        None,
        "without a launcher and without APPIMAGE there is nothing to start"
    );
    std::fs::write(bin.join("auralune"), "#!/bin/sh\n").unwrap();
    assert_eq!(
        restart_target(InstallKind::AppImageManaged, Some(&home), Some(appimage)),
        Some(bin.join("auralune"))
    );
    assert_eq!(
        restart_target(InstallKind::AppImageManaged, Some(&home), None),
        Some(bin.join("auralune"))
    );
    let _ = std::fs::remove_dir_all(&home);
}

/// Folder with an installed AppImage and a downloaded work file, removed at the end of the test.
#[cfg(target_os = "linux")]
struct UpdateDir(std::path::PathBuf);

#[cfg(target_os = "linux")]
impl UpdateDir {
    fn new(label: &str, downloaded: &[u8]) -> Self {
        let dir =
            std::env::temp_dir().join(format!("auralune-finalize-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dir = Self(dir);
        std::fs::write(dir.target(), "old version").unwrap();
        std::fs::write(dir.staging(), downloaded).unwrap();
        dir
    }

    fn target(&self) -> std::path::PathBuf {
        self.0.join("auralune.AppImage")
    }

    fn staging(&self) -> std::path::PathBuf {
        staging_path(&self.target())
    }

    async fn finalize(&self) -> Result<(), CommandError> {
        finalize_install(
            InstallKind::AppImageManaged,
            &self.staging(),
            &self.target(),
        )
        .await
    }
}

#[cfg(target_os = "linux")]
impl Drop for UpdateDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn finalize_makes_the_appimage_executable_and_replaces_the_old_file() {
    use std::os::unix::fs::PermissionsExt;
    let dir = UpdateDir::new("replace", b"\x7fELF new version");
    let mut running = std::fs::File::open(dir.target()).unwrap();

    dir.finalize().await.unwrap();

    assert_eq!(std::fs::read(dir.target()).unwrap(), b"\x7fELF new version");
    let mode = std::fs::metadata(dir.target()).unwrap().permissions();
    assert_eq!(mode.mode() & 0o777, 0o755);
    assert!(!dir.staging().exists());
    let mut still_open = String::new();
    running.read_to_string(&mut still_open).unwrap();
    assert_eq!(
        still_open, "old version",
        "the running app keeps the file it was started from"
    );
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn finalize_refuses_a_file_that_is_not_elf() {
    let dir = UpdateDir::new("not-elf", b"<html></html>");

    let refused = dir.finalize().await.unwrap_err();

    assert_eq!(refused.code, ErrorCode::Validation);
    assert_eq!(std::fs::read(dir.target()).unwrap(), b"old version");
    assert_eq!(std::fs::read(dir.staging()).unwrap(), b"<html></html>");
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn finalize_reports_a_missing_work_file() {
    let dir = UpdateDir::new("missing", b"");
    std::fs::remove_file(dir.staging()).unwrap();

    let failed = dir.finalize().await.unwrap_err();

    assert_eq!(failed.code, ErrorCode::Validation);
    assert_eq!(std::fs::read(dir.target()).unwrap(), b"old version");
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn finalize_reports_a_failed_replacement() {
    let dir = UpdateDir::new("blocked", b"\x7fELF new version");
    // A folder with something in it cannot be replaced by a file.
    std::fs::remove_file(dir.target()).unwrap();
    std::fs::create_dir_all(dir.target().join("kept")).unwrap();

    let failed = dir.finalize().await.unwrap_err();

    assert_eq!(failed.code, ErrorCode::Io);
    assert!(
        failed
            .message
            .contains("Failed to replace the AppImage file"),
        "{failed}"
    );
    assert!(dir.target().join("kept").is_dir());
}
