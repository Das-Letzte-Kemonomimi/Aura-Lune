use super::*;
use notify::event::{DataChange, Flag, MetadataKind, RenameMode};
use std::path::Path;

/// Long enough for inotify on a busy CI machine.
const ARRIVES: Duration = Duration::from_secs(10);
const SILENCE: Duration = Duration::from_millis(300);

fn event(kind: EventKind, path: &str) -> Event {
    Event::new(kind).add_path(PathBuf::from(path))
}

#[test]
fn only_events_that_can_change_the_library_count() {
    let written = EventKind::Access(AccessKind::Close(AccessMode::Write));
    let renamed = EventKind::Modify(ModifyKind::Name(RenameMode::Any));
    let data = EventKind::Modify(ModifyKind::Data(DataChange::Any));
    for relevant in [
        event(written, "/music/a.flac"),
        event(data, "/music/a.MP3"),
        event(EventKind::Remove(RemoveKind::File), "/music/a.opus"),
        event(EventKind::Remove(RemoveKind::Folder), "/music/Vol. 2"),
        event(EventKind::Create(CreateKind::Folder), "/music/new"),
        event(renamed, "/no/longer/here/Vol. 2"),
        Event::new(EventKind::Other).set_flag(Flag::Rescan),
    ] {
        assert!(is_library_change(&relevant), "{relevant:?}");
    }
    let metadata = EventKind::Modify(ModifyKind::Metadata(MetadataKind::Any));
    for noise in [
        event(written, "/music/cover.jpg"),
        event(EventKind::Create(CreateKind::File), "/music/a.flac.part"),
        event(metadata, "/music/a.flac"),
        event(
            EventKind::Access(AccessKind::Open(AccessMode::Any)),
            "/music/a.flac",
        ),
    ] {
        assert!(!is_library_change(&noise), "{noise:?}");
    }
}

#[tokio::test]
async fn a_burst_of_changes_becomes_one_signal() {
    let (tx, mut rx) = mpsc::channel(16);
    let writer = tokio::spawn(async move {
        for i in 0..5 {
            let _ = tx.try_send(WatchBatch::Paths(vec![PathBuf::from(format!(
                "/music/{i}.flac"
            ))]));
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tx
    });

    let quiet = Duration::from_millis(200);
    let settled = changes_settled(&mut rx, quiet, ARRIVES).await;
    assert!(matches!(settled, Some(WatchBatch::Paths(ref p)) if p.len() == 5));
    assert!(writer.is_finished(), "settled before the burst ended");
    let _tx = writer.await.unwrap();
    assert!(
        timeout(SILENCE, changes_settled(&mut rx, quiet, ARRIVES))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn a_steady_stream_is_cut_off() {
    let (tx, mut rx) = mpsc::channel(16);
    let writer = tokio::spawn(async move {
        while tx.send(WatchBatch::FullRescan).await.is_ok() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    });

    let settled = changes_settled(&mut rx, Duration::from_secs(5), Duration::from_millis(200));
    assert_eq!(
        timeout(Duration::from_secs(3), settled).await,
        Ok(Some(WatchBatch::FullRescan))
    );
    writer.abort();
}

async fn signalled(rx: &mut mpsc::Receiver<WatchBatch>, within: Duration) -> bool {
    timeout(within, rx.recv()).await.is_ok_and(|s| s.is_some())
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune_watch_{name}_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write(path: &Path) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, b"audio").unwrap();
}

#[test]
fn classify_event_distinguishes_paths_from_full_rescan() {
    assert_eq!(
        classify_event(&event(
            EventKind::Create(CreateKind::File),
            "/music/song.flac"
        )),
        Some(WatchBatch::Paths(vec![PathBuf::from("/music/song.flac")]))
    );
    assert_eq!(
        classify_event(&event(
            EventKind::Remove(RemoveKind::Folder),
            "/music/album"
        )),
        Some(WatchBatch::FullRescan)
    );
    assert_eq!(
        classify_event(&Event::new(EventKind::Other).set_flag(Flag::Rescan)),
        Some(WatchBatch::FullRescan)
    );
}

#[tokio::test]
async fn new_music_in_a_watched_folder_is_signalled() {
    let root = temp_dir("new");
    write(&root.join("Album/one.flac"));
    let (tx, mut rx) = mpsc::channel(16);
    let mut watch = LibraryWatch::new(tx);
    watch.update(std::slice::from_ref(&root));
    assert!(!signalled(&mut rx, SILENCE).await, "starting is no change");

    std::fs::write(root.join("Album/cover.jpg"), b"image").unwrap();
    assert!(!signalled(&mut rx, SILENCE).await);

    write(&root.join("Album/two.flac"));
    assert!(signalled(&mut rx, ARRIVES).await);
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn a_folder_that_appears_later_is_checked_and_watched() {
    let root = temp_dir("appears");
    let (tx, mut rx) = mpsc::channel(16);
    let mut watch = LibraryWatch::new(tx);
    // Empty, like a mount point without its drive: not watched.
    watch.update(std::slice::from_ref(&root));
    assert!(watch.watcher.is_none());

    write(&root.join("one.flac"));
    watch.update(std::slice::from_ref(&root));
    assert!(signalled(&mut rx, SILENCE).await);

    write(&root.join("two.flac"));
    assert!(signalled(&mut rx, ARRIVES).await);

    watch.update(&[]);
    assert!(watch.watcher.is_none());
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn a_drive_mounted_inside_later_is_checked_and_watched() {
    let root = temp_dir("mounted");
    write(&root.join("one.flac"));
    let (tx, mut rx) = mpsc::channel(16);
    let mut watch = LibraryWatch::new(tx);
    let roots = [root.clone()];
    watch.update_with(&roots, &[]);
    assert!(!signalled(&mut rx, SILENCE).await);

    // The folder itself looks the same; only the mount table tells.
    watch.update_with(&roots, &[root.join("usb")]);
    assert!(signalled(&mut rx, SILENCE).await);
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn a_folder_that_could_not_be_watched_is_tried_again() {
    let root = temp_dir("retry");
    write(&root.join("one.flac"));
    let (tx, mut rx) = mpsc::channel(16);
    let mut watch = LibraryWatch::new(tx);
    let roots = [root.clone()];
    watch.update_with(&roots, &[]);
    // As after hitting the system's limit on watches.
    watch.watcher.as_mut().unwrap().unwatch(&root).unwrap();
    watch.unwatched = roots.to_vec();

    for _ in 0..RETRY_EVERY {
        watch.update_with(&roots, &[]);
    }
    assert!(
        signalled(&mut rx, SILENCE).await,
        "what was missed is checked"
    );
    assert!(watch.unwatched.is_empty());

    write(&root.join("two.flac"));
    assert!(signalled(&mut rx, ARRIVES).await);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn a_downloads_staging_folder_is_no_change_of_the_library() {
    let staging = "/music/.auralune-download-0123456789abcdef-ytdlp-1";
    let file = format!("{staging}/1/id/Song.opus");
    for (kind, path) in [
        (EventKind::Create(CreateKind::Folder), staging),
        (EventKind::Create(CreateKind::File), file.as_str()),
        (EventKind::Modify(ModifyKind::Name(RenameMode::From)), &file),
        (EventKind::Remove(RemoveKind::Folder), staging),
    ] {
        assert_eq!(classify_event(&event(kind, path)), None, "{kind:?} {path}");
    }

    // A finished song moved out of it is one.
    let moved = Event::new(EventKind::Modify(ModifyKind::Name(RenameMode::Both)))
        .add_path(PathBuf::from(&file))
        .add_path(PathBuf::from("/music/Song.opus"));
    assert_eq!(
        classify_event(&moved),
        Some(WatchBatch::Paths(vec![PathBuf::from("/music/Song.opus")]))
    );
}

#[tokio::test]
async fn a_running_download_in_a_watched_folder_is_not_signalled() {
    let root = temp_dir("staging");
    let (tx, mut rx) = mpsc::channel(16);
    let mut watch = LibraryWatch::new(tx);
    watch.update(std::slice::from_ref(&root));

    let staging = root.join(".auralune-download-0123456789abcdef-ytdlp-1");
    write(&staging.join("1/id/Song.opus"));
    assert!(!signalled(&mut rx, SILENCE).await);
    std::fs::remove_dir_all(&staging).unwrap();
    assert!(!signalled(&mut rx, SILENCE).await);
    let _ = std::fs::remove_dir_all(&root);
}
