use super::*;
use domain::playlist::TrackCoverRef;

#[test]
fn a_song_without_an_album_gets_the_address_of_its_own_cover() {
    let covers = CoverVersions::default();
    let mut item = TopItemDto {
        album_id: Some(4),
        cover_path: Some("/covers/album.jpg".to_string()),
        ..TopItemDto::default()
    };
    assert_eq!(
        cover_url(&covers, &item),
        covers.url_opt(4, Some("/covers/album.jpg"))
    );

    item.own_cover = Some(TrackCoverRef {
        track_id: 9,
        modified_time: 12,
        file_size: 34,
    });
    item.cover_path = None;
    let own = crate::media_protocol::track_cover_url(9, "12-34");
    assert_eq!(cover_url(&covers, &item), Some(own));

    assert_eq!(cover_url(&covers, &TopItemDto::default()), None);
}
