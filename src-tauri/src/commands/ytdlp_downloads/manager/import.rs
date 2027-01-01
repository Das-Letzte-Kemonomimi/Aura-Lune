//! Takes a finished song out of staging, into the library and into its job.

use super::place::{Claimed, Origin, Placement, library_paths, place};
use super::*;
use crate::commands::queue::swap_queued_downloads;
use crate::commands::ytdlp_downloads::args::{STAGING_DEPTH, YtDlpItemInfo};
use crate::commands::ytdlp_downloads::cover::CoverFetcher;
use crate::commands::ytdlp_downloads::tags::download_tags;
use domain::youtube_url::video_id;
use std::collections::HashSet;

/// What one job knows while its runs of yt-dlp deliver songs.
pub(super) struct Delivery {
    pub(super) url: String,
    pub(super) dest_dir: PathBuf,
    pub(super) audio_fmt: String,
    /// The folder the current run of yt-dlp was started in.
    pub(super) attempt_dir: PathBuf,
    pub(super) claimed: Claimed,
    pub(super) covers: CoverFetcher,
    /// What the `DONE` lines of the current run named: see [`StagedFile::video_folder`].
    pub(super) reported: HashSet<PathBuf>,
    /// Removed as soon as a song cannot be moved out of staging, which then stays for good.
    pub(super) lock_file: PathBuf,
    /// A song could not be moved out of staging.
    pub(super) keep_staging: bool,
    /// The library has a song it did not have before.
    pub(super) library_grew: bool,
}

/// One file, as far as yt-dlp described it. The staging sweep knows only the file.
pub(super) struct StagedSong {
    pub(super) path: PathBuf,
    pub(super) video_id: Option<String>,
    pub(super) page_url: Option<String>,
    pub(super) title: Option<String>,
    pub(super) info: Option<Box<YtDlpItemInfo>>,
    pub(super) listed_entries: Option<usize>,
}

/// A song that is out of staging.
struct Delivered {
    path: PathBuf,
    track: Option<TrackRecord>,
    /// What the user should know about it, such as a file the library cannot import.
    note: Option<String>,
}

impl Delivered {
    /// `note` is more important than why the library does not have the song.
    fn new(
        path: PathBuf,
        in_library: Result<Option<TrackRecord>, CommandError>,
        note: Option<String>,
    ) -> Self {
        let (track, problem) = match in_library {
            Ok(track) => (track, None),
            Err(e) => (None, Some(e.to_string())),
        };
        Self {
            path,
            track,
            note: note.or(problem),
        }
    }
}

/// A file in an attempt's folder.
pub(super) struct StagedFile {
    /// The folder of its video. A title made of dots can put a file outside of it, and it is then
    /// the file's own path.
    pub(super) video_folder: PathBuf,
    /// Where it belongs inside the destination.
    pub(super) relative: PathBuf,
}

/// Places `file` in `attempt_dir`. None for anything outside it. Blocking.
pub(super) fn staged_file(attempt_dir: &Path, file: &Path) -> Option<StagedFile> {
    // The file may be gone already; its folder is not.
    let parent = domain::paths::strip_verbatim_prefix(file.parent()?.canonicalize().ok()?);
    let full = parent.join(file.file_name()?);
    let inside = full.strip_prefix(attempt_dir).ok()?;
    let plain = inside
        .components()
        .all(|part| matches!(part, std::path::Component::Normal(_)));
    let parts: Vec<_> = inside.iter().collect();
    let name = parts.last().filter(|_| plain)?;
    let in_video_folder =
        parts.len() > STAGING_DEPTH + 1 && parts[..STAGING_DEPTH].iter().all(|part| *part == "_");
    Some(if in_video_folder {
        StagedFile {
            video_folder: parts[..=STAGING_DEPTH].iter().collect(),
            relative: parts[STAGING_DEPTH + 1..].iter().collect(),
        }
    } else {
        StagedFile {
            video_folder: inside.to_path_buf(),
            relative: PathBuf::from(name),
        }
    })
}

/// Gives a staged song its tags and cover. When that fails, it keeps those yt-dlp wrote.
async fn write_tags(
    staged: &Path,
    info: &YtDlpItemInfo,
    from_youtube: bool,
    address: &str,
    covers: &mut CoverFetcher,
) {
    // Not every kind of file that is kept has tags to write.
    if !domain::paths::has_allowed_extension(staged, domain::paths::AUDIO_EXTENSIONS) {
        return;
    }
    let mut tags = download_tags(info, from_youtube, address);
    let cover = covers.cover(info, from_youtube.then_some(&tags)).await;
    tags.cover = cover.map(|cover| cover.to_vec());
    let path = staged.to_path_buf();
    let written = tokio::task::spawn_blocking(move || {
        audio_engine::write_download_tags(&path, &tags).map_err(CommandError::from)
    });
    if let Err(e) = written.await.unwrap_or_else(|e| Err(e.into())) {
        warn!("Failed to tag the download {}: {e}", staged.display());
    }
}

impl YtDlpDownloadManager {
    /// Handles a file yt-dlp reported, or one the staging sweep found.
    pub(super) async fn take_song(&self, job_id: &str, delivery: &mut Delivery, song: StagedSong) {
        // yt-dlp prints the whole path, but a relative one would be relative to its folder.
        let staged = delivery.attempt_dir.join(&song.path);
        let Some(StagedFile {
            video_folder,
            relative,
        }) = staged_file(&delivery.attempt_dir, &staged)
        else {
            warn!(
                "Ignoring yt-dlp output outside its folder: {}",
                staged.display()
            );
            return;
        };
        delivery.reported.insert(video_folder.clone());

        if !providers::shared::is_file_inside_dir(&delivery.attempt_dir, &staged) {
            // A list can name a video twice, and the first one has been moved away.
            self.count_repeat(job_id, &song);
            return;
        }
        // The song stays unfinished, so the end of the run fails it.
        if !is_expected_output(&delivery.audio_fmt, &staged) {
            warn!("yt-dlp job {job_id} left {} unconverted", staged.display());
            self.with_job(job_id, |job| {
                job.find_or_insert_item(song.video_id.as_deref(), song.title.as_deref());
                job.apply_listed_entries(song.listed_entries);
            });
            return;
        }

        let from_youtube = is_youtube_url(song.page_url.as_ref().unwrap_or(&delivery.url));
        let youtube_id = song.video_id.as_deref().filter(|_| from_youtube);
        let source_url = match (&song.page_url, youtube_id) {
            (Some(page), _) => page.clone(),
            (None, Some(id)) if video_id(&delivery.url) != Some(id) => {
                format!("https://music.youtube.com/watch?v={id}")
            }
            _ => delivery.url.clone(),
        };
        // Some sites give two different songs one id, such as the name of their file.
        let id = song.video_id.clone();
        let id = id.unwrap_or_else(|| video_folder.to_string_lossy().into_owned());
        let key = format!("{id}\n{source_url}");

        // Before the song leaves staging, so that a repeat compares like with like and the library
        // reads the final tags.
        if let Some(info) = &song.info {
            let covers = &mut delivery.covers;
            write_tags(&staged, info, from_youtube, &source_url, covers).await;
        }

        let delivered = self
            .deliver(delivery, &staged, &relative, youtube_id, &source_url, &key)
            .await;
        let track = delivered.as_ref().ok().and_then(|song| song.track.as_ref());
        if let Some(track) = track.filter(|_| from_youtube) {
            self.record_origins(job_id, &delivery.url, youtube_id, track.id)
                .await;
            if let Some(queue) = &self.queue
                && swap_queued_downloads(&self.db, &queue.engine).await
            {
                (queue.save)();
            }
        }
        self.record_song(job_id, &delivery.audio_fmt, song, delivered);
    }

    /// Moves a song out of staging and into the library. The error is for the user.
    async fn deliver(
        &self,
        delivery: &mut Delivery,
        staged: &Path,
        relative: &Path,
        youtube_id: Option<&str>,
        source_url: &str,
        key: &str,
    ) -> Result<Delivered, String> {
        let origin = Origin {
            youtube_id,
            page_url: Some(source_url),
        };
        // One song at a time: another job may be placing this very song, under the same names.
        let _placing = self.placing.lock().await;
        let dest_dir = &delivery.dest_dir;
        let claimed = &mut delivery.claimed;
        match place(staged, dest_dir, relative, &origin, claimed, key).await {
            Placement::Placed(path) => {
                delivery.library_grew = true;
                let track = self.index_and_mark(&path, source_url).await;
                Ok(Delivered::new(path, track, None))
            }
            Placement::Kept(path) => {
                // The attempt's own copy, which nothing needs.
                if let Err(e) = tokio::fs::remove_file(staged).await {
                    warn!("Failed to remove {}: {e}", staged.display());
                }
                // The file that was there already and its source stay as they are.
                let track = self.find_or_scan(&path).await;
                Ok(Delivered::new(path, track, None))
            }
            Placement::Unfinished(path) => {
                delivery.library_grew = true;
                let track = self.index_and_mark(&path, source_url).await;
                let note = format!(
                    "This song could not be put in its place, so it was saved to {}",
                    path.display()
                );
                Ok(Delivered::new(path, track, Some(note)))
            }
            Placement::Stuck(e) => {
                delivery.keep_staging = true;
                // Now, not at the end of the job: the app may be closed before then.
                if let Err(e) = tokio::fs::remove_file(&delivery.lock_file).await
                    && e.kind() != std::io::ErrorKind::NotFound
                {
                    warn!("Failed to remove {}: {e}", delivery.lock_file.display());
                }
                Err(format!(
                    "This song could not be moved ({e}). It was left in {}",
                    staged.display()
                ))
            }
        }
    }

    /// Joins the songs of an album that came in one by one: each scan saw only its own song, and
    /// one with guests looks like another album until then.
    pub(super) async fn regroup_library(&self) {
        let Some(app) = self.app_handle.get().cloned() else {
            if let Err(e) = self.db.reconcile_library().await {
                warn!("Library regrouping failed: {e}");
            }
            return;
        };
        // A library refresh can hold this up for minutes, and the job is done without it.
        tokio::spawn(async move {
            crate::commands::library_refresh::regroup_library_in_turn(
                &app.state::<crate::AppState>(),
            )
            .await;
            let _ = app.emit(
                crate::commands::library::LIBRARY_TAGS_REFRESHED_EVENT,
                1usize,
            );
        });
    }

    /// Remembers which video a library track is, so that Search can tell that it is there. For a
    /// job that is not a list also the video its address names, which is the one Search asked for.
    async fn record_origins(
        &self,
        job_id: &str,
        job_url: &str,
        reported: Option<&str>,
        track_id: i64,
    ) {
        let is_list = self
            .with_job(job_id, |job| job.dto.is_playlist)
            .unwrap_or(false);
        let requested = video_id(job_url).filter(|_| !is_list);
        let ids: Vec<&str> = reported.into_iter().chain(requested).collect();
        if let Err(e) = self
            .db
            .add_track_origins(track_id, providers::youtube::PROVIDER_ID, "", &ids)
            .await
        {
            warn!("Failed to record where track {track_id} came from: {e}");
        }
    }

    async fn find_or_scan(&self, path: &Path) -> Result<Option<TrackRecord>, CommandError> {
        // Also a copy that was merged into another track, which no scan adds again.
        if let Some(track) = self.find_track(path).await? {
            return Ok(Some(track));
        }
        self.scan(path).await?;
        self.find_track(path).await
    }

    async fn find_track(&self, path: &Path) -> Result<Option<TrackRecord>, CommandError> {
        for spelling in library_paths(path) {
            if let Some(track) = self.db.find_track_by_path_or_uri(&spelling).await? {
                return Ok(Some(track));
            }
        }
        Ok(None)
    }

    async fn scan(&self, filepath: &Path) -> Result<(), CommandError> {
        if !domain::paths::has_allowed_extension(filepath, domain::paths::AUDIO_EXTENSIONS) {
            return Err(CommandError::validation(format!(
                "The library cannot import this kind of file, so it was only saved: {}",
                filepath.display()
            )));
        }
        let paths = [filepath.to_path_buf()];
        self.scanner
            .scan_paths(&paths, &self.db)
            .await
            .map_err(|e| CommandError::from(e).context("Failed to index downloaded track"))?;
        Ok(())
    }

    async fn index_and_mark(
        &self,
        filepath: &Path,
        source_url: &str,
    ) -> Result<Option<TrackRecord>, CommandError> {
        self.scan(filepath).await?;

        let lookup_paths = library_paths(filepath);
        if let Err(e) = self
            .db
            .mark_tracks_source(&lookup_paths, "ytdlp", Some(source_url))
            .await
        {
            warn!("Failed to mark ytdlp source on {}: {e}", filepath.display());
        }

        let tracks = self
            .db
            .get_tracks_with_album_by_paths(&lookup_paths)
            .await
            .unwrap_or_default();
        let track = tracks.into_values().next().map(|(t, _)| t);
        // The file is new, but its row may be that of a file which was deleted under this name.
        if let Some(ref track) = track
            && let Err(e) = self.db.clear_track_origins(track.id).await
        {
            warn!(
                "Failed to forget the earlier origins of track {}: {e}",
                track.id
            );
        }
        Ok(track)
    }

    fn count_repeat(&self, job_id: &str, song: &StagedSong) {
        let Some(id) = song.video_id.as_deref() else {
            return;
        };
        if self.with_job(job_id, |job| job.has_delivered(id)) != Some(true) {
            return;
        }
        self.update_job(job_id, |job| {
            job.item_for_done(Some(id), None, song.listed_entries);
            job.recompute_progress();
        });
    }

    fn record_song(
        &self,
        job_id: &str,
        audio_fmt: &str,
        song: StagedSong,
        delivered: Result<Delivered, String>,
    ) {
        let fallback_title = song.title.clone().unwrap_or_else(|| {
            song.path.file_stem().map_or_else(
                || "Downloaded track".to_string(),
                |s| s.to_string_lossy().into_owned(),
            )
        });

        let recorded = self.with_job(job_id, |job| {
            let item = job.item_for_done(
                song.video_id.as_deref(),
                Some(&fallback_title),
                song.listed_entries,
            );
            item.speed_bytes_per_sec = None;
            item.eta_seconds = Some(0);
            if let Some(title) = song.title {
                item.title = title;
            } else if item.title.is_empty() {
                item.title = fallback_title;
            }
            let mut finished = None;
            match delivered {
                Ok(delivered) => {
                    item.state = DownloadJobState::Completed;
                    item.percent = 100.0;
                    item.format = Some(imported_format_label(audio_fmt, &delivered.path));
                    item.file_path = Some(delivered.path.to_string_lossy().into_owned());
                    if let Some(track) = &delivered.track {
                        item.title.clone_from(&track.title);
                    }
                    item.track = delivered.track;
                    item.error = delivered.note;
                    finished = Some(item.clone());
                }
                // A second copy of a song that arrived already is no loss.
                Err(_) if item.state == DownloadJobState::Completed => {}
                Err(reason) => {
                    item.state = DownloadJobState::Failed;
                    item.error = Some(reason);
                }
            }
            let is_new = |item: &YtDlpJobItemDto| {
                let path = item.file_path.as_ref();
                path.is_none_or(|path| !job.kept_files.contains(path))
            };
            let finished = finished.filter(is_new);
            job.recount();
            (finished, job.dto.clone())
        });
        let Some((finished, job)) = recorded else {
            return;
        };
        if let Some(item) = finished {
            self.emit_item_done(job_id, &item);
        }
        self.emit_progress(&job);
    }
}
