use super::*;
use crate::commands::error::ErrorCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

fn unique_path(name: &str) -> PathBuf {
    PathBuf::from(format!(
        "/nonexistent/auralune-waveform-job-{name}-{}.flac",
        std::process::id()
    ))
}

#[test]
fn only_one_waveform_job_runs_per_file() {
    let cache = Arc::new(WaveformCacheState::default());
    let path = unique_path("single");
    let job = cache.begin_job(&path).expect("first job");
    assert!(
        cache.begin_job(&path).is_none(),
        "a second job for the same file"
    );
    assert!(
        cache.begin_job(&unique_path("other")).is_some(),
        "another file is independent"
    );
    drop(job);
    assert!(
        cache.begin_job(&path).is_some(),
        "the slot is free once the job ends"
    );
}

#[tokio::test]
async fn waiters_wake_when_the_job_ends() {
    let cache = Arc::new(WaveformCacheState::default());
    let path = unique_path("wait");
    assert!(
        !cache.wait_for_job(&path).await,
        "no job: nothing to wait for"
    );

    let job = cache.begin_job(&path).expect("job");
    let finished = Arc::new(AtomicBool::new(false));
    let waiter = {
        let (cache, path, finished) = (cache.clone(), path.clone(), finished.clone());
        tokio::spawn(async move {
            let waited = cache.wait_for_job(&path).await;
            finished.store(true, Ordering::SeqCst);
            waited
        })
    };
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(
        !finished.load(Ordering::SeqCst),
        "the waiter returned before the job ended"
    );

    drop(job);
    let waited = tokio::time::timeout(Duration::from_secs(2), waiter)
        .await
        .expect("the waiter woke up")
        .expect("waiter task");
    assert!(waited);
}

#[test]
fn memory_cache_is_keyed_by_path_mtime_and_count() {
    let cache = WaveformCacheState::default();
    let path = unique_path("memory");
    let data = TrackWaveformData {
        track_id: None,
        sample_count: 2,
        peaks: vec![0.5, 1.0],
        bands: vec![[0.1, 0.2, 0.3]; 2],
        analyzer_version: WAVEFORM_ANALYZER_VERSION.to_string(),
        partial: false,
    };
    cache.write_memory(path.clone(), 42, 2, data.clone());
    assert_eq!(
        cache.read_memory(&path, 42, 2).map(|d| d.peaks),
        Some(data.peaks)
    );
    assert!(
        cache.read_memory(&path, 43, 2).is_none(),
        "a newer file version"
    );
    assert!(
        cache.read_memory(&path, 42, 160).is_none(),
        "another bucket count"
    );
}

#[test]
fn provider_waveforms_accept_webm_streams() {
    let provider_exts = allowed_waveform_extensions(true);
    assert!(domain::paths::has_allowed_extension(
        Path::new("/tmp/video123.webm"),
        provider_exts
    ));
    assert!(domain::paths::has_allowed_extension(
        Path::new("/tmp/video123.m4a"),
        provider_exts
    ));
    let local_exts = allowed_waveform_extensions(false);
    assert!(!domain::paths::has_allowed_extension(
        Path::new("/tmp/video123.webm"),
        local_exts
    ));
}

/// 2 s of a tone in the repository's test fixtures.
fn tone_fixture() -> &'static str {
    concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../tests/fixtures/test_sine_440hz.wav"
    )
}

#[tokio::test]
async fn a_detail_decode_caches_the_detail_and_the_overview() {
    let db = Database::new_in_memory().await.expect("database");
    let cache = WaveformCacheState::default();
    let source = WaveformSource::open_local(&db, tone_fixture(), None)
        .await
        .expect("a readable audio file");
    assert!(!source.is_provider);
    assert!(cache.read_detail(&source.path, source.mtime).is_none());

    let detail = decode_detail(&db, &cache, &source).await.expect("decode");
    assert!(!detail.frames.is_empty());
    assert_eq!(
        cache.read_detail(&source.path, source.mtime),
        Some(detail),
        "the next request does not decode"
    );
    let overview = cache.read_memory(&source.path, source.mtime, DEFAULT_WAVEFORM_BUCKETS);
    assert!(overview.is_some_and(|data| !data.partial));
}

#[tokio::test]
async fn an_overview_decode_caches_the_detail() {
    let db = Database::new_in_memory().await.expect("database");
    let cache = WaveformCacheState::default();
    let source = WaveformSource::open_local(&db, tone_fixture(), Some(7))
        .await
        .expect("a readable audio file");
    assert_eq!(source.track_id, Some(7));
    let (overview, detail) = decode_waveform(&cache, &source, 32).await.expect("decode");
    assert_eq!(overview.expect("overview").sample_count, 32);
    assert_eq!(cache.read_detail(&source.path, source.mtime), Some(detail));
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune-waveform-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

#[tokio::test]
async fn only_existing_audio_files_are_decoded() {
    let db = Database::new_in_memory().await.expect("database");
    let dir = temp_dir("rejected");
    let text = dir.join("notes.txt");
    std::fs::write(&text, "not audio").expect("text file");
    let folder = dir.join("album.flac");
    std::fs::create_dir(&folder).expect("folder");

    let missing = dir.join("missing.flac");
    for (path, code) in [
        (&missing, ErrorCode::NotFound),
        (&text, ErrorCode::Validation),
        (&folder, ErrorCode::Validation),
    ] {
        let error = WaveformSource::open_local(&db, &path.to_string_lossy(), None)
            .await
            .expect_err("rejected");
        assert_eq!(error.code, code, "{}", path.display());
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[tokio::test]
async fn a_link_with_an_audio_name_does_not_open_another_file() {
    let db = Database::new_in_memory().await.expect("database");
    let dir = temp_dir("link");
    let secret = dir.join("id_rsa");
    std::fs::write(&secret, "secret").expect("file");
    let link = dir.join("song.flac");
    std::os::unix::fs::symlink(&secret, &link).expect("link");
    let error = WaveformSource::open_local(&db, &link.to_string_lossy(), None)
        .await
        .expect_err("rejected");
    assert_eq!(error.code, ErrorCode::Validation);
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn a_second_request_gets_what_the_running_decode_caches() {
    let cache = Arc::new(WaveformCacheState::default());
    let path = unique_path("claim");
    let cached = |path: PathBuf| move |cache: &WaveformCacheState| cache.read_detail(&path, 0);
    let DecodeClaim::Decode(job) = cache.claim_decode(&path, cached(path.clone())).await else {
        panic!("nothing is cached yet");
    };
    assert!(job.is_some());

    let second = tokio::spawn({
        let (cache, path) = (cache.clone(), path.clone());
        async move { cache.claim_decode(&path, cached(path.clone())).await }
    });
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(!second.is_finished(), "waits for the first decode");

    let detail = Arc::new(WaveformDetail {
        frame_rate: 43.0,
        frames: vec![[1; 4]],
    });
    cache.write_detail(path, 0, detail.clone());
    drop(job);
    let claim = tokio::time::timeout(Duration::from_secs(2), second)
        .await
        .expect("the second request woke up")
        .expect("task");
    assert!(matches!(claim, DecodeClaim::Cached(hit) if hit == detail));
}
