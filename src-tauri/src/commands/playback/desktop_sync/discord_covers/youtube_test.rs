use super::*;

const ART: &str = "https://lh3.googleusercontent.com/abc";

#[test]
fn only_square_art_counts_as_a_cover() {
    assert_eq!(
        square_art(&format!("{ART}=w120-h120-l90-rj")),
        Some(format!("{ART}=w544-h544-l90-rj"))
    );
    let large = format!("{ART}=w1200-h1200");
    assert_eq!(square_art(&large), Some(large));
    assert_eq!(square_art(&format!("{ART}=w400-h225")), None);
    assert_eq!(square_art("https://i.ytimg.com/vi/abc/hqdefault.jpg"), None);
}

#[test]
fn a_video_without_square_art_shows_its_own_picture() {
    let song = |square_art| YoutubeSong {
        video_id: "m-bvW4pKT68".to_string(),
        square_art,
    };
    assert_eq!(
        song(None).into_picture(),
        "https://i.ytimg.com/vi/m-bvW4pKT68/mqdefault.jpg"
    );
    assert_eq!(song(Some(ART.to_string())).into_picture(), ART);
}
