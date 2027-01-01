//! Release checks on GitHub. Requests go through `metadata::http` (shared User-Agent,
//! retries, protection against redirects to local addresses); the conclusions drawn from the response
//! are in the pure functions below.

use super::{CHECKSUMS_ASSET, InstallKind, PreviousRelease, UpdateAsset, UpdateInfo};
use crate::commands::error::{CommandError, ErrorCode};
use crate::platform::TargetOs;
use domain::version::Version;
use metadata::http::{read_bounded_body, send_with_retry};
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

/// The asset for this app among those that `matches` the kind of file.
fn prefer_auralune(assets: &[GhAsset], matches: impl Fn(&str) -> bool) -> Option<&GhAsset> {
    let named: Vec<(String, &GhAsset)> = assets
        .iter()
        .map(|asset| (asset.name.to_ascii_lowercase(), asset))
        .filter(|(name, _)| matches(name))
        .collect();
    named
        .iter()
        .find(|(name, _)| name.contains("auralune"))
        .or(named.first())
        .map(|(_, asset)| *asset)
}

/// Picks the `.AppImage`, ignoring the tools of the bundler. The one for Bazzite is only for those
/// who have it.
fn select_appimage(assets: &[GhAsset], prefer_bazzite: bool) -> Option<&GhAsset> {
    let find = |for_bazzite: bool| {
        prefer_auralune(assets, |name| {
            name.ends_with(".appimage")
                && !name.starts_with("linuxdeploy")
                && !name.contains("appimagetool")
                && name.contains("bazzite") == for_bazzite
        })
    };
    let bazzite = prefer_bazzite.then(|| find(true)).flatten();
    bazzite.or_else(|| find(false))
}

/// Picks the release file for a kind of installation.
pub fn select_asset_for_kind(
    assets: &[GhAsset],
    kind: InstallKind,
    prefer_bazzite: bool,
) -> Option<&GhAsset> {
    let with_suffix = |suffix: &str| prefer_auralune(assets, |name| name.ends_with(suffix));
    match kind {
        InstallKind::WindowsPortable | InstallKind::WindowsPortableReadOnly => {
            with_suffix("-portable.zip")
        }
        InstallKind::WindowsNsis => with_suffix("-setup.exe"),
        InstallKind::DevServer if TargetOs::CURRENT == TargetOs::Windows => {
            with_suffix("-setup.exe").or_else(|| with_suffix("-portable.zip"))
        }
        _ => select_appimage(assets, prefer_bazzite),
    }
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

/// One file in the output of PowerShell's `Get-FileHash`.
#[derive(Default)]
struct FileHash<'a> {
    algorithm: Option<&'a str>,
    hash: Option<&'a str>,
    path: Option<&'a str>,
}

impl FileHash<'_> {
    fn sha256_of(&self, file_name: &str) -> Option<String> {
        let hash = self.hash.filter(|hash| is_sha256_hex(hash))?;
        let is_match = self.algorithm?.eq_ignore_ascii_case("SHA256")
            && self.path?.rsplit(['\\', '/']).next() == Some(file_name);
        is_match.then(|| hash.to_ascii_lowercase())
    }
}

/// A blank line or another `Algorithm` starts the next file.
fn parse_powershell_file_hash(text: &str, file_name: &str) -> Option<String> {
    let mut files = Vec::new();
    let mut file = FileHash::default();
    for line in text.lines().map(str::trim) {
        let Some((key, value)) = line.split_once(':') else {
            if line.is_empty() {
                files.push(std::mem::take(&mut file));
            }
            continue;
        };
        let value = Some(value.trim());
        match key.trim().to_ascii_lowercase().as_str() {
            "algorithm" => {
                if file.algorithm.is_some() {
                    files.push(std::mem::take(&mut file));
                }
                file.algorithm = value;
            }
            "hash" => file.hash = value,
            "path" => file.path = value,
            _ => {}
        }
    }
    files.push(file);
    files.iter().find_map(|file| file.sha256_of(file_name))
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

/// Compares the semver `tag_name` from `releases/latest` with this build's version.
pub fn evaluate_stable(
    release: &GhRelease,
    ctx: &CheckContext<'_>,
) -> Result<UpdateInfo, CommandError> {
    let latest = release.tag_name.trim().trim_start_matches('v').to_string();
    let available = domain::version::is_newer(&latest, ctx.version)?;
    let asset = update_asset(release, ctx.install_kind, ctx.prefer_bazzite);
    Ok(UpdateInfo {
        available,
        channel: ctx.channel.to_string(),
        current_version: ctx.version.to_string(),
        current_commit: ctx.commit.to_string(),
        latest_version: Some(latest),
        latest_commit: None,
        release_url: (!release.html_url.is_empty()).then(|| release.html_url.clone()),
        release_notes: truncate_notes(release.body.as_deref()),
        can_install: available && super::can_self_install(ctx.install_kind) && asset.is_some(),
        asset,
        install_kind: ctx.install_kind,
        checked_at: ctx.now,
    })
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
    let raw = read_bounded_body(response, MAX_CHECKSUMS_BYTES)
        .await
        .map_err(|e| network_error(format!("Failed to read {CHECKSUMS_ASSET}: {e}")))?;
    let text = String::from_utf8(raw)
        .map_err(|e| network_error(format!("Failed to decode {CHECKSUMS_ASSET}: {e}")))?;
    parse_sha256sums(&text, &asset.name).ok_or_else(missing)
}
