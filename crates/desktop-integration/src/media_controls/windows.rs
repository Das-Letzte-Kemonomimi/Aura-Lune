//! Windows System Media Transport Controls (SMTC) backend attached to the main window `HWND`.

use super::{MediaControls, MediaTrackInfo};
use crate::bridge::PlaybackHostBridge;
use audio_engine::AudioEngine;
use domain::PlaybackState;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use windows::core::{factory, HSTRING};
use windows::Foundation::{TimeSpan, TypedEventHandler, Uri};
use windows::Media::{
    MediaPlaybackStatus, MediaPlaybackType, PlaybackPositionChangeRequestedEventArgs,
    SystemMediaTransportControls, SystemMediaTransportControlsButton,
    SystemMediaTransportControlsButtonPressedEventArgs,
    SystemMediaTransportControlsTimelineProperties,
};
use windows::Storage::StorageFile;
use windows::Storage::Streams::RandomAccessStreamReference;
use windows::Win32::Foundation::{HWND, RPC_E_CHANGED_MODE};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

/// 100-nanosecond ticks per millisecond (`TimeSpan::Duration`).
const TICKS_PER_MS: i64 = 10_000;

enum SmtcOp {
    Track(MediaTrackInfo),
    PlaybackStatus(PlaybackState),
    Seeked(u64),
    Shutdown,
}

/// WinRT SMTC controller implementing [`MediaControls`].
///
/// Runs all WinRT/COM calls on a dedicated MTA worker thread so callers never block.
pub struct SmtcMediaControls {
    tx: Option<mpsc::Sender<SmtcOp>>,
    active: Arc<AtomicBool>,
}

impl SmtcMediaControls {
    pub fn start(
        engine: Arc<AudioEngine>,
        bridge: Arc<dyn PlaybackHostBridge>,
        raw_window_handle: Option<isize>,
    ) -> Self {
        let Some(hwnd_raw) = raw_window_handle.filter(|&h| h != 0) else {
            tracing::debug!("SMTC disabled: no main window HWND available");
            return Self {
                tx: None,
                active: Arc::new(AtomicBool::new(false)),
            };
        };

        let (tx, rx) = mpsc::channel::<SmtcOp>();
        let active = Arc::new(AtomicBool::new(false));
        let active_flag = Arc::clone(&active);

        let spawned = std::thread::Builder::new()
            .name("auralune-smtc".to_string())
            .spawn(move || run_smtc_worker(hwnd_raw, rx, engine, bridge, active_flag));

        if let Err(e) = spawned {
            tracing::warn!("Failed to spawn SMTC worker thread: {e}");
            return Self { tx: None, active };
        }

        Self {
            tx: Some(tx),
            active,
        }
    }

    fn send(&self, op: SmtcOp) {
        if let Some(ref tx) = self.tx {
            let _ = tx.send(op);
        }
    }
}

impl Drop for SmtcMediaControls {
    fn drop(&mut self) {
        if let Some(tx) = self.tx.take() {
            let _ = tx.send(SmtcOp::Shutdown);
        }
    }
}

impl MediaControls for SmtcMediaControls {
    fn update_track(&self, info: MediaTrackInfo) {
        self.send(SmtcOp::Track(info));
    }

    fn update_playback_status(&self, state: PlaybackState) {
        self.send(SmtcOp::PlaybackStatus(state));
    }

    fn update_volume(&self, _volume: f64) {
        // Windows SMTC exposes transport controls, not per-app volume sliders.
    }

    fn emit_seeked(&self, position_ms: u64) {
        self.send(SmtcOp::Seeked(position_ms));
    }

    fn is_active(&self) -> bool {
        self.active.load(Ordering::Relaxed)
    }

    fn backend_name(&self) -> &'static str {
        "Windows SMTC"
    }
}

fn init_com_mta() -> bool {
    // SAFETY: Standard per-thread COM initialization for the dedicated SMTC worker thread.
    let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    if hr.is_ok() {
        return true;
    }
    if hr == RPC_E_CHANGED_MODE {
        return false;
    }
    tracing::warn!("CoInitializeEx failed on SMTC worker thread: {hr:?}");
    false
}

fn run_smtc_worker(
    hwnd_raw: isize,
    rx: mpsc::Receiver<SmtcOp>,
    engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    active: Arc<AtomicBool>,
) {
    let should_uninit = init_com_mta();
    let result = init_smtc_session(hwnd_raw, &rx, engine, bridge, &active);
    active.store(false, Ordering::Relaxed);
    if let Err(e) = result {
        tracing::warn!("Windows SMTC unavailable: {e}");
    }
    if should_uninit {
        // SAFETY: Paired with a successful CoInitializeEx on this same thread.
        unsafe { CoUninitialize() };
    }
}

fn init_smtc_session(
    hwnd_raw: isize,
    rx: &mpsc::Receiver<SmtcOp>,
    _engine: Arc<AudioEngine>,
    bridge: Arc<dyn PlaybackHostBridge>,
    active: &Arc<AtomicBool>,
) -> windows::core::Result<()> {
    let interop: ISystemMediaTransportControlsInterop =
        factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()?;
    let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
    // SAFETY: `hwnd` is the live main Tauri window handle passed at startup.
    let smtc: SystemMediaTransportControls = unsafe { interop.GetForWindow(hwnd)? };

    smtc.SetIsEnabled(true)?;
    smtc.SetIsPlayEnabled(true)?;
    smtc.SetIsPauseEnabled(true)?;
    smtc.SetIsStopEnabled(true)?;
    smtc.SetIsNextEnabled(true)?;
    smtc.SetIsPreviousEnabled(true)?;
    smtc.SetPlaybackStatus(MediaPlaybackStatus::Stopped)?;

    let btn_bridge = Arc::clone(&bridge);
    let btn_token = smtc.ButtonPressed(&TypedEventHandler::<
        SystemMediaTransportControls,
        SystemMediaTransportControlsButtonPressedEventArgs,
    >::new(move |_, args| {
        if let Some(args) = args.as_ref() {
            match args.Button()? {
                SystemMediaTransportControlsButton::Play => {
                    let _ = btn_bridge.play();
                }
                SystemMediaTransportControlsButton::Pause => {
                    let _ = btn_bridge.pause();
                }
                SystemMediaTransportControlsButton::Stop => {
                    let _ = btn_bridge.stop();
                }
                SystemMediaTransportControlsButton::Next => {
                    let _ = btn_bridge.next();
                }
                SystemMediaTransportControlsButton::Previous => {
                    let _ = btn_bridge.previous();
                }
                _ => {}
            }
        }
        Ok(())
    }))?;

    let seek_bridge = Arc::clone(&bridge);
    let seek_token = smtc.PlaybackPositionChangeRequested(&TypedEventHandler::<
        SystemMediaTransportControls,
        PlaybackPositionChangeRequestedEventArgs,
    >::new(move |_, args| {
        if let Some(args) = args.as_ref() {
            let requested = args.RequestedPlaybackPosition()?;
            if requested.Duration >= 0 {
                let pos_ms = (requested.Duration / TICKS_PER_MS) as u64;
                let _ = seek_bridge.seek_to(pos_ms);
            }
        }
        Ok(())
    }))?;

    active.store(true, Ordering::Relaxed);
    tracing::info!("Initialised Windows SMTC media controls");

    let mut current_duration_ms: u64 = 0;
    while let Ok(op) = rx.recv() {
        match op {
            SmtcOp::Track(info) => {
                current_duration_ms = info.duration_ms;
                let _ = apply_track(&smtc, &info);
            }
            SmtcOp::PlaybackStatus(state) => {
                let status = match state {
                    PlaybackState::Playing => MediaPlaybackStatus::Playing,
                    PlaybackState::Paused => MediaPlaybackStatus::Paused,
                    PlaybackState::Stopped => MediaPlaybackStatus::Stopped,
                };
                let _ = smtc.SetPlaybackStatus(status);
            }
            SmtcOp::Seeked(position_ms) => {
                let _ = apply_timeline(&smtc, position_ms, current_duration_ms);
            }
            SmtcOp::Shutdown => break,
        }
    }

    let _ = smtc.RemoveButtonPressed(btn_token);
    let _ = smtc.RemovePlaybackPositionChangeRequested(seek_token);
    let _ = smtc.SetIsEnabled(false);
    Ok(())
}

fn apply_track(
    smtc: &SystemMediaTransportControls,
    info: &MediaTrackInfo,
) -> windows::core::Result<()> {
    let updater = smtc.DisplayUpdater()?;
    updater.SetType(MediaPlaybackType::Music)?;
    let music = updater.MusicProperties()?;
    music.SetTitle(&HSTRING::from(info.title.as_str()))?;
    music.SetArtist(&HSTRING::from(info.artist.as_str()))?;
    music.SetAlbumTitle(&HSTRING::from(info.album.as_str()))?;

    let thumbnail = info.art_url.as_deref().and_then(load_thumbnail);
    let _ = updater.SetThumbnail(thumbnail.as_ref());
    updater.Update()?;
    apply_timeline(smtc, 0, info.duration_ms)
}

fn load_thumbnail(url: &str) -> Option<RandomAccessStreamReference> {
    if url.starts_with("https://") {
        let uri = Uri::CreateUri(&HSTRING::from(url)).ok()?;
        return RandomAccessStreamReference::CreateFromUri(&uri).ok();
    }
    if url.starts_with("file://") || domain::paths::is_windows_path(url) {
        let local = decode_local_art_path(url)?;
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(local.as_str()))
            .ok()?
            .join()
            .ok()?;
        return RandomAccessStreamReference::CreateFromFile(&file).ok();
    }
    None
}

fn decode_local_art_path(raw: &str) -> Option<String> {
    let stripped = domain::paths::strip_file_uri_str(raw);
    let decoded = if stripped.contains('%') {
        percent_decode_utf8(&stripped).unwrap_or_else(|| stripped.into_owned())
    } else {
        stripped.into_owned()
    };
    let clean = domain::paths::strip_verbatim_prefix_str(&decoded).replace('/', "\\");
    (!clean.is_empty()).then_some(clean)
}

fn percent_decode_utf8(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn apply_timeline(
    smtc: &SystemMediaTransportControls,
    position_ms: u64,
    duration_ms: u64,
) -> windows::core::Result<()> {
    let timeline = SystemMediaTransportControlsTimelineProperties::new()?;
    let end_ms = duration_ms.max(position_ms);
    timeline.SetStartTime(TimeSpan { Duration: 0 })?;
    timeline.SetMinSeekTime(TimeSpan { Duration: 0 })?;
    timeline.SetPosition(TimeSpan {
        Duration: (position_ms as i64).saturating_mul(TICKS_PER_MS),
    })?;
    timeline.SetEndTime(TimeSpan {
        Duration: (end_ms as i64).saturating_mul(TICKS_PER_MS),
    })?;
    timeline.SetMaxSeekTime(TimeSpan {
        Duration: (end_ms as i64).saturating_mul(TICKS_PER_MS),
    })?;
    smtc.UpdateTimelineProperties(&timeline)
}
