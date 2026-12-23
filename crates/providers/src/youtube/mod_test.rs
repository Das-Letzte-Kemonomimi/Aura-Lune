use super::*;

#[test]
fn the_remembered_cover_urls_stay_within_their_limit() {
    let provider = YouTubeMusicProvider::new(YouTubeConfig::default());
    for i in 0..3000 {
        provider.remember_cover_url(&format!("video{i}"), "https://example.com/cover.jpg");
    }
    let known = provider.known_cover_urls.read().unwrap();
    assert!(known.len() <= 2048, "{}", known.len());
    assert!(known.contains_key("video2999"), "the newest one stays");
}
