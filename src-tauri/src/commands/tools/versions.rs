//! Pure helpers for the external tools manager: release asset names, version parsing and
//! JavaScript runtime selection. No I/O, so everything here is unit-tested directly.

use crate::commands::tools::ToolId;
use crate::platform::TargetOs;
use crate::platform::env::JsRuntimeKind;
use std::path::PathBuf;

/// Oldest Deno that yt-dlp's YouTube challenge solver (EJS) supports.
pub const DENO_MIN_VERSION: (u32, u32, u32) = (2, 3, 0);

/// First yt-dlp release with `--js-runtimes` / `--no-js-runtimes` (external JS runtime support).
/// Older builds reject those options, and cannot solve current YouTube challenges either.
pub const YTDLP_MIN_VERSION: (u32, u32, u32) = (2025, 11, 12);

/// Whether a yt-dlp version understands the JS runtime options. An unknown or unreadable version
/// counts as supported: managed copies are current, and a wrong guess only shows yt-dlp's own error.
pub fn ytdlp_supports_js_runtimes(version: Option<&str>) -> bool {
    match version.and_then(parse_version_triplet) {
        Some(parsed) => parsed >= YTDLP_MIN_VERSION,
        None => true,
    }
}

/// Standalone yt-dlp release asset for a target OS and CPU architecture (`std::env::consts::ARCH`).
pub fn ytdlp_asset_name_for(os: TargetOs, arch: &str) -> Option<&'static str> {
    match (os, arch) {
        (TargetOs::Linux, "x86_64") => Some("yt-dlp_linux"),
        (TargetOs::Linux, "aarch64") => Some("yt-dlp_linux_aarch64"),
        (TargetOs::Windows, "x86_64") => Some("yt-dlp.exe"),
        _ => None,
    }
}

/// Standalone yt-dlp release asset for the compiled OS and a CPU architecture.
pub fn ytdlp_asset_name(arch: &str) -> Option<&'static str> {
    ytdlp_asset_name_for(TargetOs::CURRENT, arch)
}

/// Deno release archive for a target OS and CPU architecture.
pub fn deno_asset_name_for(os: TargetOs, arch: &str) -> Option<&'static str> {
    match (os, arch) {
        (TargetOs::Linux, "x86_64") => Some("deno-x86_64-unknown-linux-gnu.zip"),
        (TargetOs::Linux, "aarch64") => Some("deno-aarch64-unknown-linux-gnu.zip"),
        (TargetOs::Windows, "x86_64") => Some("deno-x86_64-pc-windows-msvc.zip"),
        _ => None,
    }
}

/// Deno release archive for the compiled OS and a CPU architecture.
pub fn deno_asset_name(arch: &str) -> Option<&'static str> {
    deno_asset_name_for(TargetOs::CURRENT, arch)
}

/// File entry name of the Deno binary inside its release zip archive.
pub fn deno_archive_entry_for(os: TargetOs) -> &'static str {
    match os {
        TargetOs::Linux => "deno",
        TargetOs::Windows => "deno.exe",
    }
}

/// Executable file name stored in `app_data_dir/bin` for `tool` on `os`.
pub fn tool_executable_name_for(os: TargetOs, tool: ToolId) -> &'static str {
    match (os, tool) {
        (TargetOs::Linux, ToolId::YtDlp) => "yt-dlp",
        (TargetOs::Linux, ToolId::Deno) => "deno",
        (TargetOs::Windows, ToolId::YtDlp) => "yt-dlp.exe",
        (TargetOs::Windows, ToolId::Deno) => "deno.exe",
    }
}

/// Extracts the version token from `--version` output: `"deno 2.9.8 (stable, …)"` → `"2.9.8"`,
/// `"v22.1.0"` → `"22.1.0"`, `"2026.12.06"` → `"2026.12.06"`.
pub fn version_token(raw: &str) -> Option<String> {
    let first_line = raw.lines().next()?.trim();
    first_line.split_whitespace().find_map(|word| {
        let word = word.strip_prefix('v').unwrap_or(word);
        let starts_numeric = word.chars().next().is_some_and(|c| c.is_ascii_digit());
        (starts_numeric && word.contains('.')).then(|| word.to_string())
    })
}

/// Parses the first three numeric parts of a dotted version (`"2026.3.17.post1"` → `(2026, 3, 17)`).
pub fn parse_version_triplet(raw: &str) -> Option<(u32, u32, u32)> {
    let token = version_token(raw).unwrap_or_else(|| raw.trim().to_string());
    let parts: Vec<u32> = token
        .split('.')
        .take(3)
        .map_while(|seg| {
            let digits: String = seg.chars().take_while(char::is_ascii_digit).collect();
            digits.parse::<u32>().ok()
        })
        .collect();
    match parts.as_slice() {
        [major, minor, patch] => Some((*major, *minor, *patch)),
        [major, minor] => Some((*major, *minor, 0)),
        _ => None,
    }
}

/// Whether a probed version reaches `min`. An unknown version never counts as recent enough.
pub fn meets_min_version(version: Option<&str>, min: (u32, u32, u32)) -> bool {
    version
        .and_then(parse_version_triplet)
        .is_some_and(|v| v >= min)
}

/// A Deno binary found on disk, with its probed version (if the probe succeeded).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DenoCandidate {
    pub path: PathBuf,
    pub version: Option<String>,
}

/// Picks the JS runtime yt-dlp should use: a recent managed Deno, then a recent system Deno,
/// then system node, then any Deno at all (yt-dlp reports an old one clearly).
pub fn choose_js_runtime(
    managed_deno: Option<&DenoCandidate>,
    system_deno: Option<&DenoCandidate>,
    system_node: Option<&PathBuf>,
) -> Option<(JsRuntimeKind, PathBuf)> {
    let recent = |c: &&DenoCandidate| meets_min_version(c.version.as_deref(), DENO_MIN_VERSION);
    managed_deno
        .filter(recent)
        .or_else(|| system_deno.filter(recent))
        .map(|c| (JsRuntimeKind::Deno, c.path.clone()))
        .or_else(|| system_node.map(|p| (JsRuntimeKind::Node, p.clone())))
        .or_else(|| {
            managed_deno
                .or(system_deno)
                .map(|c| (JsRuntimeKind::Deno, c.path.clone()))
        })
}
