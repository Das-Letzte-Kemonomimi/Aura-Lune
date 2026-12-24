//! The audio health check: tests what playback needs and reports facts. The UI decides what counts
//! as a problem and words it.

use super::error::CommandError;
use crate::AppState;
use crate::updater::{BuildInfo, InstallKind};
use audio_engine::DeviceManager;
use dsp_api::DspEngine;
use gstreamer as gst;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::State;

/// The way to the sound device.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OutputHealthDto {
    /// GStreamer factory name of the output element.
    pub element: Option<String>,
    pub backend_name: String,
    pub backend_version: Option<String>,
    /// Output devices the system offers; `None` when they could not be listed.
    pub device_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineHealthDto {
    pub engine: DspEngine,
    /// Why the test tone failed; `None` when the engine works.
    pub error: Option<String>,
}

/// Whether the GStreamer elements behind one feature are installed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginHealthDto {
    pub id: String,
    /// The installed elements that provide the feature.
    pub found: Vec<String>,
    /// Plugin sets that are missing, e.g. `libav`. Empty means that the feature works.
    pub missing_sets: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseHealthDto {
    /// What SQLite found wrong with the file; empty means intact.
    pub problems: Vec<String>,
    pub tracks_count: Option<i64>,
    pub albums_count: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioSystemHealthDto {
    pub output: OutputHealthDto,
    pub engines: Vec<EngineHealthDto>,
    pub formats: Vec<PluginHealthDto>,
    pub effects: Vec<PluginHealthDto>,
    pub streaming: PluginHealthDto,
    pub database: DatabaseHealthDto,
    pub gstreamer_version: String,
    /// Known only while a track is loaded.
    pub sample_rate: Option<u32>,
    pub channels: Option<u32>,
    pub audio_buffer_ms: u64,
    pub dsp_block_size: usize,
    pub media_controls_active: bool,
    pub media_controls_backend: String,
    pub waybar_ipc_active: bool,
    pub waybar_ipc_path: String,
    pub fifo_ipc_active: bool,
    pub fifo_ipc_path: String,
    /// The app brings its own GStreamer, so the user cannot add a missing plugin.
    pub bundled_plugins: bool,
    pub capabilities: crate::platform::PlatformCapabilities,
}

/// One part of a feature: any of `elements` will do. `set` is the plugin set that ships the first.
pub struct PluginNeed {
    pub elements: &'static [&'static str],
    pub set: &'static str,
}

const fn need(elements: &'static [&'static str], set: &'static str) -> PluginNeed {
    PluginNeed { elements, set }
}

/// The formats the library imports, with the elements that read them.
const FORMATS: &[(&str, &[PluginNeed])] = &[
    ("flac", &[need(&["flacdec", "avdec_flac"], "good")]),
    ("mp3", &[need(&["mpg123audiodec", "avdec_mp3"], "good")]),
    (
        "aac",
        &[
            need(&["qtdemux"], "good"),
            need(&["avdec_aac", "faad", "fdkaacdec"], "libav"),
        ],
    ),
    (
        "alac",
        &[need(&["qtdemux"], "good"), need(&["avdec_alac"], "libav")],
    ),
    (
        "vorbis",
        &[need(&["oggdemux"], "base"), need(&["vorbisdec"], "base")],
    ),
    (
        "opus",
        &[need(&["oggdemux"], "base"), need(&["opusdec"], "base")],
    ),
    ("wav", &[need(&["wavparse"], "good")]),
    ("aiff", &[need(&["aiffparse"], "bad")]),
    ("wavpack", &[need(&["wavpackdec"], "good")]),
    (
        "ape",
        &[
            need(&["avdemux_ape"], "libav"),
            need(&["avdec_ape"], "libav"),
        ],
    ),
];

/// Effects the player leaves out when their plugin is missing.
const EFFECTS: &[(&str, &[PluginNeed])] = &[
    ("reverb", &[need(&["freeverb"], "bad")]),
    ("crossfeed", &[need(&["bs2b"], "bad")]),
];

const STREAMING: (&str, &[PluginNeed]) = ("streaming", &[need(&["souphttpsrc"], "good")]);

/// Checks one feature against the elements that `exists` knows.
pub fn plugin_health(
    id: &str,
    needs: &[PluginNeed],
    exists: impl Fn(&str) -> bool,
) -> PluginHealthDto {
    let mut found = Vec::new();
    let mut missing_sets: Vec<String> = Vec::new();
    for need in needs {
        match need.elements.iter().find(|name| exists(name)) {
            Some(name) => found.push((*name).to_string()),
            None if missing_sets.iter().any(|set| set == need.set) => {}
            None => missing_sets.push(need.set.to_string()),
        }
    }
    PluginHealthDto {
        id: id.to_string(),
        found,
        missing_sets,
    }
}

fn installed_plugin(&(id, needs): &(&str, &[PluginNeed])) -> PluginHealthDto {
    plugin_health(id, needs, |name| gst::ElementFactory::find(name).is_some())
}

/// Whether this kind of install comes with its own GStreamer plugins.
pub fn bundles_plugins(kind: InstallKind) -> bool {
    !matches!(kind, InstallKind::System | InstallKind::DevServer)
}

/// The running GStreamer version, e.g. `1.28.6`.
pub(super) fn gstreamer_version() -> String {
    let (major, minor, micro, nano) = gst::version();
    if nano > 0 {
        format!("{major}.{minor}.{micro}.{nano}")
    } else {
        format!("{major}.{minor}.{micro}")
    }
}

/// Everything that blocks: listing devices, the engine test tones, the plugin registry, the
/// engine's pipeline lock and looking at files.
struct EngineFacts {
    element: Option<String>,
    device_count: Option<usize>,
    engines: Vec<EngineHealthDto>,
    formats: Vec<PluginHealthDto>,
    effects: Vec<PluginHealthDto>,
    streaming: PluginHealthDto,
    stream_format: Option<(u32, u32)>,
    audio_buffer_ms: u64,
    dsp_block_size: usize,
    build: BuildInfo,
    waybar_path: PathBuf,
    waybar_active: bool,
    fifo_path: PathBuf,
    fifo_active: bool,
}

fn engine_facts(state: &AppState) -> EngineFacts {
    let build = crate::updater::current_build_info();
    let waybar_path = desktop_integration::waybar_status_path();
    let fifo_path = desktop_integration::control_fifo_path();
    EngineFacts {
        element: state.engine.status_snapshot().audio_path.sink,
        device_count: DeviceManager::list_sinks().ok().map(|sinks| sinks.len()),
        engines: [DspEngine::RubberBand, DspEngine::SoundTouch]
            .into_iter()
            .map(|engine| EngineHealthDto {
                engine,
                error: audio_engine::test_dsp_engine(engine)
                    .err()
                    .map(|e| e.to_string()),
            })
            .collect(),
        formats: FORMATS.iter().map(installed_plugin).collect(),
        effects: EFFECTS.iter().map(installed_plugin).collect(),
        streaming: installed_plugin(&STREAMING),
        stream_format: state.engine.stream_format(),
        audio_buffer_ms: state.engine.audio_buffer_duration_ms(),
        dsp_block_size: state.engine.dsp_block_size(),
        waybar_active: build.capabilities.supports_waybar_ipc && waybar_path.exists(),
        waybar_path,
        fifo_active: build.capabilities.supports_fifo_ipc && fifo_path.exists(),
        fifo_path,
        build,
    }
}

async fn database_health(db: &storage::Database) -> DatabaseHealthDto {
    DatabaseHealthDto {
        // A file too damaged to be read fails the check itself.
        problems: db
            .quick_check()
            .await
            .unwrap_or_else(|e| vec![e.to_string()]),
        tracks_count: db.count_tracks().await.ok(),
        albums_count: db.count_albums().await.ok(),
    }
}

/// Tests the sound output, the DSP engines, the decoders and the library database.
#[tauri::command]
pub async fn get_audio_system_health(
    state: State<'_, AppState>,
) -> Result<AudioSystemHealthDto, CommandError> {
    let blocking_state = state.inner().clone();
    let (backend, database, facts) = tokio::join!(
        crate::platform::health::probe_audio_backend(),
        database_health(&state.db),
        tokio::task::spawn_blocking(move || engine_facts(&blocking_state)),
    );
    let facts = facts?;

    let media_controls = &state.integrations.media_controls;

    Ok(AudioSystemHealthDto {
        output: OutputHealthDto {
            element: facts.element,
            backend_name: backend.name,
            backend_version: backend.version,
            device_count: facts.device_count,
        },
        engines: facts.engines,
        formats: facts.formats,
        effects: facts.effects,
        streaming: facts.streaming,
        database,
        gstreamer_version: gstreamer_version(),
        sample_rate: facts.stream_format.map(|(rate, _)| rate),
        channels: facts.stream_format.map(|(_, channels)| channels),
        audio_buffer_ms: facts.audio_buffer_ms,
        dsp_block_size: facts.dsp_block_size,
        media_controls_active: media_controls.is_active(),
        media_controls_backend: media_controls.backend_name().to_string(),
        waybar_ipc_active: facts.waybar_active,
        waybar_ipc_path: facts.waybar_path.display().to_string(),
        fifo_ipc_active: facts.fifo_active,
        fifo_ipc_path: facts.fifo_path.display().to_string(),
        bundled_plugins: bundles_plugins(facts.build.install_kind),
        capabilities: facts.build.capabilities,
    })
}
