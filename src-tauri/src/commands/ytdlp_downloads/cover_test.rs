use super::*;
use image::{Rgb, RgbImage};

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
        cover_urls(&info),
        [
            "https://yt3.googleusercontent.com/abc=w1200-h1200-l90-rj",
            "https://i.ytimg.com/vi/x/maxresdefault.jpg",
        ]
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
        CoverFetcher::new(watch::channel(false).1)
            .cover(&info)
            .await
            .is_none()
    );
    assert!(listener.accept().is_err());
}

#[tokio::test]
async fn a_cancelled_job_waits_for_no_cover() {
    let (cancel, cancelled) = watch::channel(false);
    let mut covers = CoverFetcher::new(cancelled);
    let picture = Arc::new(vec![1]);
    let url = "https://example.com/a.jpg".to_string();
    covers.last = Some((url.clone(), Arc::clone(&picture)));
    let info = YtDlpItemInfo {
        thumbnail: Some(url.replace("https", "http")),
        ..YtDlpItemInfo::default()
    };
    // The cover of the song before, so nothing is asked for.
    assert_eq!(covers.cover(&info).await, Some(picture));
    cancel.send(true).unwrap();
    assert_eq!(covers.cover(&info).await, None);
}
