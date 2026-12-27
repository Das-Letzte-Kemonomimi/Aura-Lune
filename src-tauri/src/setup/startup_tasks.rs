//! Work that runs in the background once the window is on its way.

use super::restore::{announce_paused, offer_demo_track};
use crate::AppState;
use crate::commands::playback::{enqueue_and_play_files, extract_audio_paths_from_args};
use crate::commands::system_icons::update_system_icons;
use audio_engine::sync::{LockExt, RwLockExt};
use domain::queue::QueueItem;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use storage::Database;
use tauri::Manager;
use tracing::info;

/// Starts everything the first screen does not have to wait for.
pub(super) fn spawn_startup_tasks(
    app_handle: tauri::AppHandle,
    app_state: &AppState,
    settings: HashMap<String, String>,
    restored_item: Option<QueueItem>,
    data_dir: PathBuf,
) {
    let rt = &app_state.rt;
    rt.spawn(prepare_first_track(
        app_state.clone(),
        restored_item,
        data_dir.clone(),
    ));
    rt.spawn(crate::commands::integrations::search::start_providers(
        app_state.clone(),
        settings,
    ));
    let stems_db = app_state.db.clone();
    rt.spawn(async move {
        match stems_db.fail_interrupted_stem_projects().await {
            Ok(n) if n > 0 => info!("Marked {n} interrupted stem projects as failed"),
            Ok(_) => {}
            Err(e) => tracing::warn!("Failed to update the interrupted stem projects: {e}"),
        }
    });

    rt.spawn(migrate_inline_wallpapers(
        app_state.db.clone(),
        data_dir.clone(),
    ));
    crate::setup::spawn_playback_ticker(app_handle.clone());
    crate::setup::spawn_update_checker(app_handle.clone());
    crate::setup::spawn_background_cover_worker(app_handle.clone());
    crate::setup::spawn_sound_profile_watcher(app_handle.clone());
    crate::setup::spawn_library_watcher(app_handle.clone());

    let state_for_tags = app_state.clone();
    let app_handle_for_tags = app_handle.clone();
    rt.spawn(async move {
        crate::commands::library::run_startup_tag_refresh(&state_for_tags, &app_handle_for_tags)
            .await;
        crate::commands::library_refresh::run_startup_regrouping(
            &app_handle_for_tags,
            &state_for_tags,
        )
        .await;
    });

    crate::commands::tools::spawn_tools_auto_update(
        app_state.clone(),
        app_handle.clone(),
        data_dir,
    );

    rt.spawn_blocking(|| {
        if !crate::commands::updates::is_installing() {
            crate::platform::updater::cleanup_stale_update_artifacts();
        }
    });

    let cli_args = std::env::args().collect::<Vec<String>>();
    let initial_files = extract_audio_paths_from_args(&cli_args, None);
    if !initial_files.is_empty() {
        info!("Started Auralune with CLI files: {:?}", initial_files);
        let state_for_cli = app_state.clone();
        let app_handle_for_cli = app_handle.clone();
        rt.spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            enqueue_and_play_files(initial_files, &state_for_cli, &app_handle_for_cli).await;
        });
    }

    // Writing icons and .desktop files and gtk-update-icon-cache does not block window start-up.
    let icon_handle = app_handle.clone();
    let icon_style = app_state.settings.icon_style.read_safe().clone();
    rt.spawn_blocking(move || {
        let _ = update_system_icons(&icon_handle, &icon_style);
    });

    // Safety reveal: if the frontend never calls `reveal_main_window` (e.g. WebView stalls),
    // show the window after 1200 ms so the user is never left with an invisible window.
    let safety_handle = app_handle;
    rt.spawn(async move {
        tokio::time::sleep(Duration::from_millis(1200)).await;
        if let Some(state) = safety_handle.try_state::<AppState>() {
            crate::commands::system::reveal_main_window_internal(&safety_handle, state.inner());
        }
    });
}

/// Loads the restored track (or the demo track of an empty library) so Play starts at once, and
/// shows it in the media controls of the system.
async fn prepare_first_track(state: AppState, restored: Option<QueueItem>, data_dir: PathBuf) {
    let item = match restored {
        Some(item) => Some(item),
        None => offer_demo_track(&state.db, &state.engine, &data_dir).await,
    };
    let engine = Arc::clone(&state.engine);
    let expected_id = item.as_ref().map(|it| it.id.clone());
    let preload_snapshot = tokio::task::spawn_blocking(move || {
        let preload_res = engine.preload_current();
        let still_expected = expected_id
            .as_ref()
            .is_some_and(|id| engine.current_item().map(|now| now.id).as_ref() == Some(id));
        let playback_state = engine.state();
        let position_ms = engine.position().unwrap_or_default().as_millis() as u64;
        (preload_res, still_expected, playback_state, position_ms)
    })
    .await;
    let (preload_res, still_expected, playback_state, position_ms) = match preload_snapshot {
        Ok(snapshot) => snapshot,
        Err(e) => {
            tracing::warn!("The task loading the restored track failed: {e}");
            return;
        }
    };
    if let Err(e) = preload_res {
        tracing::warn!("Failed to load the restored track: {e}");
    }
    let Some(item) = item else {
        return;
    };
    // The listener may have moved on or started playback while the track was loading.
    if !still_expected || playback_state == domain::PlaybackState::Playing {
        return;
    }
    let radio = state.radio.lock_safe().active.clone();
    let meta_seq = state.integrations.next_metadata_seq();
    announce_paused(&state, meta_seq, item, position_ms, radio.as_ref()).await;
}

/// Moves wallpapers that old versions stored inside the theme rows into files.
async fn migrate_inline_wallpapers(bg_db: Arc<Database>, bg_data_dir: PathBuf) {
    let Ok(themes) = bg_db.list_themes().await else {
        return;
    };
    for mut theme in themes {
        let Some(raw) = theme
            .background_ref
            .as_deref()
            .filter(|r| r.trim().starts_with("data:"))
            .map(str::to_string)
        else {
            continue;
        };
        let dir = bg_data_dir.clone();
        match tokio::task::spawn_blocking(move || {
            crate::commands::themes::normalize_background_ref_for_storage(&dir, Some(raw))
        })
        .await
        {
            Ok(Ok(Some(url))) => {
                theme.background_ref = Some(url);
                if let Err(e) = bg_db.save_theme(&theme).await {
                    tracing::warn!(
                        "Failed to save migrated wallpaper URL for theme '{}': {}",
                        theme.id,
                        e
                    );
                } else {
                    info!("Migrated inline wallpaper for theme '{}' to file", theme.id);
                }
            }
            Ok(Ok(None)) => {}
            Ok(Err(e)) => {
                tracing::warn!(
                    "Skipped invalid inline wallpaper migration for theme '{}': {}",
                    theme.id,
                    e
                );
            }
            Err(e) => {
                tracing::warn!("Wallpaper migration task panicked: {e}");
            }
        }
    }
}
