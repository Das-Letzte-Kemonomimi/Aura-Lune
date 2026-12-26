use super::*;
use domain::playlist::TrackCoverRef;

#[test]
fn a_song_without_an_album_gets_the_address_of_its_own_cover() {
    let playlist = Playlist {
        cover_urls: vec!["first.jpg".into(), "album.jpg".into(), String::new()],
        cover_album_ids: vec![1, 2, 1],
        cover_tracks: vec![own_cover(7), None, own_cover(8)],
        ..Default::default()
    };
    let covers = CoverVersions::default();
    let shown = map_playlist_media_urls(&covers, playlist);

    assert_eq!(shown.cover_album_ids, [1, 2, 1]);
    assert_eq!(
        shown.cover_urls,
        [
            track_cover_url(7, "100-5"),
            covers.url(2, "album.jpg"),
            track_cover_url(8, "100-5"),
        ]
    );
}

fn own_cover(track_id: i64) -> Option<TrackCoverRef> {
    Some(TrackCoverRef {
        track_id,
        modified_time: 100,
        file_size: 5,
    })
}
