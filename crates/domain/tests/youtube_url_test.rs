use domain::youtube_url::video_id;

#[test]
fn a_video_id_is_read_from_the_forms_that_name_one_video() {
    for address in [
        "https://www.youtube.com/watch?v=fJ9rUzIMcZQ",
        "https://music.youtube.com/watch?v=fJ9rUzIMcZQ",
        "HTTPS://YouTube.com/watch?feature=share&v=fJ9rUzIMcZQ",
        "https://m.youtube.com:443/watch?v=fJ9rUzIMcZQ#t=10",
        "https://youtu.be/fJ9rUzIMcZQ?si=abc",
        "https://www.youtube.com/shorts/fJ9rUzIMcZQ",
        " https://youtu.be/fJ9rUzIMcZQ ",
    ] {
        assert_eq!(video_id(address), Some("fJ9rUzIMcZQ"), "{address}");
    }
}

#[test]
fn an_address_that_names_no_single_video_gives_none() {
    for address in [
        // Once stored for every song of the list, so it names no particular one.
        "https://music.youtube.com/watch?v=fJ9rUzIMcZQ&list=OLAK5uy_x",
        "https://youtu.be/fJ9rUzIMcZQ?list=PL1",
        "https://music.youtube.com/playlist?list=OLAK5uy_x",
        "https://music.youtube.com/browse/MPREb_x",
        "https://www.youtube.com/@Queen/videos",
        "https://www.youtube.com/watch?vv=fJ9rUzIMcZQ",
        "https://www.youtube.com/watch?v=",
        "https://www.youtube.com/watch?v=a%20b",
        "http://www.youtube.com/watch?v=fJ9rUzIMcZQ",
        "https://example.com/watch?v=fJ9rUzIMcZQ",
        "https://youtube.com.example.com/watch?v=fJ9rUzIMcZQ",
        "https://user@youtube.com/watch?v=fJ9rUzIMcZQ",
        "żółć",
        "",
    ] {
        assert_eq!(video_id(address), None, "{address}");
    }
}
