//! `run_ytdlp_command` against a fake `yt-dlp` script: the arguments it passes, what it clears
//! before a download and which printed paths it trusts.

#![cfg(unix)]

use providers::youtube::StreamQuality;
use providers::youtube::cache::{
    CachedProviderSidecar, SIDECAR_LOCKS, read_sidecar_meta, sidecar_meta_path, write_sidecar_meta,
};
use providers::youtube::ytdlp::{YtDlpRequest, run_ytdlp_command};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

struct Sandbox {
    root: PathBuf,
    cache: PathBuf,
    outside: PathBuf,
    script: PathBuf,
}

impl Sandbox {
    /// `printed` is the path the fake yt-dlp prints as the downloaded file.
    fn new(tag: &str, printed: impl Fn(&Path, &Path) -> PathBuf) -> Self {
        let root =
            std::env::temp_dir().join(format!("auralune-ytdlp-run-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let cache = root.join("cache");
        let outside = root.join("outside");
        std::fs::create_dir_all(&cache).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("elsewhere.m4a"), vec![1u8; 8192]).unwrap();

        let printed = printed(&cache, &outside);
        let script = root.join("fake-yt-dlp.sh");
        std::fs::write(
            &script,
            format!(
                "#!/bin/sh\n\
                 printf '%s\\n' \"$@\" > '{root}/args.txt'\n\
                 if [ -e '{cache}/vid1.webm' ]; then echo present > '{root}/old_file_present'; fi\n\
                 head -c 8192 /dev/zero > '{cache}/vid1.m4a'\n\
                 printf 'opus\\t128\\t48000\\tm4a\\tTitle\\tArtist\\tAlbum\\t100\\thttps://x.test/t.jpg\\t251\\n'\n\
                 echo '{printed}'\n",
                root = root.display(),
                cache = cache.display(),
                printed = printed.display(),
            ),
        )
        .unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        Self {
            root,
            cache,
            outside,
            script,
        }
    }

    async fn run(&self, quality: StreamQuality) -> providers::model::ResolvedStream {
        let request = YtDlpRequest {
            video_id: "vid1",
            watch_url: "https://www.youtube.com/watch?v=vid1",
            cache_dir: &self.cache,
            cookies_path: None,
            use_fallback_client: false,
            quality,
        };
        run_ytdlp_command(tokio::process::Command::new(&self.script), &request)
            .await
            .expect("fake yt-dlp succeeds")
    }

    fn args(&self) -> Vec<String> {
        std::fs::read_to_string(self.root.join("args.txt"))
            .unwrap()
            .lines()
            .map(str::to_string)
            .collect()
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[tokio::test]
async fn the_streaming_call_ignores_the_users_yt_dlp_config() {
    let sandbox = Sandbox::new("args", |cache, _| cache.join("vid1.m4a"));
    sandbox.run(StreamQuality::Best).await;

    assert!(sandbox.args().iter().any(|a| a == "--ignore-config"));
}

#[tokio::test]
async fn a_cached_file_below_the_chosen_quality_is_removed_before_the_download() {
    let sandbox = Sandbox::new("quality", |cache, _| cache.join("vid1.m4a"));
    std::fs::write(sandbox.cache.join("vid1.webm"), vec![2u8; 8192]).unwrap();
    write_sidecar_meta(
        &sandbox.cache,
        "vid1",
        &CachedProviderSidecar {
            quality: Some(StreamQuality::DataSaver),
            ..Default::default()
        },
    );

    sandbox.run(StreamQuality::Best).await;

    assert!(
        !sandbox.root.join("old_file_present").exists(),
        "yt-dlp would report 'already downloaded' and keep the low-quality file"
    );
}

#[tokio::test]
async fn a_printed_path_inside_the_cache_is_used() {
    let sandbox = Sandbox::new("inside", |cache, _| cache.join("vid1.m4a"));
    let stream = sandbox.run(StreamQuality::Best).await;

    let local = PathBuf::from(stream.local_path.expect("local path"));
    assert_eq!(local.file_name().unwrap(), "vid1.m4a");
    assert!(
        local
            .canonicalize()
            .unwrap()
            .starts_with(sandbox.cache.canonicalize().unwrap())
    );
}

#[tokio::test]
async fn a_printed_path_outside_the_cache_is_not_trusted() {
    let sandbox = Sandbox::new("outside", |_, outside| outside.join("elsewhere.m4a"));
    let stream = sandbox.run(StreamQuality::Best).await;

    let local = PathBuf::from(stream.local_path.expect("local path"));
    assert_eq!(
        local.canonicalize().unwrap(),
        sandbox.cache.canonicalize().unwrap().join("vid1.m4a"),
        "the file yt-dlp wrote in the cache is used, not the one it printed elsewhere"
    );
    assert!(sandbox.outside.join("elsewhere.m4a").exists());
}

#[tokio::test]
async fn a_symlink_out_of_the_cache_is_not_trusted() {
    let sandbox = Sandbox::new("symlink", |cache, _| cache.join("link.m4a"));
    std::os::unix::fs::symlink(
        sandbox.outside.join("elsewhere.m4a"),
        sandbox.cache.join("link.m4a"),
    )
    .unwrap();

    let stream = sandbox.run(StreamQuality::Best).await;

    let local = PathBuf::from(stream.local_path.expect("local path"));
    assert_eq!(local.file_name().unwrap(), "vid1.m4a");
}

/// The host adds covers and names to the same file while a download runs.
#[tokio::test(flavor = "multi_thread")]
async fn a_finished_download_waits_for_the_other_writer_of_its_details() {
    let sandbox = Sandbox::new("writers", |cache, _| cache.join("vid1.m4a"));
    let lock = SIDECAR_LOCKS.get(&sidecar_meta_path(&sandbox.cache, "vid1"));
    let (cache, held) = (sandbox.cache.clone(), lock.clone());
    let (started, is_held) = std::sync::mpsc::channel();
    let other_writer = std::thread::spawn(move || {
        let _guard = held.lock().unwrap();
        started.send(()).unwrap();
        // Long enough for the download to finish and reach the details.
        std::thread::sleep(std::time::Duration::from_millis(500));
        let looked_up = CachedProviderSidecar {
            title: Some("Looked up".to_string()),
            ..Default::default()
        };
        write_sidecar_meta(&cache, "vid1", &looked_up);
    });
    is_held.recv().unwrap();

    sandbox.run(StreamQuality::Best).await;
    other_writer.join().unwrap();

    let stored = read_sidecar_meta(&sandbox.cache, "vid1").expect("details");
    assert_eq!(stored.title.as_deref(), Some("Looked up"));
    assert_eq!(stored.quality, Some(StreamQuality::Best));
}
