//! Non-Linux no-op shell IPC and status file implementation.

use super::{ensure_private_dir, WaybarStatus};
use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub(super) fn runtime_dir_path() -> PathBuf {
    audio_engine::private_dir::fallback_base_dir()
}

pub(super) fn ensure_runtime_dir() -> io::Result<PathBuf> {
    let dir = runtime_dir_path();
    ensure_private_dir(&dir)?;
    Ok(dir)
}

pub(super) fn write_waybar_status(_status: &WaybarStatus) -> io::Result<()> {
    Ok(())
}

pub(super) fn write_waybar_status_to_path(
    status: &WaybarStatus,
    target_path: &Path,
) -> io::Result<()> {
    let json_data = serde_json::to_string_pretty(status)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    let mut tmp_name = target_path.as_os_str().to_owned();
    tmp_name.push(format!(".tmp.{}", std::process::id()));
    let tmp_path = PathBuf::from(tmp_name);
    let write_tmp = || -> io::Result<()> {
        let _ = fs::remove_file(&tmp_path);
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        file.write_all(json_data.as_bytes())
    };
    if let Err(e) = write_tmp().and_then(|()| fs::rename(&tmp_path, target_path)) {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }
    Ok(())
}

pub(super) fn cleanup_waybar_status() {}

pub(super) struct ControlIpcServerImpl;

impl ControlIpcServerImpl {
    pub(super) fn with_bridge(
        _engine: Arc<AudioEngine>,
        _bridge: Arc<dyn PlaybackHostBridge>,
    ) -> Self {
        Self
    }

    pub(super) fn start(&self, _rt: &tokio::runtime::Runtime) {}

    pub(super) fn stop(&self) {}
}
