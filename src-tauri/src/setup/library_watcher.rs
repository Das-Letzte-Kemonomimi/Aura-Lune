//! Live folder watching: while the app runs, new, changed, moved and deleted files in the music
//! folders reach the library on their own.

use crate::AppState;
use crate::commands::library_refresh::{check_watched_folders, load_scan_roots, run_watched_paths};
use library::{LibraryWatch, WatchBatch, changes_settled};
use std::time::Duration;
use storage::Database;
use tauri::{AppHandle, Manager};
use tokio::sync::mpsc;
use tracing::warn;

/// App setting: `"false"` turns watching off.
pub const WATCH_FOLDERS_SETTING: &str = "library_watch_folders";

/// How often the watched folders are checked for drives that were plugged in or removed. Changes
/// made in the app arrive at once through `LibraryJobs::watched_folders_changed`.
const REARM_INTERVAL: Duration = Duration::from_secs(120);
/// A check starts once the folders have been quiet this long...
const QUIET: Duration = Duration::from_secs(3);
/// ...or after this long, while a large copy is still running.
const MAX_WAIT: Duration = Duration::from_secs(60);

async fn watching_enabled(db: &Database) -> bool {
    !matches!(
        db.get_app_setting(WATCH_FOLDERS_SETTING).await,
        Ok(Some(value)) if value == "false"
    )
}

pub fn spawn_library_watcher(app: AppHandle) {
    let state = app.state::<AppState>().inner().clone();
    let (changes_tx, mut changes_rx) = mpsc::channel(64);

    let rearm = state.clone();
    state.rt.spawn(async move {
        let db = &rearm.db;
        let mut watch = LibraryWatch::new(changes_tx);
        let mut interval = tokio::time::interval(REARM_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                _ = interval.tick() => {}
                () = rearm.jobs.watched_folders_changed.notified() => {}
            }
            let roots = if watching_enabled(db).await {
                load_scan_roots(db).await
            } else {
                Vec::new()
            };
            // Adding watches walks the folders.
            watch = match tokio::task::spawn_blocking(move || {
                watch.update(&roots);
                watch
            })
            .await
            {
                Ok(watch) => watch,
                Err(e) => {
                    warn!("Folder watching stopped: {e}");
                    return;
                }
            };
        }
    });

    let rt = state.rt.clone();
    rt.spawn(async move {
        while let Some(batch) = changes_settled(&mut changes_rx, QUIET, MAX_WAIT).await {
            if !watching_enabled(&state.db).await {
                continue;
            }
            let res = match batch {
                WatchBatch::Paths(paths) => run_watched_paths(paths, &app, &state).await,
                WatchBatch::FullRescan => check_watched_folders(&app, &state).await,
            };
            if let Err(e) = res {
                warn!("Could not check the changed music folders: {e}");
            }
        }
    });
}
