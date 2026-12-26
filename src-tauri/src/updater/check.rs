//! Release checks on GitHub. Requests go through `metadata::http` (shared User-Agent,
//! retries, protection against redirects to local addresses); the conclusions drawn from the response
//! are in the pure functions below.

use super::{CHECKSUMS_ASSET, InstallKind, PreviousRelease, UpdateAsset, UpdateInfo};
use crate::commands::error::{CommandError, ErrorCode};
use crate::platform::TargetOs;
use domain::version::Version;
use metadata::http::send_with_retry;
use serde::Deserialize;
use serde::de::DeserializeOwned;

/// Maximum length of the release notes passed to the UI.
const MAX_NOTES_CHARS: usize = 4000;
/// Maximum size of the `SHA256SUMS` file.
const MAX_CHECKSUMS_BYTES: u64 = 256 * 1024;
/// How many of the newest releases are searched for the previous version.
const RELEASES_SEARCHED: usize = 30;

#[derive(Debug, Clone, Deserialize)]
pub struct GhAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub size: u64,
    /// `sha256:<hex>`: GitHub adds this field to assets uploaded after 2025.
    #[serde(default)]
    pub digest: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GhRelease {
    pub tag_name: String,
    #[serde(default)]
    pub html_url: String,
    #[serde(default)]
    pub target_commitish: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub assets: Vec<GhAsset>,
}

/// Check parameters (the current build + environment).
#[derive(Debug, Clone)]
pub struct CheckContext<'a> {
    pub api_base: &'a str,
    pub channel: &'a str,
    pub version: &'a str,
    pub commit: &'a str,
    pub install_kind: InstallKind,
    pub prefer_bazzite: bool,
    pub now: u64,
}

fn network_error(message: impl Into<String>) -> CommandError {
    CommandError::new(ErrorCode::Network, message)
}

/// Whether the `/etc/os-release` contents are Bazzite/Fedora (the same rule as in `install.sh`).
pub fn is_bazzite_like(os_release: &str) -> bool {
    os_release.lines().any(|line| {
        let line = line.trim().to_ascii_lowercase();
        let id_match = matches!(line.as_str(), "id=bazzite" | "id=fedora");
        let like_match =
            line.starts_with("id_like=") && (line.contains("fedora") || line.contains("bazzite"));
        id_match || like_match
    })
}

/// Maps an `InstallKind` to the OS whose release asset should be downloaded.
pub fn target_os_for_install_kind(kind: InstallKind) -> TargetOs {
    match kind {
        InstallKind::WindowsNsis
        | InstallKind::WindowsPortable
        | InstallKind::WindowsPortableReadOnly => TargetOs::Windows,
        InstallKind::AppImageManaged
        | InstallKind::AppImageOther
        | InstallKind::Flatpak
        | InstallKind::System => TargetOs::Linux,
        InstallKind::DevServer => TargetOs::CURRENT,
    }
}

fn find_windows_asset<'a>(assets: &'a [GhAsset], suffix: &str) -> Option<&'a GhAsset> {
    let is_auralune = |a: &&GhAsset| a.name.to_ascii_lowercase().contains("auralune");
    let matches = || {
        assets
            .iter()
            .filter(|a| a.name.to_ascii_lowercase().ends_with(suffix))
    };
    matches().find(is_auralune).or_else(|| matches().next())
}

/// Picks the release asset matching a specific [`InstallKind`]:
/// - `WindowsPortable` / `WindowsPortableReadOnly`: `*-portable.zip` (preferring `auralune`).
/// - `WindowsNsis`: `*-setup.exe` (preferring `auralune`).
/// - `DevServer` on Windows: `*-setup.exe`, falling back to `*-portable.zip`.
/// - Linux kinds: `.AppImage`, ignoring bundler helpers and honoring `prefer_bazzite`.
pub fn select_asset_for_kind(
    assets: &[GhAsset],
    kind: InstallKind,
    prefer_bazzite: bool,
) -> Option<&GhAsset> {
    match kind {
        InstallKind::WindowsPortable | InstallKind::WindowsPortableReadOnly => {
            find_windows_asset(assets, "-portable.zip")
        }
        InstallKind::WindowsNsis => find_windows_asset(assets, "-setup.exe"),
        InstallKind::DevServer if TargetOs::CURRENT == TargetOs::Windows => {
            find_windows_asset(assets, "-setup.exe")
                .or_else(|| find_windows_asset(assets, "-portable.zip"))
        }
        _ => select_asset_for(assets, target_os_for_install_kind(kind), prefer_bazzite),
    }
}

/// Picks the release installer/bundle for a specific OS:
/// - Linux: `.AppImage`, ignoring bundler helpers and honoring `prefer_bazzite`.
/// - Windows: `auralune` NSIS `*-setup.exe` installer.
pub fn select_asset_for(
    assets: &[GhAsset],
    os: TargetOs,
    prefer_bazzite: bool,
) -> Option<&GhAsset> {
    let is_auralune = |a: &&GhAsset| a.name.to_ascii_lowercase().contains("auralune");
    match os {
        TargetOs::Windows => find_windows_asset(assets, "-setup.exe"),
        TargetOs::Linux => {
            let is_bundler_tool =
                |name: &str| name.starts_with("linuxdeploy") || name.contains("appimagetool");
            let appimages = || {
                assets.iter().filter(|a| {
                    let lower = a.name.to_ascii_lowercase();
                    lower.ends_with(".appimage") && !is_bundler_tool(&lower)
                })
            };
            let is_bazzite = |a: &&GhAsset| a.name.to_ascii_lowercase().contains("bazzite");
            if prefer_bazzite {
                if let Some(asset) = appimages().find(|a| is_bazzite(a) && is_auralune(a)) {
                    return Some(asset);
                }
                if let Some(asset) = appimages().find(is_bazzite) {
                    return Some(asset);
                }
            }
            appimages()
                .find(|a| !is_bazzite(a) && is_auralune(a))
                .or_else(|| appimages().find(|a| !is_bazzite(a)))
        }
    }
}

/// Picks the release asset for the compiled OS.
pub fn select_asset(assets: &[GhAsset], prefer_bazzite: bool) -> Option<&GhAsset> {
    select_asset_for(assets, TargetOs::CURRENT, prefer_bazzite)
}

/// Extracts the SHA-256 from the API `digest` field (`sha256:<64 hex characters>`).
pub fn digest_sha256(digest: &str) -> Option<String> {
    let hex = digest.trim().strip_prefix("sha256:")?;
    is_sha256_hex(hex).then(|| hex.to_ascii_lowercase())
}

fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Looks up the checksum of `file_name` in `SHA256SUMS` (GNU `<hex>  <name>` / `<hex> *<name>`)
/// or PowerShell `Get-FileHash | Format-List` (`Algorithm` / `Hash` / `Path`) contents.
pub fn parse_sha256sums(text: &str, file_name: &str) -> Option<String> {
    let text = text.trim_start_matches('\u{feff}');
    if let Some(hash) = text.lines().find_map(|line| {
        let (hash, rest) = line.trim().split_once(char::is_whitespace)?;
        let name = rest.trim_start().trim_start_matches('*');
        (name == file_name && is_sha256_hex(hash)).then(|| hash.to_ascii_lowercase())
    }) {
        return Some(hash);
    }
    parse_powershell_file_hash(text, file_name)
}

fn check_powershell_hash_block(
    algorithm: Option<&str>,
    hash: Option<&str>,
    path: Option<&str>,
    file_name: &str,
) -> Option<String> {
    if !algorithm.is_some_and(|a| a.eq_ignore_ascii_case("SHA256")) {
        return None;
    }
    let hash = hash?;
    if !is_sha256_hex(hash) {
        return None;
    }
    let path = path?;
    let basename = path.rsplit(['\\', '/']).next().unwrap_or(path);
    (basename == file_name).then(|| hash.to_ascii_lowercase())
}

fn parse_powershell_file_hash(text: &str, file_name: &str) -> Option<String> {
    let mut algorithm: Option<&str> = None;
    let mut hash: Option<&str> = None;
    let mut path: Option<&str> = None;

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if let Some(found) = check_powershell_hash_block(algorithm, hash, path, file_name) {
                return Some(found);
            }
            algorithm = None;
            hash = None;
            path = None;
            continue;
        }
        let Some((key, value)) = trimmed.split_once(':') else {
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        if key.eq_ignore_ascii_case("algorithm") {
            if algorithm.is_some() {
                if let Some(found) = check_powershell_hash_block(algorithm, hash, path, file_name) {
                    return Some(found);
                }
                hash = None;
                path = None;
            }
            algorithm = Some(value);
        } else if key.eq_ignore_ascii_case("hash") {
            hash = Some(value);
        } else if key.eq_ignore_ascii_case("path") {
            path = Some(value);
        }
    }

    check_powershell_hash_block(algorithm, hash, path, file_name)
}

fn truncate_notes(body: Option<&str>) -> Option<String> {
    let body = body?.trim();
    (!body.is_empty()).then(|| body.chars().take(MAX_NOTES_CHARS).collect())
}

fn update_asset(
    release: &GhRelease,
    kind: InstallKind,
    prefer_bazzite: bool,
) -> Option<UpdateAsset> {
    let asset = select_asset_for_kind(&release.assets, kind, prefer_bazzite)?;
    let checksums_url = release
        .assets
        .iter()
        .find(|a| a.name == CHECKSUMS_ASSET)
        .map(|a| a.browser_download_url.clone());
    Some(UpdateAsset {
        name: asset.name.clone(),
        url: asset.browser_download_url.clone(),
        size: asset.size,
        sha256: asset.digest.as_deref().and_then(digest_sha256),
        checksums_url,
    })
}

fn build_info(
    ctx: &CheckContext<'_>,
    available: bool,
    latest_version: Option<String>,
    latest_commit: Option<String>,
    release: &GhRelease,
) -> UpdateInfo {
    let asset = update_asset(release, ctx.install_kind, ctx.prefer_bazzite);
    let can_install = available && super::can_self_install(ctx.install_kind) && asset.is_some();
    UpdateInfo {
        available,
        channel: ctx.channel.to_string(),
        current_version: ctx.version.to_string(),
        current_commit: ctx.commit.to_string(),
        latest_version,
        latest_commit,
        release_url: (!release.html_url.is_empty()).then(|| release.html_url.clone()),
        release_notes: truncate_notes(release.body.as_deref()),
        asset,
        install_kind: ctx.install_kind,
        can_install,
        checked_at: ctx.now,
    }
}

/// Stable channel: the semver `tag_name` from `releases/latest` versus this build's version.
pub fn evaluate_stable(
    release: &GhRelease,
    ctx: &CheckContext<'_>,
) -> Result<UpdateInfo, CommandError> {
    let latest = release.tag_name.trim().trim_start_matches('v').to_string();
    let available = domain::version::is_newer(&latest, ctx.version)?;
    Ok(build_info(ctx, available, Some(latest), None, release))
}

async fn get_json<T: DeserializeOwned>(
    client: &reqwest::Client,
    url: &str,
) -> Result<T, CommandError> {
    let request = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json");
    let response = send_with_retry(request)
        .await
        .map_err(|e| network_error(format!("Failed to connect to GitHub: {e}")))?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(CommandError::not_found(
            "No release found in the repository",
        ));
    }
    if matches!(status.as_u16(), 403 | 429) {
        let header = |name: &str| {
            response
                .headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string)
        };
        let exhausted = header("x-ratelimit-remaining").as_deref() == Some("0");
        let reset = header("x-ratelimit-reset");
        return Err(network_error(match (exhausted, reset) {
            (true, Some(reset)) => {
                format!("GitHub rate limit exhausted (resets at unix {reset}), try again later")
            }
            _ => format!("GitHub rejected the request (HTTP {status})"),
        }));
    }
    if !status.is_success() {
        return Err(network_error(format!(
            "GitHub returned HTTP error {status}"
        )));
    }
    response
        .json::<T>()
        .await
        .map_err(|e| network_error(format!("Invalid GitHub response: {e}")))
}

/// Fetches the latest stable release and decides whether there is an update.
pub async fn check_release(
    client: &reqwest::Client,
    ctx: &CheckContext<'_>,
) -> Result<UpdateInfo, CommandError> {
    let release: GhRelease = get_json(client, &format!("{}/releases/latest", ctx.api_base)).await?;
    evaluate_stable(&release, ctx)
}

/// The newest stable release that is older than this build, but not older than `oldest`, and has a
/// file for this kind of installation.
pub fn select_previous(
    releases: &[GhRelease],
    ctx: &CheckContext<'_>,
    oldest: &str,
) -> Result<Option<PreviousRelease>, CommandError> {
    let current = Version::parse(ctx.version)?;
    let oldest = Version::parse(oldest)?;
    Ok(releases
        .iter()
        .filter(|release| !release.draft && !release.prerelease)
        .filter_map(|release| Some((Version::parse(&release.tag_name).ok()?, release)))
        .filter(|(version, _)| !version.is_prerelease() && *version < current && *version >= oldest)
        .filter_map(|(version, release)| {
            let previous = PreviousRelease {
                version: release.tag_name.trim().trim_start_matches('v').to_string(),
                asset: update_asset(release, ctx.install_kind, ctx.prefer_bazzite)?,
            };
            Some((version, previous))
        })
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(_, previous)| previous))
}

/// Fetches the list of releases for [`select_previous`].
pub async fn find_previous(
    client: &reqwest::Client,
    ctx: &CheckContext<'_>,
    oldest: &str,
) -> Result<Option<PreviousRelease>, CommandError> {
    let url = format!("{}/releases?per_page={RELEASES_SEARCHED}", ctx.api_base);
    let releases: Vec<GhRelease> = get_json(client, &url).await?;
    select_previous(&releases, ctx, oldest)
}

/// Determines the expected SHA-256 of the asset: the API `digest`, or `SHA256SUMS` when it is missing.
/// Without either source it returns a validation error: an unverified file is never installed.
pub async fn resolve_sha256(
    client: &reqwest::Client,
    asset: &UpdateAsset,
) -> Result<String, CommandError> {
    if let Some(sha) = asset.sha256.as_deref().filter(|s| is_sha256_hex(s)) {
        return Ok(sha.to_ascii_lowercase());
    }
    let missing = || {
        CommandError::validation(
            "The release has no SHA-256 checksum, installation refused for security reasons",
        )
    };
    let url = asset.checksums_url.as_deref().ok_or_else(missing)?;
    let response = send_with_retry(client.get(url))
        .await
        .map_err(|e| network_error(format!("Failed to download {CHECKSUMS_ASSET}: {e}")))?;
    if !response.status().is_success() {
        return Err(network_error(format!(
            "Downloading {CHECKSUMS_ASSET} failed (HTTP {})",
            response.status()
        )));
    }
    if response
        .content_length()
        .is_some_and(|len| len > MAX_CHECKSUMS_BYTES)
    {
        return Err(network_error(format!("{CHECKSUMS_ASSET} is too large")));
    }
    let mut raw = Vec::new();
    let mut resp = response;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| network_error(format!("Failed to read {CHECKSUMS_ASSET}: {e}")))?
    {
        let next_len = raw
            .len()
            .checked_add(chunk.len())
            .ok_or_else(|| network_error(format!("{CHECKSUMS_ASSET} is too large")))?;
        if (next_len as u64) > MAX_CHECKSUMS_BYTES {
            return Err(network_error(format!("{CHECKSUMS_ASSET} is too large")));
        }
        raw.extend_from_slice(&chunk);
    }
    let text = String::from_utf8(raw)
        .map_err(|e| network_error(format!("Failed to decode {CHECKSUMS_ASSET}: {e}")))?;
    parse_sha256sums(&text, &asset.name).ok_or_else(missing)
}
