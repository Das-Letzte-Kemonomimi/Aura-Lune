use super::*;

fn detail(frames: usize) -> Arc<WaveformDetail> {
    Arc::new(WaveformDetail {
        frame_rate: 22_050.0 / 512.0,
        frames: vec![[0; 4]; frames],
    })
}

#[test]
fn a_detail_is_encoded_as_a_header_and_four_bytes_per_frame() {
    let bytes = encode_detail(&WaveformDetail {
        frame_rate: 22_050.0 / 512.0,
        frames: vec![[1, 2, 3, 4], [252, 253, 254, 255]],
    });
    assert_eq!(
        bytes,
        [
            0x00, 0x44, 0x2c, 0x42, // 43.06640625
            2, 0, 0, 0, // frame count
            1, 2, 3, 4, // level, low, mid, high
            252, 253, 254, 255,
        ]
    );
}

#[test]
fn the_cache_is_keyed_by_path_and_mtime() {
    let mut cache = WaveformDetailCache::default();
    let path = Path::new("/music/a.flac");
    cache.insert(path.into(), 42, detail(2));
    assert_eq!(cache.get(path, 42), Some(detail(2)));
    assert_eq!(cache.get(path, 43), None, "a newer file version");
    assert_eq!(cache.get(Path::new("/music/b.flac"), 42), None);

    cache.insert(path.into(), 43, detail(3));
    assert_eq!(cache.get(path, 42), None, "one version per file");
    assert_eq!(cache.total_bytes(), 12);
}

#[test]
fn the_least_recently_used_detail_makes_room() {
    // Room for ten frames.
    let mut cache = WaveformDetailCache::with_max_bytes(40);
    let [a, b, c] = ["/a", "/b", "/c"].map(Path::new);
    cache.insert(a.into(), 0, detail(5));
    cache.insert(b.into(), 0, detail(5));
    assert_eq!(cache.total_bytes(), 40, "both fit exactly");

    cache.get(a, 0).expect("still cached");
    cache.insert(c.into(), 0, detail(1));
    assert!(cache.get(b, 0).is_none(), "b was used least recently");
    assert!(cache.get(a, 0).is_some() && cache.get(c, 0).is_some());
}

#[test]
fn a_detail_over_the_whole_limit_does_not_empty_the_cache() {
    let mut cache = WaveformDetailCache::with_max_bytes(40);
    cache.insert("/a".into(), 0, detail(5));
    cache.insert("/huge".into(), 0, detail(11));
    assert!(cache.get(Path::new("/a"), 0).is_some());
    assert!(cache.get(Path::new("/huge"), 0).is_none());
}

#[test]
fn the_app_keeps_at_most_16_mb() {
    let mut cache = WaveformDetailCache::default();
    // 100 details of 1 MB.
    for i in 0..100 {
        cache.insert(format!("/{i}").into(), 0, detail(256 * 1024));
    }
    assert_eq!(cache.total_bytes(), 16 * 1024 * 1024);
}
