use auralune_desktop::commands::playback::{
    extract_audio_paths_from_args, is_supported_audio, normalize_art_url, normalize_path_or_url,
};
use auralune_desktop::media_cache::{
    init_thumbnail_cache_dir, run_thumbnail_job, thumbnail_file, MAX_PARALLEL_THUMBNAILS,
};

#[test]
fn test_normalize_art_url_passes_https_and_drops_data_uris() {
    let http_url = "https://example.com/cover.jpg";
    assert_eq!(
        normalize_art_url(Some(http_url)),
        Some(http_url.to_string())
    );
    assert_eq!(
        normalize_art_url(Some("data:image/jpeg;base64,/9j/4AAQ")),
        None
    );
}

#[test]
fn test_thumbnail_file_downscales_local_images_by_edge() {
    let dir = std::env::temp_dir().join(format!("auralune_cover_thumb_{}", std::process::id()));
    let thumbs_dir = dir.join("thumbs");
    std::fs::create_dir_all(&thumbs_dir).unwrap();
    init_thumbnail_cache_dir(thumbs_dir);

    let path = dir.join("cover.png");
    image::RgbImage::from_pixel(1600, 1200, image::Rgb([200, 40, 120]))
        .save(&path)
        .unwrap();

    let small = thumbnail_file(&path, 256).expect("256px thumbnail");
    let small_img = image::open(&small).unwrap();
    assert_eq!((small_img.width(), small_img.height()), (256, 192));

    let large = thumbnail_file(&path, 768).expect("768px thumbnail");
    let large_img = image::open(&large).unwrap();
    assert_eq!((large_img.width(), large_img.height()), (768, 576));
    assert_ne!(small, large);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn test_is_supported_audio_formats() {
    assert!(is_supported_audio("song.mp3"));
    assert!(is_supported_audio("music/track.flac"));
    assert!(is_supported_audio("test.opus"));
    assert!(is_supported_audio("album/track.wav"));
    assert!(is_supported_audio("stream.ogg"));
    assert!(is_supported_audio("audio.m4a"));
    assert!(is_supported_audio("audio.aac"));
    assert!(is_supported_audio("audio.alac"));
    assert!(is_supported_audio("audio.aiff"));
    assert!(is_supported_audio("playlist.m3u"));
    assert!(is_supported_audio("playlist.m3u8"));
    assert!(is_supported_audio("sheet.cue"));
    assert!(!is_supported_audio("document.pdf"));
    assert!(!is_supported_audio("image.png"));
}

#[test]
fn test_normalize_path_or_url_http() {
    assert_eq!(
        normalize_path_or_url("https://stream.example.com/live.opus", None),
        Some("https://stream.example.com/live.opus".to_string())
    );
    assert_eq!(
        normalize_path_or_url("http://radio.anime.org/stream", None),
        Some("http://radio.anime.org/stream".to_string())
    );
    assert_eq!(normalize_path_or_url("   ", None), None);
}

#[test]
fn test_extract_audio_paths_from_args() {
    let args = vec![
        "auralune".to_string(),
        "--bazzite".to_string(),
        "-v".to_string(),
        "https://stream.anime.fm/live".to_string(),
    ];
    let extracted = extract_audio_paths_from_args(&args, None);
    assert_eq!(extracted.len(), 1);
    assert_eq!(extracted[0], "https://stream.anime.fm/live");
}

#[test]
fn url_import_keeps_the_original_audio_unless_a_format_is_chosen() {
    use auralune_desktop::commands::url_import::url_import_audio_format;

    assert_eq!(url_import_audio_format(None), "best");
    assert_eq!(url_import_audio_format(Some("original")), "best");
    assert_eq!(url_import_audio_format(Some("unknown")), "best");
    assert_eq!(url_import_audio_format(Some("FLAC")), "flac");
    assert_eq!(url_import_audio_format(Some(" mp3 ")), "mp3");
    assert_eq!(url_import_audio_format(Some("ogg")), "vorbis");
}

#[tokio::test]
async fn test_thumbnail_jobs_run_a_few_at_a_time_and_all_finish() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let running = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let total = MAX_PARALLEL_THUMBNAILS * 4;
    let jobs: Vec<_> = (0..total)
        .map(|index| {
            let (running, peak) = (running.clone(), peak.clone());
            tokio::spawn(run_thumbnail_job(move || {
                peak.fetch_max(running.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                std::thread::sleep(std::time::Duration::from_millis(20));
                running.fetch_sub(1, Ordering::SeqCst);
                index
            }))
        })
        .collect();

    for (index, job) in jobs.into_iter().enumerate() {
        assert_eq!(job.await.unwrap().unwrap(), index);
    }
    assert!(peak.load(Ordering::SeqCst) <= MAX_PARALLEL_THUMBNAILS);
}
