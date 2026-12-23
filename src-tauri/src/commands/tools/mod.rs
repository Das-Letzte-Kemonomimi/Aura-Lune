//! External tools manager: app-managed `yt-dlp` and Deno (install, update, remove, status).
//!
//! Used by YouTube Music streaming, URL import and browser cookie import. Managed copies live in
//! `app_data_dir/bin`; a system install on `PATH` is used when there is no managed copy.

pub mod auto_update;
pub mod install;
pub mod versions;

use crate::commands::error::CommandError;
use crate::setup::YtDlpLaunch;
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use versions::{choose_js_runtime, meets_min_version, version_token, DenoCandidate};

pub use auto_update::{
    spawn_tools_auto_update, TOOLS_AUTO_UPDATE_KEY, TOOLS_LAST_CHECK_KEY, TOOLS_UPDATED_EVENT,
};
pub use install::TOOL_INSTALL_PROGRESS_EVENT;

const PROBE_TIMEOUT: Duration = Duration::from_secs(8);

/// Tools the app can install and keep up to date.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolId {
    YtDlp,
    Deno,
}

impl ToolId {
    pub const ALL: [ToolId; 2] = [ToolId::YtDlp, ToolId::Deno];

    /// Canonical tool identifier used in `tools.json` manifests (OS-independent).
    pub fn binary_name(self) -> &'static str {
        match self {
            Self::YtDlp => "yt-dlp",
            Self::Deno => "deno",
        }
    }

    /// Executable filename in `app_data_dir/bin` and on `PATH` (`yt-dlp.exe` / `deno.exe` on Windows).
    pub fn executable_name(self) -> &'static str {
        versions::tool_executable_name_for(crate::platform::TargetOs::CURRENT, self)
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::YtDlp => "yt-dlp",
            Self::Deno => "Deno",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolSource {
    Managed,
    System,
    Missing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ToolStatus {
    pub id: ToolId,
    /// Where the copy in use comes from.
    pub source: ToolSource,
    pub available: bool,
    pub version: Option<String>,
    pub executable_path: Option<String>,
    pub has_managed_copy: bool,
    /// `false` when the version is too old to work (Deno < 2.3) or could not be read.
    pub meets_min_version: bool,
    /// A newer release exists for the managed copy (set by the last update check).
    pub update_available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct JsRuntimeStatus {
    /// `deno` or `node`.
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExternalToolsStatus {
    pub yt_dlp: ToolStatus,
    pub deno: ToolStatus,
    /// The JS runtime passed to yt-dlp, if any.
    pub js_runtime: Option<JsRuntimeStatus>,
    pub auto_update: bool,
    pub last_update_check_ms: Option<u64>,
}

static UPDATES_AVAILABLE: RwLock<Option<HashMap<ToolId, bool>>> = RwLock::new(None);

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn set_update_available(tool: ToolId, available: bool) {
    if let Ok(mut guard) = UPDATES_AVAILABLE.write() {
        guard
            .get_or_insert_with(HashMap::new)
            .insert(tool, available);
    }
}

fn update_available(tool: ToolId) -> bool {
    UPDATES_AVAILABLE
        .read()
        .ok()
        .and_then(|g| g.as_ref().and_then(|m| m.get(&tool).copied()))
        .unwrap_or(false)
}

/// Runs `<binary> --version` with a timeout and returns its version token.
pub fn probe_version_sync(path: &Path) -> Option<String> {
    use std::process::Stdio;
    let mut child = crate::setup::host_command(path)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = std::time::Instant::now() + PROBE_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let output = child.wait_with_output().ok()?;
                return version_token(&String::from_utf8_lossy(&output.stdout));
            }
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(25));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn executable(path: PathBuf) -> Option<PathBuf> {
    crate::setup::is_executable_file(&path).then_some(path)
}

fn tool_status(
    id: ToolId,
    managed: Option<&PathBuf>,
    active: Option<(&PathBuf, Option<String>)>,
    min_version: Option<(u32, u32, u32)>,
) -> ToolStatus {
    let source = match active {
        Some((path, _)) if Some(path) == managed => ToolSource::Managed,
        Some(_) => ToolSource::System,
        None => ToolSource::Missing,
    };
    let version = active.as_ref().and_then(|(_, v)| v.clone());
    let meets_min_version = match min_version {
        Some(min) => meets_min_version(version.as_deref(), min),
        None => active.is_some(),
    };
    ToolStatus {
        id,
        source,
        available: active.is_some(),
        executable_path: active.map(|(p, _)| p.to_string_lossy().into_owned()),
        version,
        has_managed_copy: managed.is_some(),
        meets_min_version,
        update_available: managed.is_some() && update_available(id),
    }
}

/// Probes managed and system tools, stores the yt-dlp launch configuration (executable + JS
/// runtime) and the YouTube limitation, and returns the status. Blocking: call from `spawn_blocking`.
pub fn refresh_tools_sync(data_dir: &Path) -> ExternalToolsStatus {
    let host_path = crate::setup::host_path_without_appdir();
    let on_path = |names: &[&str]| {
        crate::setup::find_executable_path_in_path(host_path.as_deref(), names).map(|(_, p)| p)
    };

    let managed_ytdlp = executable(crate::setup::managed_ytdlp_path_in(data_dir));
    let ytdlp_path = managed_ytdlp
        .clone()
        .or_else(|| on_path(&[ToolId::YtDlp.executable_name()]));
    let ytdlp_version = ytdlp_path.as_deref().and_then(probe_version_sync);

    let deno_candidate = |path: PathBuf| DenoCandidate {
        version: probe_version_sync(&path),
        path,
    };
    let managed_deno = executable(crate::setup::managed_deno_path_in(data_dir)).map(deno_candidate);
    let system_deno = on_path(&[ToolId::Deno.executable_name()]).map(deno_candidate);
    let system_node = on_path(&["node", "nodejs"]);
    let js_runtime = choose_js_runtime(
        managed_deno.as_ref(),
        system_deno.as_ref(),
        system_node.as_ref(),
    );

    crate::setup::set_ytdlp_launch(YtDlpLaunch {
        executable: ytdlp_path.clone(),
        js_runtime: js_runtime.clone(),
        version: ytdlp_version.clone(),
    });
    crate::commands::integrations::search::refresh_youtube_tool_limitation();

    let active_deno = managed_deno.as_ref().or(system_deno.as_ref());
    ExternalToolsStatus {
        yt_dlp: tool_status(
            ToolId::YtDlp,
            managed_ytdlp.as_ref(),
            ytdlp_path.as_ref().map(|p| (p, ytdlp_version)),
            Some(versions::YTDLP_MIN_VERSION),
        ),
        deno: tool_status(
            ToolId::Deno,
            managed_deno.as_ref().map(|c| &c.path),
            active_deno.map(|c| (&c.path, c.version.clone())),
            Some(versions::DENO_MIN_VERSION),
        ),
        js_runtime: js_runtime.map(|(kind, path)| JsRuntimeStatus {
            name: kind.as_str().to_string(),
            path: path.to_string_lossy().into_owned(),
        }),
        auto_update: true,
        last_update_check_ms: None,
    }
}

/// The last probe, with the time it started. Held while a probe runs.
static LAST_PROBE: tokio::sync::Mutex<Option<(Instant, ExternalToolsStatus)>> =
    tokio::sync::Mutex::const_new(None);

/// Probes the tools off the async runtime. A caller that finds a probe running takes its result
/// instead of starting the tools a second time. `None` when the probe failed.
pub(crate) async fn probe_tools(data_dir: &Path) -> Option<ExternalToolsStatus> {
    let Ok(mut last) = LAST_PROBE.try_lock() else {
        let last = LAST_PROBE.lock().await;
        return last.as_ref().map(|(_, status)| status.clone());
    };
    run_probe(data_dir, &mut last).await
}

/// Probes the tools after they changed: a probe that was already running saw the old ones.
async fn probe_changed_tools(data_dir: &Path) -> Option<ExternalToolsStatus> {
    let changed_at = Instant::now();
    let mut last = LAST_PROBE.lock().await;
    if let Some((started, status)) = last.as_ref().filter(|(started, _)| *started >= changed_at) {
        tracing::debug!("Took the tool probe started {:?} ago", started.elapsed());
        return Some(status.clone());
    }
    run_probe(data_dir, &mut last).await
}

async fn run_probe(
    data_dir: &Path,
    last: &mut Option<(Instant, ExternalToolsStatus)>,
) -> Option<ExternalToolsStatus> {
    let started = Instant::now();
    let dir = data_dir.to_path_buf();
    let probe = tokio::task::spawn_blocking(move || refresh_tools_sync(&dir)).await;
    if let Err(e) = &probe {
        tracing::warn!("Tool status task failed: {e}");
    }
    *last = probe.ok().map(|status| (started, status));
    last.as_ref().map(|(_, status)| status.clone())
}

/// The status of the tools with the auto-update settings filled in.
pub async fn current_status(
    state: &AppState,
    data_dir: &Path,
) -> Result<ExternalToolsStatus, CommandError> {
    complete_status(state, probe_tools(data_dir).await).await
}

async fn complete_status(
    state: &AppState,
    probed: Option<ExternalToolsStatus>,
) -> Result<ExternalToolsStatus, CommandError> {
    let mut status = probed.ok_or_else(|| CommandError::internal("Tool status task failed"))?;
    status.auto_update = auto_update::auto_update_enabled(state).await;
    status.last_update_check_ms = auto_update::last_check_ms(state).await;
    Ok(status)
}

/// After an install or removal: re-probe, then rebuild providers so YouTube sees the change.
async fn status_after_change(
    state: &AppState,
    data_dir: &Path,
) -> Result<ExternalToolsStatus, CommandError> {
    let status = complete_status(state, probe_changed_tools(data_dir).await).await?;
    crate::commands::integrations::search::reload_registry_from_db(state, data_dir).await?;
    Ok(status)
}

#[tauri::command]
pub async fn tools_get_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ExternalToolsStatus, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    current_status(&state, &data_dir).await
}

#[tauri::command]
pub async fn tools_install(
    tool: ToolId,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ExternalToolsStatus, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    install::install_tool(
        &data_dir,
        tool,
        Some(install::progress_emitter(app.clone(), tool)),
    )
    .await?;
    set_update_available(tool, false);
    status_after_change(&state, &data_dir).await
}

#[tauri::command]
pub async fn tools_remove(
    tool: ToolId,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ExternalToolsStatus, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    install::remove_tool(&data_dir, tool).await?;
    set_update_available(tool, false);
    status_after_change(&state, &data_dir).await
}

/// Checks GitHub for newer releases of the managed tools now (installs nothing).
#[tauri::command]
pub async fn tools_check_updates(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ExternalToolsStatus, CommandError> {
    let data_dir = app.path().app_data_dir()?;
    auto_update::check_managed_updates(&data_dir).await?;
    auto_update::record_check(&state).await;
    current_status(&state, &data_dir).await
}
