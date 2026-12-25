use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
fn ns(t: std::io::Result<SystemTime>) -> u128 { t.unwrap().duration_since(UNIX_EPOCH).unwrap().as_nanos() }
fn listed(dir: &Path) -> u128 {
    let e = walkdir::WalkDir::new(dir).follow_links(true).into_iter().flatten().find(|e| e.file_type().is_file()).unwrap();
    ns(e.metadata().unwrap().modified())
}
fn tag(dest: &Path) {
    use lofty::{config::WriteOptions, file::{AudioFile, TaggedFileExt}, probe::Probe, tag::Accessor};
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/test_sine_440hz.opus");
    std::fs::copy(fixture, dest).unwrap();
    let mut t = Probe::open(dest).unwrap().read().unwrap();
    t.primary_tag_mut().unwrap().set_title("T".into());
    t.save_to_path(dest, WriteOptions::default()).unwrap();
}
#[test]
fn listing_and_file_times() {
    let base = std::env::temp_dir().join(format!("probe_{}", std::process::id()));
    let (mut stale, mut secs, mut drift) = (0, 0, 0);
    for i in 0..400 {
        let dir = base.join(format!("d{i}"));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.opus");
        tag(&f);
        let l1 = listed(&dir);
        let real = ns(std::fs::metadata(&f).unwrap().modified());
        drop(std::fs::File::open(&f).unwrap());
        let l2 = listed(&dir);
        if l1 != real { stale += 1; }
        if l1 / 1_000_000_000 != l2 / 1_000_000_000 { secs += 1; }
        if l2 != real { drift += 1; }
        if l1 != real && stale <= 5 { println!("PROBE i={i} listing={l1} file={real} listing2={l2} diff_ns={}", real as i128 - l1 as i128); }
    }
    println!("PROBE of 400: listing!=file {stale}, listing changed second {secs}, listing2!=file {drift} now={:?}", SystemTime::now());
    let _ = std::fs::remove_dir_all(base);
}
