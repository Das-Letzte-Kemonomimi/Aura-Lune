use super::*;
use image::{Rgb, RgbImage};
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const BLACK: Rgb<u8> = Rgb([0, 0, 0]);
const RED: Rgb<u8> = Rgb([200, 0, 0]);
const BLUE: Rgb<u8> = Rgb([0, 0, 200]);

fn encoded(picture: RgbImage, format: ImageFormat) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(picture)
        .write_to(&mut bytes, format)
        .unwrap();
    bytes.into_inner()
}

/// Red in the columns and rows that `red` accepts, `other` elsewhere.
fn picture(width: u32, height: u32, other: Rgb<u8>, red: impl Fn(u32, u32) -> bool) -> RgbImage {
    RgbImage::from_fn(width, height, |x, y| if red(x, y) { RED } else { other })
}

fn is_all_red(bytes: &[u8]) -> bool {
    let picture = image::load_from_memory(bytes).unwrap().into_rgb8();
    picture
        .pixels()
        .all(|p| p.0[0] > 150 && p.0[1] < 50 && p.0[2] < 50)
}

#[test]
fn a_wide_picture_keeps_its_middle_without_the_sides_and_bars() {
    let wide = picture(1280, 720, BLUE, |x, _| (280..1000).contains(&x));
    for format in [ImageFormat::Jpeg, ImageFormat::Png, ImageFormat::WebP] {
        let cover = square_cover(encoded(wide.clone(), format), true).unwrap();
        let size = image::load_from_memory(&cover).unwrap().dimensions();
        assert_eq!(size, (720, 720), "{format:?}");
        assert_eq!(image::guess_format(&cover).unwrap(), ImageFormat::Jpeg);
    }
    // YouTube's smaller pictures are 4:3, with black bars above and below.
    let framed = picture(480, 360, BLACK, |_, y| (40..320).contains(&y));
    let cover = square_cover(encoded(framed.clone(), ImageFormat::Png), true).unwrap();
    assert!(is_all_red(&cover));
    // Elsewhere a 4:3 picture is just that.
    let cover = square_cover(encoded(framed, ImageFormat::Png), false).unwrap();
    assert!(!is_all_red(&cover));
}

#[test]
fn a_square_picture_stays_as_it_came_unless_it_is_too_large() {
    let small = encoded(picture(544, 544, RED, |_, _| true), ImageFormat::Jpeg);
    assert_eq!(square_cover(small.clone(), false).unwrap(), small);
    let large = encoded(picture(2000, 2000, RED, |_, _| true), ImageFormat::Png);
    let cover = square_cover(large, false).unwrap();
    let size = image::load_from_memory(&cover).unwrap().dimensions();
    assert_eq!(size, (MAX_SIDE, MAX_SIDE));
    assert!(square_cover(b"not a picture".to_vec(), false).is_err());
}

#[test]
fn album_art_comes_before_the_picture_of_the_video() {
    let info: YtDlpItemInfo = serde_json::from_value(serde_json::json!({
        "thumbnail": "https://i.ytimg.com/vi/x/maxresdefault.jpg",
        "thumbnails": [
            {"url": "https://i.ytimg.com/vi/x/3.jpg"},
            {"url": "https://yt3.googleusercontent.com/abc=w226-h226-l90-rj"},
            {"url": "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj"},
        ],
    }))
    .unwrap();
    assert_eq!(
        album_art_url(&info).as_deref(),
        Some("https://yt3.googleusercontent.com/abc=w1200-h1200-l90-rj")
    );
    assert_eq!(
        picture_url(&info).as_deref(),
        Some("https://i.ytimg.com/vi/x/maxresdefault.jpg")
    );
    assert!(is_framed("https://i.ytimg.com/vi/x/hqdefault.jpg"));
    assert!(!is_framed("https://example.com/i.ytimg.com/a.jpg"));
}

#[tokio::test]
async fn a_cover_on_this_computer_is_not_fetched() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port();
    let info = YtDlpItemInfo {
        thumbnail: Some(format!("https://127.0.0.1:{port}/cover.jpg")),
        ..YtDlpItemInfo::default()
    };
    assert!(
        CoverFetcher::new(watch::channel(false).1, None)
            .cover(&info, None)
            .await
            .is_none()
    );
    assert!(listener.accept().is_err());
}

#[tokio::test]
async fn a_cancelled_job_waits_for_no_cover() {
    let (cancel, cancelled) = watch::channel(false);
    let mut covers = CoverFetcher::new(cancelled, None);
    let picture = Arc::new(vec![1]);
    let url = "https://example.com/a.jpg".to_string();
    covers.last = Some((url.clone(), Arc::clone(&picture)));
    let info = YtDlpItemInfo {
        thumbnail: Some(url.replace("https", "http")),
        ..YtDlpItemInfo::default()
    };
    // The cover of the song before, so nothing is asked for.
    assert_eq!(covers.cover(&info, None).await, Some(picture));
    cancel.send(true).unwrap();
    assert_eq!(covers.cover(&info, None).await, None);
}

const RELEASE_ART: &str = "https://cdn.example/a/1200x1200bb.jpg";
const VIDEO_PICTURE: &str = "https://i.ytimg.com/vi/x/maxresdefault.jpg";

/// A store that has one song. It answers only while `answers` is set, and counts the requests.
async fn store(answers: bool) -> (Arc<CoverArtArchiveClient>, Arc<AtomicUsize>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let requests = Arc::new(AtomicUsize::new(0));
    let seen = Arc::clone(&requests);
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            seen.fetch_add(1, Ordering::SeqCst);
            let mut buf = [0u8; 4096];
            let read = stream.read(&mut buf).await.unwrap_or(0);
            if !answers {
                continue;
            }
            let body = if String::from_utf8_lossy(&buf[..read]).contains("Doomer") {
                r#"{"data":[],"results":[{"trackName":"Doomer","artistName":"Tokyo Manaka","collectionName":"Doomer - Single","trackTimeMillis":157000,"artworkUrl100":"https://cdn.example/a/100x100bb.jpg"}]}"#
            } else {
                r#"{"data":[],"results":[]}"#
            };
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all((head + body).as_bytes()).await;
        }
    });
    let dir = std::env::temp_dir().join("auralune_test_download_release_cover");
    let client = CoverArtArchiveClient::with_search_base_urls(dir, &base, &base);
    (Arc::new(client), requests)
}

fn video(duration: Option<f64>) -> YtDlpItemInfo {
    YtDlpItemInfo {
        thumbnail: Some(VIDEO_PICTURE.to_string()),
        duration,
        ..YtDlpItemInfo::default()
    }
}

fn named(title: &str) -> DownloadTags {
    DownloadTags {
        title: Some(title.to_string()),
        artists: vec!["Tokyo Manaka".to_string()],
        ..DownloadTags::default()
    }
}

/// A fetcher that already has the picture at `url`, so that nothing is downloaded.
fn fetcher_with(url: &str, stores: Arc<CoverArtArchiveClient>) -> CoverFetcher {
    let mut covers = CoverFetcher::new(watch::channel(false).1, Some(stores));
    covers.last = Some((url.to_string(), Arc::new(vec![1])));
    covers
}

#[tokio::test]
async fn the_cover_of_the_release_comes_before_the_picture_of_the_video() {
    let (stores, _) = store(true).await;
    let mut covers = fetcher_with(RELEASE_ART, stores);
    let song = named("Doomer feat. Kasane Teto");
    assert!(
        covers
            .cover(&video(Some(157.4)), Some(&song))
            .await
            .is_some()
    );
}

#[tokio::test]
async fn a_song_without_a_release_keeps_the_picture_of_the_video() {
    let (stores, requests) = store(true).await;
    let mut covers = fetcher_with(VIDEO_PICTURE, stores);
    let song = named("No Such Song");
    for _ in 0..5 {
        assert!(
            covers
                .cover(&video(Some(157.4)), Some(&song))
                .await
                .is_some()
        );
    }
    assert_eq!(covers.unanswered_songs, 0);
    let asked = requests.load(Ordering::SeqCst);
    assert_eq!(asked, 10);

    // Without a length, and for other sites, the stores are not asked.
    assert!(covers.cover(&video(None), Some(&song)).await.is_some());
    assert!(covers.cover(&video(Some(157.4)), None).await.is_some());
    assert_eq!(requests.load(Ordering::SeqCst), asked);
}

#[tokio::test]
async fn square_art_needs_no_store() {
    let (stores, requests) = store(true).await;
    let mut covers = fetcher_with("https://yt3.googleusercontent.com/abc=w1200-h1200", stores);
    let info = YtDlpItemInfo {
        thumbnails: serde_json::from_value(serde_json::json!([
            {"url": "https://yt3.googleusercontent.com/abc=w226-h226"}
        ]))
        .unwrap(),
        ..video(Some(157.4))
    };
    assert!(covers.cover(&info, Some(&named("Doomer"))).await.is_some());
    assert_eq!(requests.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn silent_stores_are_asked_for_a_few_songs_only() {
    let (stores, _) = store(false).await;
    let mut covers = fetcher_with(VIDEO_PICTURE, Arc::clone(&stores));
    let song = named("Doomer");
    for _ in 0..MAX_FAILED_SONGS {
        assert!(
            covers
                .cover(&video(Some(157.4)), Some(&song))
                .await
                .is_some()
        );
    }
    let sent = stores.sent_requests();
    assert!(
        covers
            .cover(&video(Some(157.4)), Some(&song))
            .await
            .is_some()
    );
    assert_eq!(stores.sent_requests(), sent);
    assert_eq!(covers.failed_songs, 0);
}

#[tokio::test]
async fn cancelling_does_not_wait_for_the_stores() {
    // It takes connections and never answers.
    let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", silent.local_addr().unwrap());
    let stores = CoverArtArchiveClient::with_search_base_urls("unused", &base, &base);
    let (cancel, cancelled) = watch::channel(false);
    let mut covers = CoverFetcher::new(cancelled, Some(Arc::new(stores)));
    let (info, song) = (video(Some(157.4)), named("Doomer"));
    let (cover, ()) = tokio::join!(covers.cover(&info, Some(&song)), async {
        let _asked = silent.accept().await.unwrap();
        cancel.send(true).unwrap();
    });
    assert!(cover.is_none());
    assert_eq!(covers.unanswered_songs, 0);
}

/// A picture with a soft pattern, as a JPEG of `quality`.
fn patterned(side: u32, tint: u8, quality: u8) -> Vec<u8> {
    let picture = image::RgbImage::from_fn(side, side, |x, y| {
        image::Rgb([(x * 255 / side) as u8, (y * 255 / side) as u8, tint])
    });
    let mut jpeg = Vec::new();
    DynamicImage::ImageRgb8(picture)
        .write_with_encoder(JpegEncoder::new_with_quality(&mut jpeg, quality))
        .unwrap();
    jpeg
}

#[test]
fn a_cover_that_was_encoded_anew_is_the_same_picture() {
    let cover = patterned(300, 40, 92);
    let encoded_anew = patterned(300, 40, 80);
    assert_ne!(cover, encoded_anew);

    assert!(shows_the_same(&cover, &encoded_anew));
    assert!(!shows_the_same(&cover, &patterned(300, 90, 92)));
    // A larger one is worth having.
    assert!(!shows_the_same(&cover, &patterned(600, 40, 92)));
    assert!(!shows_the_same(b"no picture", &cover));
}
