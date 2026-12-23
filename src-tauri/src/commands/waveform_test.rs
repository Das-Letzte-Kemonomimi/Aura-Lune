use super::*;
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
